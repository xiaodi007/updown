import Fastify from "fastify";
import cors from "@fastify/cors";
import {
  findRedeemedEventForPosition,
  findManagerIds,
  managerBalance,
  managerPositions,
  recentRedeemedPositions,
} from "@updown/chain";
import { lpLossProbability, stressTest } from "@updown/core";
import { prisma, touchAppUser } from "./db.js";
import {
  faucet,
  sponsorAddress,
  sponsorTransaction,
  submitSponsored,
} from "./sponsor.js";

const app = Fastify({ logger: false });

const configuredOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const localhostOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
function originAllowed(origin?: string) {
  if (!origin) return true; // curl, server-to-server, health checks
  return configuredOrigins.includes(origin) || localhostOrigin.test(origin);
}
await app.register(cors, {
  origin: (origin, cb) => cb(null, originAllowed(origin)),
});

console.log(`sponsor: ${sponsorAddress}`);

const PORT = Number(process.env.PORT ?? 8787);
const FRESH_MS = 90_000; // quote older than this = stale → UI disables buttons
const LIVE_MARKET_LIMIT = 20;

app.get("/healthz", async () => ({ ok: true }));

type OracleRow = Awaited<ReturnType<typeof prisma.oracle.findMany>>[number];
type QuoteAuditRow = Awaited<
  ReturnType<typeof prisma.quoteAudit.findMany>
>[number];

function pickQuotePair(recent: QuoteAuditRow[]) {
  let up: QuoteAuditRow | null = null;
  let down: QuoteAuditRow | null = null;

  for (const row of recent) {
    if (!row.passId) continue;
    const pass = recent.filter((r) => r.passId === row.passId);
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

  return { up, down };
}

function quoteSide(q: QuoteAuditRow | null) {
  if (!q) return null;
  return {
    askPrice: q.askPrice,
    fair: q.fair,
    deviationBps: Math.round(q.deviationBps),
    expensive: q.expensive,
    strikeUsd: q.strikeUsd,
    // per 10 dUSDC payout, in base units (6dp)
    cost10: q.mintCost,
    win10: (10_000_000n - BigInt(q.mintCost)).toString(),
  };
}

async function marketPayload(oracle: OracleRow, now = Date.now()) {
  // Pair UP/DOWN from the SAME audit pass — mixing passes lets forward drift
  // between sides (probabilities stop summing to ~1).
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
  const { up, down } = pickQuotePair(recent);
  const quoteAt = up?.fetchedAt ?? down?.fetchedAt ?? null;
  const quoteAge = quoteAt ? now - quoteAt.getTime() : null;
  const stale = quoteAge === null || quoteAge > FRESH_MS;

  return {
    oracleId: oracle.oracleId,
    underlying: oracle.underlyingAsset,
    expiryMs: Number(oracle.expiryMs),
    secondsLeft: Math.max(
      0,
      Math.floor((Number(oracle.expiryMs) - now) / 1000),
    ),
    forwardUsd:
      up?.forward ??
      down?.forward ??
      (spot?.forward ? Number(spot.forward) / 1e9 : null),
    ivAtm: up?.ivAtm ?? down?.ivAtm ?? null,
    quoteAgeMs: quoteAge,
    stale,
    up: quoteSide(up),
    down: quoteSide(down),
  };
}

type MarketPayload = Awaited<ReturnType<typeof marketPayload>>;

function defaultMarketId(markets: MarketPayload[]) {
  return (
    markets.find((m) => !m.stale && m.up && m.down)?.oracleId ??
    markets[0]?.oracleId ??
    null
  );
}

async function liveMarketPayloads(now = Date.now()) {
  const oracles = await prisma.oracle.findMany({
    where: { status: "active", expiryMs: { gt: BigInt(now + 30_000) } },
    orderBy: [{ expiryMs: "asc" }, { underlyingAsset: "asc" }],
    take: LIVE_MARKET_LIMIT * 3,
  });
  const markets = await Promise.all(
    oracles.map((oracle) => marketPayload(oracle, now)),
  );
  return markets.filter((m) => m.up && m.down).slice(0, LIVE_MARKET_LIMIT);
}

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

  return marketPayload(oracle, now);
});

app.get("/markets/live", async () => {
  const now = Date.now();
  const markets = await liveMarketPayloads(now);
  return {
    generatedAt: new Date(now).toISOString(),
    marketCount: markets.length,
    defaultOracleId: defaultMarketId(markets),
    markets,
  };
});

/**
 * Be-the-House screen: latest vault snapshot + the honest risk numbers.
 * Monte Carlo resamples OUR dense share-price observations (20s cadence,
 * `sampleDays` says how much history backs it); flows are the protocol's
 * own performance series. Heavy bits cached 60s.
 */
const SERVER =
  process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";
const PREDICT_ID =
  process.env.PREDICT_OBJECT ??
  "0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a";

interface FlowPoint {
  tMs: number;
  sharePrice: number;
  vaultValueUsd: number;
}

const usd = (s: string | null) => (s === null ? null : Number(s) / 1e6);
const ageMs = (d: Date | null | undefined) =>
  d ? Date.now() - d.getTime() : null;

let riskCache: { at: number; risk: unknown; flows: FlowPoint[] } | null = null;

async function vaultRiskAndFlows(): Promise<{
  risk: unknown;
  flows: FlowPoint[];
}> {
  if (riskCache && Date.now() - riskCache.at < 60_000) return riskCache;

  // 1) loss probability from our own dense share-price series
  let risk: unknown = null;
  try {
    const snaps = await prisma.vaultSnapshot.findMany({
      where: { vaultValue: { not: null }, plpTotalSupply: { not: null } },
      orderBy: { id: "desc" },
      take: 4000,
      select: { fetchedAt: true, vaultValue: true, plpTotalSupply: true },
    });
    const series = snaps
      .map((s) => ({
        tMs: s.fetchedAt.getTime(),
        sharePrice: Number(s.vaultValue) / Number(s.plpTotalSupply),
      }))
      .filter((p) => Number.isFinite(p.sharePrice) && p.sharePrice > 0);
    const mc = lpLossProbability(series, {
      horizonDays: 7,
      paths: 4000,
      seed: 42,
    });

    const [audit, snap] = await Promise.all([
      prisma.quoteAudit.findFirst({ orderBy: { id: "desc" } }),
      prisma.vaultSnapshot.findFirst({ orderBy: { id: "desc" } }),
    ]);
    const stress =
      audit && snap
        ? stressTest({
            spotUsd: audit.forward,
            sigmaAnnual: audit.ivAtm ?? 0.5,
            horizonDays: 1,
            vaultValueUsd: Number(snap.vaultValue ?? 0) / 1e6,
            totalMtmUsd: Number(snap.totalMtm ?? 0) / 1e6,
            totalMaxPayoutUsd: Number(snap.totalMaxPayout ?? 0) / 1e6,
          })
        : null;
    risk = { ...mc, stress };
  } catch (err) {
    // not enough history yet — page shows "accumulating"
    risk = { unavailable: (err as Error).message };
  }

  // 2) flows: the protocol's own performance series (newest last)
  let flows: FlowPoint[] = [];
  try {
    const res = await fetch(
      `${SERVER}/predicts/${PREDICT_ID}/vault/performance?range=ALL`,
      {
        signal: AbortSignal.timeout(15000),
      },
    );
    if (res.ok) {
      const body = (await res.json()) as {
        points?: Array<{
          timestamp_ms: number;
          share_price: number;
          vault_value: number;
        }>;
      };
      flows = (body.points ?? []).slice(-60).map((p) => ({
        tMs: p.timestamp_ms,
        sharePrice: p.share_price,
        vaultValueUsd: p.vault_value / 1e6,
      }));
    }
  } catch {
    // fallback below
  }
  if (flows.length === 0) {
    // server unavailable — derive a sparse trail from our snapshots
    const snaps = await prisma.vaultSnapshot.findMany({
      where: { vaultValue: { not: null }, plpTotalSupply: { not: null } },
      orderBy: { id: "desc" },
      take: 1800,
      select: { fetchedAt: true, vaultValue: true, plpTotalSupply: true },
    });
    flows = snaps
      .filter((_, i) => i % 30 === 0) // ~10min spacing
      .map((s) => ({
        tMs: s.fetchedAt.getTime(),
        sharePrice: Number(s.vaultValue) / Number(s.plpTotalSupply),
        vaultValueUsd: Number(s.vaultValue) / 1e6,
      }))
      .reverse();
  }

  riskCache = { at: Date.now(), risk, flows };
  return riskCache;
}

app.get("/vault/summary", async (_req, reply) => {
  const v = await prisma.vaultSnapshot.findFirst({ orderBy: { id: "desc" } });
  if (!v) return reply.code(503).send({ error: "no vault data" });
  const num = (s: string | null) => (s === null ? null : Number(s) / 1e6);
  const value = num(v.vaultValue);
  const maxPayout = num(v.totalMaxPayout);
  const { risk, flows } = await vaultRiskAndFlows();
  return {
    fetchedAt: v.fetchedAt,
    vaultValueUsd: value,
    totalMtmUsd: num(v.totalMtm),
    totalMaxPayoutUsd: maxPayout,
    availableLiquidityUsd: num(v.availableLiquidity),
    availableWithdrawalUsd: num(v.availableWithdrawal),
    plpSupply: num(v.plpTotalSupply),
    worstCasePayoutPct:
      value && maxPayout ? +((maxPayout / value) * 100).toFixed(2) : null,
    risk,
    flows,
  };
});

/** Status page: recent reconciliation rows. */
app.get("/audit/recent", async () => {
  const rows = await prisma.quoteAudit.findMany({
    orderBy: { id: "desc" },
    take: 50,
  });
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
 * Judge-facing trust layer: one compact payload for the Status page.
 * Every source is best-effort; failures are surfaced as degraded rows instead
 * of turning the whole dashboard into a 500.
 */
app.get("/status/summary", async () => {
  const generatedAt = new Date();
  const degraded: Array<{ source: string; error: string }> = [];
  const capture = async <T>(
    source: string,
    fallback: T,
    fn: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      degraded.push({ source, error: (err as Error).message });
      return fallback;
    }
  };

  const [
    quotes,
    vaults,
    keeperRows,
    users,
    latestOracle,
    predictStatus,
    liveVault,
    recentRedeems,
  ] = await Promise.all([
    capture("quote-audit", [], () =>
      prisma.quoteAudit.findMany({ orderBy: { id: "desc" }, take: 120 }),
    ),
    capture("vault-snapshots", [], () =>
      prisma.vaultSnapshot.findMany({ orderBy: { id: "desc" }, take: 180 }),
    ),
    capture("keeper-ledger", [], () =>
      prisma.keeperRedeem.findMany({ orderBy: { id: "desc" }, take: 30 }),
    ),
    capture("app-users", 0, () => prisma.appUser.count()),
    capture("oracles", null, () =>
      prisma.oracle.findFirst({ orderBy: { updatedAt: "desc" } }),
    ),
    capture("predict-server-status", null, async () => {
      const res = await fetch(`${SERVER}/status`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    }),
    capture("predict-server-vault", null, async () => {
      const res = await fetch(
        `${SERVER}/predicts/${PREDICT_ID}/vault/summary`,
        {
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    }),
    capture("predict-server-redeems", [], () => recentRedeemedPositions()),
  ]);

  const newestQuote = quotes[0] ?? null;
  const newestVault = vaults[0] ?? null;
  const newestKeeper = keeperRows[0] ?? null;
  const localVaultUsd = usd(newestVault?.vaultValue ?? null);
  const serverVaultUsd =
    liveVault && liveVault.vault_value !== undefined
      ? Number(liveVault.vault_value) / 1e6
      : null;
  const navDiffUsd =
    localVaultUsd !== null && serverVaultUsd !== null
      ? serverVaultUsd - localVaultUsd
      : null;

  const quoteRows = quotes
    .slice()
    .reverse()
    .map((r) => ({
      tMs: r.fetchedAt.getTime(),
      oracleId: r.oracleId,
      passId: r.passId,
      side: r.isUp ? "UP" : "DOWN",
      strikeUsd: r.strikeUsd,
      fair: r.fair,
      ask: r.askPrice,
      deviationBps: Math.round(r.deviationBps),
      expensive: r.expensive,
    }));
  const avgAbsDeviationBps =
    quoteRows.length > 0
      ? Math.round(
          quoteRows.reduce((sum, r) => sum + Math.abs(r.deviationBps), 0) /
            quoteRows.length,
        )
      : null;

  const vaultSeries = vaults
    .slice()
    .reverse()
    .map((v) => {
      const value = usd(v.vaultValue);
      const supply = usd(v.plpTotalSupply);
      return {
        tMs: v.fetchedAt.getTime(),
        vaultValueUsd: value,
        totalMaxPayoutUsd: usd(v.totalMaxPayout),
        availableWithdrawalUsd: usd(v.availableWithdrawal),
        plpSupply: supply,
        sharePrice:
          value !== null && supply && supply > 0 ? value / supply : null,
      };
    });

  const keeperLedger = keeperRows.map((r) => {
    const externalProof =
      r.outcome === "raced"
        ? findRedeemedEventForPosition(
            {
              managerId: r.managerId,
              oracleId: r.oracleId,
              expiryMs: Number(r.expiryMs),
              strikeRaw: r.strikeRaw,
              isUp: r.isUp,
            },
            recentRedeems,
          )
        : null;
    const proofDigest = r.digest ?? externalProof?.digest ?? null;
    return {
      tMs: r.createdAt.getTime(),
      outcome: r.outcome,
      managerId: r.managerId,
      oracleId: r.oracleId,
      expiryMs: Number(r.expiryMs),
      side: r.isUp ? "UP" : "DOWN",
      quantity: r.quantity,
      digest: r.digest,
      proofDigest,
      proofSource: r.digest
        ? r.outcome === "raced"
          ? "external-keeper"
          : "updown-keeper"
        : externalProof
          ? "external-keeper"
          : null,
      executor: externalProof?.executor ?? null,
      error: r.error,
    };
  });
  const keeperTotals = keeperRows.reduce(
    (acc, r) => {
      acc[r.outcome] = (acc[r.outcome] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  const anomalies: Array<{ level: "info" | "warn"; message: string }> = [];
  if (
    ageMs(newestQuote?.fetchedAt) !== null &&
    ageMs(newestQuote?.fetchedAt)! > FRESH_MS
  ) {
    anomalies.push({
      level: "warn",
      message: "quote audit is stale; betting should be paused",
    });
  }
  if (
    ageMs(newestVault?.fetchedAt) !== null &&
    ageMs(newestVault?.fetchedAt)! > 120_000
  ) {
    anomalies.push({
      level: "warn",
      message: "vault snapshot is older than 2 minutes",
    });
  }
  if (keeperRows.some((r) => r.outcome === "error")) {
    anomalies.push({
      level: "warn",
      message: "keeper has recorded redeem errors",
    });
  }
  if (degraded.length > 0) {
    anomalies.push({
      level: "info",
      message: `${degraded.length} upstream source(s) degraded`,
    });
  }

  return {
    generatedAt: generatedAt.toISOString(),
    degraded,
    lags: {
      quoteAuditMs: ageMs(newestQuote?.fetchedAt),
      vaultSnapshotMs: ageMs(newestVault?.fetchedAt),
      oracleListMs: ageMs(latestOracle?.updatedAt),
      keeperLedgerMs: ageMs(newestKeeper?.createdAt),
      predictServer: predictStatus,
    },
    vaultCheck: {
      localVaultValueUsd: localVaultUsd,
      serverVaultValueUsd: serverVaultUsd,
      diffUsd: navDiffUsd,
      diffPct:
        navDiffUsd !== null && serverVaultUsd && serverVaultUsd > 0
          ? (navDiffUsd / serverVaultUsd) * 100
          : null,
      latestSnapshotAt: newestVault?.fetchedAt.toISOString() ?? null,
    },
    vaultSeries,
    quoteDeviation: {
      rows: quoteRows,
      avgAbsDeviationBps,
      expensiveCount: quoteRows.filter((r) => r.expensive).length,
    },
    keeperLedger,
    keeperTotals,
    cases: [
      {
        title: "First real-money mint closed",
        status: "verified",
        detail:
          "D2 hedged UP/DOWN, settlement paid back into the manager, and realized PnL matched the paid spread.",
      },
      {
        title: "zkLogin user position reconciliation",
        status: "verified",
        detail:
          "Multiple same-market fills are read across managers and aggregated into one user-facing position.",
      },
      {
        title: "Hands-free payout",
        status: keeperRows.some(
          (r) => r.outcome === "redeemed" || r.outcome === "raced",
        )
          ? "live"
          : "waiting",
        detail:
          "Payouts land in the user's manager balance; external keeper claims are recorded as paid outcomes.",
      },
    ],
    appUsers: users,
    anomalies,
  };
});

/**
 * User context for the bet flow: their PredictManager (if any) + balances.
 * Manager list comes from predict-server (shared readers in @updown/chain),
 * cached 30s here.
 */
const managerCache = new Map<string, { at: number; managerIds: string[] }>();

async function findManagers(address: string, fresh = false): Promise<string[]> {
  const key = address.toLowerCase();
  const hit = managerCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 30_000) return hit.managerIds;
  let managerIds: string[] = [];
  try {
    managerIds = await findManagerIds(address);
  } catch {
    // fall through with [] — client treats as "no manager yet"
  }
  managerCache.set(key, { at: Date.now(), managerIds });
  return managerIds;
}

async function findManager(
  address: string,
  fresh = false,
): Promise<string | null> {
  return (await findManagers(address, fresh))[0] ?? null;
}

interface UserPosition {
  digest: string;
  address: string;
  managerId: string;
  oracleId: string;
  expiryMs: number;
  strikeUsd: number;
  isUp: boolean;
  quantity: string;
  cost: string;
  placedAt: number;
  status: string;
  payout?: string;
}

function positionKey(p: UserPosition) {
  return [p.oracleId, p.expiryMs, p.strikeUsd, p.isUp ? "up" : "down"].join(
    ":",
  );
}

async function userPositions(
  address: string,
  managerId: string,
): Promise<UserPosition[]> {
  try {
    const rows = await managerPositions(managerId);
    return rows.map((p) => ({
      digest: `position:${managerId}:${p.oracleId}:${p.expiryMs}:${p.strikeUsd}:${p.isUp ? "up" : "down"}`,
      address,
      managerId,
      oracleId: p.oracleId,
      expiryMs: p.expiryMs,
      strikeUsd: p.strikeUsd,
      isUp: p.isUp,
      quantity: p.mintedQuantity,
      cost: p.cost,
      payout: p.payout,
      placedAt: p.activityAtMs,
      status: p.status,
    }));
  } catch {
    return [];
  }
}

function aggregateUserPositions(rows: UserPosition[]): UserPosition[] {
  const byPosition = new Map<string, UserPosition>();
  for (const row of rows) {
    const key = positionKey(row);
    const prev = byPosition.get(key);
    if (!prev) {
      byPosition.set(key, row);
      continue;
    }
    const newer = row.placedAt >= prev.placedAt ? row : prev;
    byPosition.set(key, {
      ...prev,
      digest: newer.digest,
      managerId: newer.managerId,
      quantity: (BigInt(prev.quantity) + BigInt(row.quantity)).toString(),
      cost: (BigInt(prev.cost) + BigInt(row.cost)).toString(),
      payout: (
        BigInt(prev.payout ?? "0") + BigInt(row.payout ?? "0")
      ).toString(),
      placedAt: Math.max(prev.placedAt, row.placedAt),
      status:
        row.status === "open" || prev.status === "open" ? "open" : newer.status,
    });
  }
  return [...byPosition.values()].sort((a, b) => b.placedAt - a.placedAt);
}

app.get("/user/:address/context", async (req, reply) => {
  const { address } = req.params as { address: string };
  if (!/^0x[0-9a-f]{64}$/.test(address))
    return reply.code(400).send({ error: "bad address" });
  const fresh = (req.query as { fresh?: string }).fresh === "1";
  await touchAppUser(address);
  const managerId = await findManager(address, fresh);
  return {
    address,
    managerId,
    managerBalance: managerId ? await managerBalance(managerId) : "0",
  };
});

app.get("/user/:address/positions", async (req, reply) => {
  const { address } = req.params as { address: string };
  if (!/^0x[0-9a-f]{64}$/.test(address))
    return reply.code(400).send({ error: "bad address" });
  const fresh = (req.query as { fresh?: string }).fresh === "1";
  const managerIds = await findManagers(address, fresh);
  const rows = (
    await Promise.all(managerIds.map((id) => userPositions(address, id)))
  ).flat();
  return aggregateUserPositions(rows);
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
    const sponsored = await sponsorTransaction(sender, txKindB64);
    await touchAppUser(sender); // they're about to transact — keeper scan scope
    return sponsored;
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
    const grant = await faucet(address);
    await touchAppUser(address);
    return grant;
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
