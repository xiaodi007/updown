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
  makeEventClient,
  managerPositions,
  oracleSettledEventType,
  queryOracleSettledEvents,
  txResultStatus,
  type OracleSettledEvent,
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
 * Settlement detection is event-driven: poll Sui OracleSettled events directly,
 * then redeem using the event's settlement price instead of waiting for the
 * indexer slow loop. A low-frequency full scan remains as a safety net.
 * The keeper signs with its OWN key (≠ api sponsor) so the two never contend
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
const eventClient = makeEventClient();
const keypair = loadKeypair({
  privateKey:
    process.env.KEEPER_SUI_PRIVATE_KEY ?? process.env.KEEPER_PRIVATE_KEY,
  keystoreAddress:
    process.env.KEEPER_SUI_KEYSTORE_ADDRESS ??
    process.env.KEEPER_KEYSTORE_ADDRESS,
  label: "keeper",
});
const keeperAddress = keypair.getPublicKey().toSuiAddress();

const EVENT_POLL_MS = Number(process.env.KEEPER_EVENT_POLL_MS ?? 1_000);
const FALLBACK_SCAN_INTERVAL_MS = Number(
  process.env.KEEPER_FALLBACK_INTERVAL_MS ??
    process.env.KEEPER_INTERVAL_MS ??
    60_000,
);
const EVENT_PAGE_LIMIT = Number(process.env.KEEPER_EVENT_PAGE_LIMIT ?? 50);
const MANAGER_CACHE_MS = 60_000; // manager creation is rare; don't refetch /managers every pass
const LOW_GAS_WARN = 20_000_000n; // 0.02 SUI
// winning positions closed before we ever attempted = third party paid the user
// out first. Ledger that as "raced" too — but only for recent expiries, so a
// keeper (re)start doesn't backfill ancient history as fake arrivals.
const ARRIVAL_WINDOW_MS = 2 * 3_600_000;
const EVENT_STARTUP_WINDOW_MS = Number(
  process.env.KEEPER_EVENT_STARTUP_WINDOW_MS ?? ARRIVAL_WINDOW_MS,
);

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

interface SettlementSignal {
  oracleId: string;
  settlementPrice: string;
}

interface ScanOptions {
  oracleIds?: Set<string>;
  settlements?: Map<string, SettlementSignal>;
}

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
    throw new Error(`tx ${status.digest} failed: ${status.error ?? "unknown"}`);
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
    const delay = Math.min(FALLBACK_SCAN_INTERVAL_MS * 2 ** attempts, 600_000);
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

async function scanOnce(options: ScanOptions = {}): Promise<void> {
  const users = await prisma.appUser.findMany({ select: { address: true } });
  const managerIds = new Set<string>(extraManagers);
  for (const u of users) {
    for (const id of await cachedManagerIds(u.address)) managerIds.add(id);
  }
  if (managerIds.size === 0) return;

  const positions: PositionSummary[] = [];
  for (const id of managerIds) {
    try {
      const rows = await managerPositions(id);
      positions.push(
        ...rows.filter(
          (p) => !options.oracleIds || options.oracleIds.has(p.oracleId),
        ),
      );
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
  for (const [oracleId, settlement] of options.settlements ?? []) {
    byId.set(oracleId, {
      oracleId,
      status: "settled",
      settlementPrice: settlement.settlementPrice,
    });
  }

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

function settlementSignals(
  events: OracleSettledEvent[],
): Map<string, SettlementSignal> {
  const settlements = new Map<string, SettlementSignal>();
  for (const e of events) {
    settlements.set(e.oracleId, {
      oracleId: e.oracleId,
      settlementPrice: e.settlementPrice,
    });
  }
  return settlements;
}

async function runScan(label: string, options: ScanOptions = {}) {
  const t0 = Date.now();
  await scanOnce(options);
  const elapsed = Date.now() - t0;
  if (label !== "event" || elapsed > 500) {
    console.log(`[scan:${label}] pass in ${elapsed}ms`);
  }
}

async function bootstrapSettlementCursor(): Promise<{
  cursor: OracleSettledEvent["cursor"] | null;
  settlements: Map<string, SettlementSignal>;
}> {
  const { events } = await queryOracleSettledEvents({
    client: eventClient,
    limit: EVENT_PAGE_LIMIT,
    order: "descending",
  });
  const cursor = events[0]?.cursor ?? null;
  const cutoff = Date.now() - EVENT_STARTUP_WINDOW_MS;
  const recent = events
    .filter((e) => !e.timestampMs || e.timestampMs >= cutoff)
    .reverse();
  return {
    cursor,
    settlements: settlementSignals(recent),
  };
}

async function pollSettlementEvents(
  cursor: OracleSettledEvent["cursor"],
): Promise<{
  cursor: OracleSettledEvent["cursor"];
  events: OracleSettledEvent[];
}> {
  let nextCursor = cursor;
  const all: OracleSettledEvent[] = [];
  for (;;) {
    const { events } = await queryOracleSettledEvents({
      client: eventClient,
      cursor: nextCursor,
      limit: EVENT_PAGE_LIMIT,
      order: "ascending",
    });
    if (events.length === 0) break;
    all.push(...events);
    nextCursor = events[events.length - 1]!.cursor;
    if (events.length < EVENT_PAGE_LIMIT) break;
  }
  return { cursor: nextCursor, events: all };
}

async function main() {
  const gas = await client.getBalance({
    owner: keeperAddress,
    coinType: "0x2::sui::SUI",
  });
  console.log(
    `updown keeper — signer ${keeperAddress.slice(0, 10)}… gas ${(Number(gas.balance.balance) / 1e9).toFixed(3)} SUI, ` +
      `${extraManagers.length} extra manager(s), event poll every ${EVENT_POLL_MS / 1000}s, ` +
      `fallback scan every ${FALLBACK_SCAN_INTERVAL_MS / 1000}s`,
  );
  console.log(`settlement event: ${oracleSettledEventType}`);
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

  let eventCursor: OracleSettledEvent["cursor"] | null = null;
  try {
    const boot = await bootstrapSettlementCursor();
    eventCursor = boot.cursor;
    console.log(
      `[event] cursor ${eventCursor ? `${eventCursor.txDigest}:${eventCursor.eventSeq}` : "not ready"}, ` +
        `startup settlements=${boot.settlements.size}`,
    );
    await runScan("startup", { settlements: boot.settlements });
  } catch (err) {
    console.error("[event] bootstrap failed:", (err as Error).message);
    await runScan("startup");
  }
  let nextFallbackAt = Date.now() + FALLBACK_SCAN_INTERVAL_MS;

  while (!stopping) {
    if (!eventCursor) {
      try {
        const boot = await bootstrapSettlementCursor();
        eventCursor = boot.cursor;
        if (eventCursor) {
          console.log(
            `[event] cursor ready ${eventCursor.txDigest}:${eventCursor.eventSeq}`,
          );
          if (boot.settlements.size > 0) {
            await runScan("event", {
              oracleIds: new Set(boot.settlements.keys()),
              settlements: boot.settlements,
            });
          }
        }
      } catch (err) {
        console.error(
          "[event] bootstrap retry failed:",
          (err as Error).message,
        );
      }
    } else {
      try {
        const polled = await pollSettlementEvents(eventCursor);
        eventCursor = polled.cursor;
        if (polled.events.length > 0) {
          const settlements = settlementSignals(polled.events);
          for (const e of polled.events) {
            console.log(
              `[event] OracleSettled ${e.oracleId.slice(0, 10)}… ` +
                `price=${e.settlementPrice} digest=${e.digest}`,
            );
          }
          await runScan("event", {
            oracleIds: new Set(settlements.keys()),
            settlements,
          });
        }
      } catch (err) {
        console.error("[event] poll failed:", (err as Error).message);
      }
    }

    if (Date.now() >= nextFallbackAt) {
      try {
        await runScan("fallback");
      } catch (err) {
        console.error("[scan:fallback] pass failed:", (err as Error).message);
      }
      nextFallbackAt = Date.now() + FALLBACK_SCAN_INTERVAL_MS;
    }
    await new Promise((r) => setTimeout(r, EVENT_POLL_MS));
  }
}

main().catch(async (err) => {
  console.error("fatal:", err);
  await prisma.$disconnect();
  process.exit(1);
});
