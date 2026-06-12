import {
  assessQuote,
  binaryFairPrice,
  decodeSviEvent,
  FLOAT_SCALING,
  impliedVol,
} from "@updown/core";
import { getBinaryQuote, makeClient } from "@updown/chain";
import { config } from "./config.js";
import { prisma } from "./sync.js";
import { predictServer } from "./predictServer.js";

const client = makeClient();
const AUDIT_QUANTITY = 10_000_000n; // 10 dUSDC payout units

/**
 * One audit pass: for the soonest active oracle (≥2min out), compute our fair
 * price from the freshest SVI + forward, probe the protocol quote via devInspect,
 * store both sides into QuoteAudit.
 */
export async function auditPass(): Promise<number> {
  const now = Date.now();
  const oracle = await prisma.oracle.findFirst({
    where: { status: "active", expiryMs: { gt: BigInt(now + 120_000) } },
    orderBy: { expiryMs: "asc" },
  });
  if (!oracle) return 0;

  // freshest SVI + spot, straight from server (audit wants now, not cache)
  const [sviRaw, pricesRaw] = await Promise.all([
    predictServer.sviLatest(oracle.oracleId),
    predictServer.pricesLatest(oracle.oracleId),
  ]);
  const params = decodeSviEvent(sviRaw as Parameters<typeof decodeSviEvent>[0]);
  const p = pricesRaw as Record<string, unknown>;
  const fwdRaw = Number(p.forward ?? p.forward_price ?? p.spot ?? p.spot_price);
  if (!Number.isFinite(fwdRaw) || fwdRaw <= 0) throw new Error("no forward price");
  const forward = fwdRaw / FLOAT_SCALING;

  const secondsToExpiry = (Number(oracle.expiryMs) - now) / 1000;
  const ivAtm = impliedVol(params, 0, secondsToExpiry);
  const strikeUsd = Math.round(forward / 100) * 100;
  const strike = BigInt(strikeUsd) * BigInt(FLOAT_SCALING);
  const passId = `${now}-${oracle.oracleId.slice(2, 10)}`;

  let written = 0;
  for (const isUp of [true, false]) {
    try {
      const fair = binaryFairPrice(forward, strikeUsd, isUp, params);
      const q = await getBinaryQuote(client, {
        oracleId: oracle.oracleId,
        expiryMs: oracle.expiryMs,
        strike,
        isUp,
        quantity: AUDIT_QUANTITY,
      });
      const fairness = assessQuote(q.askPrice, fair, { secondsToExpiry });
      await prisma.quoteAudit.create({
        data: {
          passId,
          oracleId: oracle.oracleId,
          expiryMs: oracle.expiryMs,
          strikeUsd,
          isUp,
          forward,
          ivAtm: Number.isFinite(ivAtm) ? ivAtm : null,
          fair,
          askPrice: q.askPrice,
          bidPrice: q.bidPrice,
          deviationBps: fairness.deviationBps,
          expensive: fairness.expensive,
          mintCost: q.mintCost.toString(),
          redeemPayout: q.redeemPayout.toString(),
        },
      });
      written++;
    } catch (err) {
      console.warn(`[audit] ${isUp ? "UP" : "DOWN"} failed:`, (err as Error).message);
    }
  }
  return written;
}

export async function syncPrices(): Promise<number> {
  const active = await prisma.oracle.findMany({
    where: { status: "active" },
    orderBy: { expiryMs: "asc" },
    take: config.sviTrackCount,
  });
  let n = 0;
  for (const o of active) {
    try {
      const raw = (await predictServer.pricesLatest(o.oracleId)) as Record<string, unknown>;
      await prisma.spotPrice.create({
        data: {
          oracleId: o.oracleId,
          spot: raw.spot !== undefined ? String(raw.spot) : null,
          forward: raw.forward !== undefined ? String(raw.forward) : null,
          rawJson: JSON.stringify(raw),
        },
      });
      n++;
    } catch (err) {
      console.warn(`[prices] ${o.oracleId.slice(0, 10)}… failed:`, (err as Error).message);
    }
  }
  return n;
}
