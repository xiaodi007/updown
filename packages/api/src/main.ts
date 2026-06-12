import Fastify from "fastify";
import cors from "@fastify/cors";
import { prisma } from "./db.js";
import { faucet, sponsorAddress, sponsorTransaction, submitSponsored } from "./sponsor.js";

const app = Fastify({ logger: false });
await app.register(cors, { origin: true });

console.log(`sponsor: ${sponsorAddress}`);

const PORT = Number(process.env.PORT ?? 8787);
const FRESH_MS = 90_000; // quote older than this = stale → UI disables buttons

app.get("/healthz", async () => ({ ok: true }));

/**
 * The Bet screen's single source: soonest active oracle + freshest audited
 * quote pair (UP/DOWN with fair/ask/deviation) + countdown.
 */
app.get("/market/current", async (_req, reply) => {
  const now = Date.now();
  const oracle = await prisma.oracle.findFirst({
    where: { status: "active", expiryMs: { gt: BigInt(now + 30_000) } },
    orderBy: { expiryMs: "asc" },
  });
  if (!oracle) return reply.code(503).send({ error: "no active market" });

  // pair UP/DOWN from the SAME audit pass — mixing passes lets forward drift
  // between sides (probabilities stop summing to ~1)
  const [recent, spot] = await Promise.all([
    prisma.quoteAudit.findMany({
      where: { oracleId: oracle.oracleId },
      orderBy: { id: "desc" },
      take: 8,
    }),
    prisma.spotPrice.findFirst({
      where: { oracleId: oracle.oracleId },
      orderBy: { id: "desc" },
    }),
  ]);
  let up: (typeof recent)[number] | null = null;
  let down: (typeof recent)[number] | null = null;
  for (const row of recent) {
    const pass = recent.filter((r) => r.passId === row.passId && r.passId !== "");
    const u = pass.find((r) => r.isUp);
    const d = pass.find((r) => !r.isUp);
    if (u && d) {
      up = u;
      down = d;
      break;
    }
  }
  // fallback for pre-passId rows
  if (!up || !down) {
    up = recent.find((r) => r.isUp) ?? null;
    down = recent.find((r) => !r.isUp) ?? null;
  }

  const quoteAge = up ? now - up.fetchedAt.getTime() : null;
  const stale = quoteAge === null || quoteAge > FRESH_MS;
  const side = (q: typeof up) =>
    q && {
      askPrice: q.askPrice,
      fair: q.fair,
      deviationBps: Math.round(q.deviationBps),
      expensive: q.expensive,
      strikeUsd: q.strikeUsd,
      // per 10 dUSDC payout, in base units (6dp)
      cost10: q.mintCost,
      win10: (10_000_000n - BigInt(q.mintCost)).toString(),
    };

  return {
    oracleId: oracle.oracleId,
    underlying: oracle.underlyingAsset,
    expiryMs: Number(oracle.expiryMs),
    secondsLeft: Math.max(0, Math.floor((Number(oracle.expiryMs) - now) / 1000)),
    forwardUsd: up?.forward ?? (spot?.forward ? Number(spot.forward) / 1e9 : null),
    ivAtm: up?.ivAtm ?? null,
    quoteAgeMs: quoteAge,
    stale,
    up: side(up),
    down: side(down),
  };
});

/** Be-the-House screen: latest vault snapshot, honest numbers only. */
app.get("/vault/summary", async (_req, reply) => {
  const v = await prisma.vaultSnapshot.findFirst({ orderBy: { id: "desc" } });
  if (!v) return reply.code(503).send({ error: "no vault data" });
  const num = (s: string | null) => (s === null ? null : Number(s) / 1e6);
  const value = num(v.vaultValue);
  const maxPayout = num(v.totalMaxPayout);
  return {
    fetchedAt: v.fetchedAt,
    vaultValueUsd: value,
    totalMtmUsd: num(v.totalMtm),
    totalMaxPayoutUsd: maxPayout,
    availableLiquidityUsd: num(v.availableLiquidity),
    availableWithdrawalUsd: num(v.availableWithdrawal),
    plpSupply: num(v.plpTotalSupply),
    worstCasePayoutPct: value && maxPayout ? +((maxPayout / value) * 100).toFixed(2) : null,
  };
});

/** Status page: recent reconciliation rows. */
app.get("/audit/recent", async () => {
  const rows = await prisma.quoteAudit.findMany({ orderBy: { id: "desc" }, take: 50 });
  return rows.map((r) => ({
    t: r.fetchedAt,
    isUp: r.isUp,
    strikeUsd: r.strikeUsd,
    forward: r.forward,
    fair: r.fair,
    ask: r.askPrice,
    deviationBps: Math.round(r.deviationBps),
    expensive: r.expensive,
  }));
});

/**
 * User context for the bet flow: their PredictManager (if any) + balances.
 * Manager list comes from predict-server (filtered by creator), cached 30s.
 */
const managerCache = new Map<string, { at: number; managerId: string | null }>();
const SERVER = process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";

async function findManager(address: string, fresh = false): Promise<string | null> {
  const hit = managerCache.get(address);
  if (!fresh && hit && Date.now() - hit.at < 30_000) return hit.managerId;
  if (fresh && hit?.managerId) return hit.managerId; // a found manager never goes away
  let managerId: string | null = null;
  try {
    const res = await fetch(`${SERVER}/managers`, { signal: AbortSignal.timeout(20000) });
    if (res.ok) {
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      const mine = rows.find(
        (r) =>
          (r.sender === address || r.owner === address) &&
          (r.manager_id ?? r.predict_manager_id ?? r.id),
      );
      if (mine) managerId = String(mine.manager_id ?? mine.predict_manager_id ?? mine.id);
    }
  } catch {
    // fall through with null — client treats as "no manager yet"
  }
  managerCache.set(address, { at: Date.now(), managerId });
  return managerId;
}

app.get("/user/:address/context", async (req, reply) => {
  const { address } = req.params as { address: string };
  if (!/^0x[0-9a-f]{64}$/.test(address)) return reply.code(400).send({ error: "bad address" });
  const fresh = (req.query as { fresh?: string }).fresh === "1";
  const managerId = await findManager(address, fresh);
  let managerBalance = "0";
  if (managerId) {
    try {
      const res = await fetch(`${SERVER}/managers/${managerId}/summary`, {
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const s = (await res.json()) as { trading_balance?: number | string };
        managerBalance = String(s.trading_balance ?? "0");
      }
    } catch {
      // leave zero — mint will fail loudly if actually insufficient
    }
  }
  return { address, managerId, managerBalance };
});

interface SponsorBody {
  sender: string;
  txKindB64: string;
}
app.post("/tx/sponsor", async (req, reply) => {
  const { sender, txKindB64 } = req.body as SponsorBody;
  if (!/^0x[0-9a-f]{64}$/.test(sender ?? "") || !txKindB64) {
    return reply.code(400).send({ error: "bad request" });
  }
  try {
    return await sponsorTransaction(sender, txKindB64);
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    return reply.code(e.statusCode ?? 500).send({ error: e.message });
  }
});

interface SubmitBody {
  txBytesB64: string;
  signatures: string[];
}
app.post("/tx/submit", async (req, reply) => {
  const { txBytesB64, signatures } = req.body as SubmitBody;
  if (!txBytesB64 || !Array.isArray(signatures) || signatures.length === 0) {
    return reply.code(400).send({ error: "bad request" });
  }
  try {
    return await submitSponsored(txBytesB64, signatures);
  } catch (err) {
    return reply.code(500).send({ error: (err as Error).message });
  }
});

app.post("/faucet", async (req, reply) => {
  const { address } = req.body as { address: string };
  if (!/^0x[0-9a-f]{64}$/.test(address ?? "")) {
    return reply.code(400).send({ error: "bad address" });
  }
  try {
    return await faucet(address);
  } catch (err) {
    const e = err as Error & { statusCode?: number };
    return reply.code(e.statusCode ?? 500).send({ error: e.message });
  }
});

app
  .listen({ port: PORT, host: "0.0.0.0" })
  .then(() => console.log(`updown api on :${PORT}`))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
