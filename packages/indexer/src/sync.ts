import { PrismaClient } from "@prisma/client";
import { config } from "./config.js";
import { predictServer, type ServerOracle } from "./predictServer.js";

export const prisma = new PrismaClient();

const str = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);
const big = (v: unknown): bigint | null =>
  v === null || v === undefined ? null : BigInt(Math.trunc(Number(v)));

export async function syncOracles(): Promise<number> {
  const oracles = await predictServer.oraclesForPredict(config.predictId);
  let n = 0;
  for (const o of oracles) {
    await prisma.oracle.upsert({
      where: { oracleId: o.oracle_id },
      create: {
        oracleId: o.oracle_id,
        predictId: o.predict_id,
        underlyingAsset: o.underlying_asset,
        expiryMs: BigInt(o.expiry),
        minStrike: str(o.min_strike),
        tickSize: str(o.tick_size),
        status: o.status,
        activatedAtMs: big(o.activated_at),
        settlementPrice: str(o.settlement_price),
        settledAtMs: big(o.settled_at),
        createdCheckpoint: big(o.created_checkpoint),
        rawJson: JSON.stringify(o),
      },
      update: {
        status: o.status,
        settlementPrice: str(o.settlement_price),
        settledAtMs: big(o.settled_at),
        rawJson: JSON.stringify(o),
      },
    });
    n++;
  }
  return n;
}

export async function syncSvi(): Promise<number> {
  const active = await prisma.oracle.findMany({
    where: { status: "active" },
    orderBy: { expiryMs: "asc" },
    take: config.sviTrackCount,
  });
  let n = 0;
  for (const o of active) {
    try {
      const svi = await predictServer.sviLatest(o.oracleId);
      const flat = svi as Record<string, unknown>;
      await prisma.sviUpdate.create({
        data: {
          oracleId: o.oracleId,
          spot: flat.spot !== undefined ? String(flat.spot) : null,
          forward: flat.forward !== undefined ? String(flat.forward) : null,
          rawJson: JSON.stringify(svi),
        },
      });
      n++;
    } catch (err) {
      console.warn(`[svi] ${o.oracleId.slice(0, 10)}… failed:`, (err as Error).message);
    }
  }
  return n;
}

export async function snapshotVault(): Promise<void> {
  const v = (await predictServer.vaultSummary(config.predictId)) as Record<string, unknown>;
  await prisma.vaultSnapshot.create({
    data: {
      predictId: config.predictId,
      vaultBalance: str(v.vault_balance),
      vaultValue: str(v.vault_value),
      totalMtm: str(v.total_mtm),
      totalMaxPayout: str(v.total_max_payout),
      availableLiquidity: str(v.available_liquidity),
      availableWithdrawal: str(v.available_withdrawal),
      plpTotalSupply: str(v.plp_total_supply),
      rawJson: JSON.stringify(v),
    },
  });
}
