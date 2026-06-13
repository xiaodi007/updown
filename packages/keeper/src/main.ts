import "dotenv/config";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { Transaction } from "@mysten/sui/transactions";
import {
  chainConfig,
  findRedeemedEvent,
  findManagerIds,
  loadKeypair,
  makeClient,
  managerPositions,
  txResultStatus,
  type PositionSummary,
} from "@updown/chain";

/**
 * Settlement keeper: scan our users' positions, redeem winners permissionlessly.
 *
 * Product semantics (D2 finding): third-party keepers already race on testnet,
 * and redeem_permissionless pays 100% to the position owner either way — so
 * "raced" (someone else redeemed first) is a SUCCESS outcome for the user.
 * We detect arrival, not win races.
 *
 * Settlement detection rides the indexer's Oracle table (60s slow loop);
 * keeper signs with its OWN key (≠ api sponsor) so the two never contend
 * for the same gas coins.
 */

// same db as the indexer/api (Postgres deploy; sqlite fallback only after
// generating Prisma Client from schema.sqlite.prisma)
const here = dirname(fileURLToPath(import.meta.url));
const databaseUrl =
  process.env.DATABASE_URL ??
  `file:${resolve(here, "../../indexer/prisma/dev.db")}`;
const prisma = new PrismaClient({ datasourceUrl: databaseUrl });

const client = makeClient();
const keypair = loadKeypair();
const keeperAddress = keypair.getPublicKey().toSuiAddress();

const SCAN_INTERVAL_MS = Number(process.env.KEEPER_INTERVAL_MS ?? 10_000);
const MANAGER_CACHE_MS = 60_000; // manager creation is rare; don't refetch /managers every pass
const LOW_GAS_WARN = 20_000_000n; // 0.02 SUI
// winning positions closed before we ever attempted = third party paid the user
// out first. Ledger that as "raced" too — but only for recent expiries, so a
// keeper (re)start doesn't backfill ancient history as fake arrivals.
const ARRIVAL_WINDOW_MS = 2 * 3_600_000;

// extra managers to watch beyond registered users (e.g. our own dev manager)
const extraManagers = (
  process.env.KEEPER_EXTRA_MANAGERS ??
  process.env.PREDICT_MANAGER ??
  ""
)
  .split(",")
  .map((s) => s.trim())
  .filter((s) => /^0x[0-9a-f]{64}$/i.test(s));

const managerCache = new Map<string, { at: number; ids: string[] }>();
// transient-failure backoff per position (exponential, capped); terminal
// outcomes (redeemed/raced) live in the KeeperRedeem table instead
const backoff = new Map<string, { nextAt: number; attempts: number }>();

const positionKey = (p: PositionSummary) =>
  [
    p.managerId,
    p.oracleId,
    p.expiryMs,
    p.strikeRaw,
    p.isUp ? "up" : "down",
  ].join(":");

const fmt = (base: string) =>
  (Number(base) / 10 ** chainConfig.dusdcDecimals).toFixed(6);

async function cachedManagerIds(address: string): Promise<string[]> {
  const hit = managerCache.get(address);
  if (hit && Date.now() - hit.at < MANAGER_CACHE_MS) return hit.ids;
  try {
    const ids = await findManagerIds(address);
    managerCache.set(address, { at: Date.now(), ids });
    return ids;
  } catch {
    return hit?.ids ?? [];
  }
}

async function alreadyHandled(p: PositionSummary): Promise<boolean> {
  const row = await prisma.keeperRedeem.findFirst({
    where: {
      managerId: p.managerId,
      oracleId: p.oracleId,
      expiryMs: BigInt(p.expiryMs),
      strikeRaw: p.strikeRaw,
      isUp: p.isUp,
      outcome: { in: ["redeemed", "raced"] },
    },
    select: { id: true },
  });
  return row !== null;
}

function recordOutcome(
  p: PositionSummary,
  outcome: "redeemed" | "raced" | "error",
  detail: { quantity?: string; digest?: string; error?: string },
) {
  return prisma.keeperRedeem.create({
    data: {
      oracleId: p.oracleId,
      managerId: p.managerId,
      expiryMs: BigInt(p.expiryMs),
      strikeRaw: p.strikeRaw,
      isUp: p.isUp,
      // attempts record what we tried to redeem; arrivals record what landed
      quantity: detail.quantity ?? p.openQuantity,
      outcome,
      digest: detail.digest ?? null,
      error: detail.error ?? null,
    },
  });
}

/** After a failed redeem: did someone else already pay the user out? */
async function settledByOthers(p: PositionSummary): Promise<boolean> {
  try {
    const fresh = await managerPositions(p.managerId);
    const cur = fresh.find(
      (f) =>
        f.oracleId === p.oracleId &&
        f.expiryMs === p.expiryMs &&
        f.strikeRaw === p.strikeRaw &&
        f.isUp === p.isUp,
    );
    return !cur || cur.status === "redeemed" || BigInt(cur.openQuantity) === 0n;
  } catch {
    return false;
  }
}

async function redeem(p: PositionSummary): Promise<void> {
  const tx = new Transaction();
  const key = tx.moveCall({
    target: `${chainConfig.predictPackage}::market_key::new`,
    arguments: [
      tx.pure.id(p.oracleId),
      tx.pure.u64(BigInt(p.expiryMs)),
      tx.pure.u64(BigInt(p.strikeRaw)),
      tx.pure.bool(p.isUp),
    ],
  });
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::redeem_permissionless`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [
      tx.object(chainConfig.predictObject),
      tx.object(p.managerId),
      tx.object(p.oracleId),
      key,
      tx.pure.u64(BigInt(p.openQuantity)),
      tx.object("0x6"),
    ],
  });
  const out = await client.signAndExecuteTransaction({
    signer: keypair,
    transaction: tx,
    include: { effects: true },
  });
  const status = txResultStatus(out);
  if (status.status !== "success") {
    throw new Error(
      `tx ${status.digest} failed: ${status.error ?? "unknown"}`,
    );
  }
  await recordOutcome(p, "redeemed", { digest: status.digest });
  console.log(
    `[redeem] ✓ ${fmt(p.openQuantity)} dUSDC → manager ${p.managerId.slice(0, 10)}… ` +
      `(${p.isUp ? "UP" : "DOWN"} @ $${p.strikeUsd}) digest ${status.digest}`,
  );
}

async function handleCandidate(p: PositionSummary): Promise<void> {
  const k = positionKey(p);
  const b = backoff.get(k);
  if (b && Date.now() < b.nextAt) return;
  if (await alreadyHandled(p)) return;

  try {
    await redeem(p);
    backoff.delete(k);
  } catch (err) {
    const message = (err as Error).message;
    if (await settledByOthers(p)) {
      // user is already paid — that's the product promise kept, just not by us
      const proof = await findRedeemedEvent(p).catch(() => null);
      await recordOutcome(p, "raced", {
        digest: proof?.digest,
        error: message,
      });
      backoff.delete(k);
      console.log(
        `[redeem] ⚑ raced (already paid out) ${p.isUp ? "UP" : "DOWN"} @ $${p.strikeUsd} manager ${p.managerId.slice(0, 10)}…`,
      );
      return;
    }
    const attempts = (b?.attempts ?? 0) + 1;
    const delay = Math.min(SCAN_INTERVAL_MS * 2 ** attempts, 600_000);
    backoff.set(k, { nextAt: Date.now() + delay, attempts });
    console.error(
      `[redeem] ✗ attempt ${attempts} ${k.slice(0, 40)}…: ${message}`,
    );
    if (attempts === 3)
      await recordOutcome(p, "error", {
        error: `${attempts} attempts: ${message}`,
      });
  }
}

async function scanOnce(): Promise<void> {
  const users = await prisma.appUser.findMany({ select: { address: true } });
  const managerIds = new Set<string>(extraManagers);
  for (const u of users) {
    for (const id of await cachedManagerIds(u.address)) managerIds.add(id);
  }
  if (managerIds.size === 0) return;

  const positions: PositionSummary[] = [];
  for (const id of managerIds) {
    try {
      positions.push(...(await managerPositions(id)));
    } catch {
      // server hiccup — next pass retries
    }
  }
  if (positions.length === 0) return;

  const oracles = await prisma.oracle.findMany({
    where: { oracleId: { in: [...new Set(positions.map((p) => p.oracleId))] } },
    select: { oracleId: true, status: true, settlementPrice: true },
  });
  const byId = new Map(oracles.map((o) => [o.oracleId, o]));

  for (const p of positions) {
    const oracle = byId.get(p.oracleId);
    if (!oracle || oracle.status !== "settled" || !oracle.settlementPrice)
      continue;
    const upWins = Number(oracle.settlementPrice) > Number(p.strikeRaw);
    if (p.isUp !== upWins) continue; // losing side: nothing to pay out

    const stillOpen = p.status !== "redeemed" && BigInt(p.openQuantity) > 0n;
    if (stillOpen) {
      await handleCandidate(p);
      continue;
    }
    // already closed: an event-driven competitor got there before our first
    // attempt (the expected case on this testnet — D2 finding)
    if (Date.now() - p.expiryMs > ARRIVAL_WINDOW_MS) continue;
    if (await alreadyHandled(p)) continue;
    const proof = await findRedeemedEvent(p).catch(() => null);
    await recordOutcome(p, "raced", {
      quantity: p.payout,
      digest: proof?.digest,
      error: "redeemed by third party before our first attempt",
    });
    console.log(
      `[redeem] ⚑ arrival detected (third party) ${fmt(p.payout)} dUSDC ` +
        `${p.isUp ? "UP" : "DOWN"} @ $${p.strikeUsd} manager ${p.managerId.slice(0, 10)}…`,
    );
  }
}

async function main() {
  const gas = await client.getBalance({
    owner: keeperAddress,
    coinType: "0x2::sui::SUI",
  });
  console.log(
    `updown keeper — signer ${keeperAddress.slice(0, 10)}… gas ${(Number(gas.balance.balance) / 1e9).toFixed(3)} SUI, ` +
      `${extraManagers.length} extra manager(s), scan every ${SCAN_INTERVAL_MS / 1000}s`,
  );
  console.log(
    `db: ${process.env.DATABASE_URL ? "postgres configured" : "local sqlite fallback"}`,
  );
  if (BigInt(gas.balance.balance) < LOW_GAS_WARN) {
    console.warn(
      `[gas] LOW — top up ${keeperAddress} or redeems will start failing`,
    );
  }
  let stopping = false;
  const stop = async () => {
    stopping = true;
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (!stopping) {
    const t0 = Date.now();
    try {
      await scanOnce();
    } catch (err) {
      console.error("[scan] pass failed:", (err as Error).message);
    }
    const elapsed = Date.now() - t0;
    if (elapsed > 1000) console.log(`[scan] pass in ${elapsed}ms`);
    await new Promise((r) => setTimeout(r, SCAN_INTERVAL_MS));
  }
}

main().catch(async (err) => {
  console.error("fatal:", err);
  await prisma.$disconnect();
  process.exit(1);
});
