/**
 * Read-side helpers against predict-server (the protocol's hosted indexer).
 * Shared by @updown/api (user endpoints) and @updown/keeper (redeem scan) so
 * row parsing never drifts between the two. Callers own caching/retry policy.
 */

const DEFAULT_SERVER =
  process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";

function managerIdOf(row: Record<string, unknown>): string | null {
  const value = row.manager_id ?? row.predict_manager_id ?? row.id;
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value)
    ? value
    : null;
}

function rowTime(row: Record<string, unknown>): number {
  const value =
    row.checkpoint_timestamp_ms ?? row.timestamp_ms ?? row.created_at;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value) || 0;
  return 0;
}

function baseUnitString(value: unknown): string {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value).toString();
  return "0";
}

function numberValue(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value) || 0;
  return 0;
}

function boolValue(value: unknown): boolean {
  return value === true || String(value) === "true";
}

function addressValue(value: unknown): string | null {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value)
    ? value
    : null;
}

function usdValue(value: unknown): number | null {
  const base = baseUnitString(value);
  return base === "0" && value === undefined ? null : Number(base) / 1e6;
}

export type ProtocolActivityKind =
  | "bet"
  | "redeem"
  | "lp_supply"
  | "lp_withdraw";

export interface ProtocolActivityEvent {
  kind: ProtocolActivityKind;
  tMs: number;
  digest: string;
  wallet: string | null;
  managerId: string | null;
  oracleId: string | null;
  expiryMs: number | null;
  strikeUsd: number | null;
  side: "UP" | "DOWN" | null;
  costUsd: number | null;
  payoutUsd: number | null;
  amountUsd: number | null;
  shares: number | null;
}

export interface ProtocolActivityStats {
  bettorWallets24h: number;
  betCount24h: number;
  betCost24hUsd: number;
  livePayoutUsd: number;
  lpSuppliers24h: number;
  lpNetInflow24hUsd: number;
}

export interface ProtocolActivitySummary {
  generatedAt: string;
  stats: ProtocolActivityStats;
  events: ProtocolActivityEvent[];
  degraded: Array<{ source: string; error: string }>;
}

export interface WalletLpEvent {
  kind: "supply" | "withdraw";
  tMs: number;
  digest: string;
  wallet: string;
  amountUsd: number;
  shares: number;
}

export function parseMintedActivity(
  row: Record<string, unknown>,
): ProtocolActivityEvent {
  return {
    kind: "bet",
    tMs: numberValue(row.checkpoint_timestamp_ms ?? row.timestamp_ms),
    digest: String(row.digest ?? ""),
    wallet: addressValue(row.trader) ?? addressValue(row.sender),
    managerId: addressValue(row.manager_id),
    oracleId: addressValue(row.oracle_id),
    expiryMs: numberValue(row.expiry) || null,
    strikeUsd:
      row.strike === undefined
        ? null
        : Math.round(numberValue(row.strike) / 1e9),
    side: boolValue(row.is_up) ? "UP" : "DOWN",
    costUsd: usdValue(row.cost),
    payoutUsd: usdValue(row.quantity),
    amountUsd: null,
    shares: null,
  };
}

export function parseRedeemedActivity(
  row: Record<string, unknown>,
): ProtocolActivityEvent {
  return {
    kind: "redeem",
    tMs: numberValue(row.checkpoint_timestamp_ms ?? row.timestamp_ms),
    digest: String(row.digest ?? ""),
    wallet:
      addressValue(row.owner) ??
      addressValue(row.trader) ??
      addressValue(row.sender),
    managerId: addressValue(row.manager_id),
    oracleId: addressValue(row.oracle_id),
    expiryMs: numberValue(row.expiry) || null,
    strikeUsd:
      row.strike === undefined
        ? null
        : Math.round(numberValue(row.strike) / 1e9),
    side: boolValue(row.is_up) ? "UP" : "DOWN",
    costUsd: null,
    payoutUsd: usdValue(row.payout ?? row.quantity),
    amountUsd: null,
    shares: null,
  };
}

export function parseLpSupplyActivity(
  row: Record<string, unknown>,
): ProtocolActivityEvent {
  return {
    kind: "lp_supply",
    tMs: numberValue(row.checkpoint_timestamp_ms ?? row.timestamp_ms),
    digest: String(row.digest ?? ""),
    wallet: addressValue(row.supplier) ?? addressValue(row.sender),
    managerId: null,
    oracleId: null,
    expiryMs: null,
    strikeUsd: null,
    side: null,
    costUsd: null,
    payoutUsd: null,
    amountUsd: usdValue(row.amount),
    shares: usdValue(row.shares_minted),
  };
}

export function parseLpWithdrawalActivity(
  row: Record<string, unknown>,
): ProtocolActivityEvent {
  return {
    kind: "lp_withdraw",
    tMs: numberValue(row.checkpoint_timestamp_ms ?? row.timestamp_ms),
    digest: String(row.digest ?? ""),
    wallet: addressValue(row.withdrawer) ?? addressValue(row.sender),
    managerId: null,
    oracleId: null,
    expiryMs: null,
    strikeUsd: null,
    side: null,
    costUsd: null,
    payoutUsd: null,
    amountUsd: usdValue(row.amount),
    shares: usdValue(row.shares_burned),
  };
}

export function summarizeProtocolActivity(
  events: ProtocolActivityEvent[],
  now = Date.now(),
): ProtocolActivityStats {
  const since = now - 24 * 60 * 60 * 1000;
  const recent = events.filter((event) => event.tMs >= since);
  const bets24h = recent.filter((event) => event.kind === "bet");
  const walletSet = new Set(
    bets24h
      .map((event) => event.wallet)
      .filter((wallet): wallet is string => Boolean(wallet)),
  );
  const suppliers = new Set(
    recent
      .filter((event) => event.kind === "lp_supply")
      .map((event) => event.wallet)
      .filter((wallet): wallet is string => Boolean(wallet)),
  );
  const sum = (
    rows: ProtocolActivityEvent[],
    key: "costUsd" | "payoutUsd" | "amountUsd",
  ) => rows.reduce((acc, event) => acc + (event[key] ?? 0), 0);
  const lpSupplies = recent.filter((event) => event.kind === "lp_supply");
  const lpWithdrawals = recent.filter((event) => event.kind === "lp_withdraw");

  return {
    bettorWallets24h: walletSet.size,
    betCount24h: bets24h.length,
    betCost24hUsd: sum(bets24h, "costUsd"),
    livePayoutUsd: sum(
      events.filter(
        (event) =>
          event.kind === "bet" &&
          event.expiryMs !== null &&
          event.expiryMs > now,
      ),
      "payoutUsd",
    ),
    lpSuppliers24h: suppliers.size,
    lpNetInflow24hUsd:
      sum(lpSupplies, "amountUsd") - sum(lpWithdrawals, "amountUsd"),
  };
}

function predictFilter(
  rows: Array<Record<string, unknown>>,
  predictId?: string,
) {
  if (!predictId) return rows;
  const wanted = predictId.toLowerCase();
  return rows.filter(
    (row) => String(row.predict_id ?? "").toLowerCase() === wanted,
  );
}

async function activityRows(
  path: string,
  source: string,
  degraded: Array<{ source: string; error: string }>,
  server: string,
  predictId?: string,
): Promise<Array<Record<string, unknown>>> {
  try {
    const res = await fetch(`${server}${path}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows)
      ? predictFilter(rows as Array<Record<string, unknown>>, predictId)
      : [];
  } catch (err) {
    degraded.push({ source, error: (err as Error).message });
    return [];
  }
}

export async function protocolActivitySummary(
  opts: {
    server?: string;
    predictId?: string;
    now?: number;
    limit?: number;
  } = {},
): Promise<ProtocolActivitySummary> {
  const server = opts.server ?? DEFAULT_SERVER;
  const now = opts.now ?? Date.now();
  const limit = opts.limit ?? 40;
  const degraded: Array<{ source: string; error: string }> = [];

  const [mints, redeems, supplies, withdrawals] = await Promise.all([
    activityRows(
      "/positions/minted",
      "positions-minted",
      degraded,
      server,
      opts.predictId,
    ),
    activityRows(
      "/positions/redeemed",
      "positions-redeemed",
      degraded,
      server,
      opts.predictId,
    ),
    activityRows(
      "/lp/supplies",
      "lp-supplies",
      degraded,
      server,
      opts.predictId,
    ),
    activityRows(
      "/lp/withdrawals",
      "lp-withdrawals",
      degraded,
      server,
      opts.predictId,
    ),
  ]);

  const events = [
    ...mints.map(parseMintedActivity),
    ...redeems.map(parseRedeemedActivity),
    ...supplies.map(parseLpSupplyActivity),
    ...withdrawals.map(parseLpWithdrawalActivity),
  ]
    .filter((event) => event.digest.length > 0 && event.tMs > 0)
    .sort((a, b) => b.tMs - a.tMs);

  return {
    generatedAt: new Date(now).toISOString(),
    stats: summarizeProtocolActivity(events, now),
    events: events.slice(0, limit),
    degraded,
  };
}

/** LP supply/withdraw rows for one wallet, normalized newest-independent. */
export async function walletLpEvents(
  address: string,
  opts: { server?: string; predictId?: string } = {},
): Promise<WalletLpEvent[]> {
  const server = opts.server ?? DEFAULT_SERVER;
  const key = address.toLowerCase();
  const degraded: Array<{ source: string; error: string }> = [];
  const [supplies, withdrawals] = await Promise.all([
    activityRows(
      `/lp/supplies?supplier=${key}`,
      "lp-supplies",
      degraded,
      server,
      opts.predictId,
    ),
    activityRows(
      `/lp/withdrawals?withdrawer=${key}`,
      "lp-withdrawals",
      degraded,
      server,
      opts.predictId,
    ),
  ]);
  if (degraded.length > 0) {
    throw new Error(degraded.map((d) => `${d.source}: ${d.error}`).join("; "));
  }
  const events = [
    ...supplies.map(parseLpSupplyActivity),
    ...withdrawals.map(parseLpWithdrawalActivity),
  ];
  return events
    .filter((event) => event.wallet?.toLowerCase() === key)
    .filter(
      (event) =>
        event.amountUsd !== null &&
        event.shares !== null &&
        event.tMs > 0 &&
        event.digest.length > 0,
    )
    .map((event) => ({
      kind: event.kind === "lp_supply" ? ("supply" as const) : ("withdraw" as const),
      tMs: event.tMs,
      digest: event.digest,
      wallet: event.wallet!,
      amountUsd: event.amountUsd!,
      shares: event.shares!,
    }))
    .sort((a, b) => a.tMs - b.tMs);
}

/** All PredictManagers created by `address` (owner/sender match, newest first). */
export async function findManagerIds(
  address: string,
  server: string = DEFAULT_SERVER,
): Promise<string[]> {
  const key = address.toLowerCase();
  // server-side filter first — the bare list is windowed (~400 newest rows),
  // so older managers fall out of it as the protocol accrues users
  const filtered = await fetch(`${server}/managers?owner=${key}`, {
    signal: AbortSignal.timeout(20000),
  });
  let rows: Array<Record<string, unknown>> = filtered.ok
    ? await filtered.json()
    : [];
  if (rows.length === 0) {
    // fallback: full list + local owner/sender match (pre-D4-4 behavior)
    const res = await fetch(`${server}/managers`, {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return [];
    const all = (await res.json()) as Array<Record<string, unknown>>;
    rows = all.filter(
      (r) =>
        String(r.sender ?? "").toLowerCase() === key ||
        String(r.owner ?? "").toLowerCase() === key,
    );
  }
  const matches = rows
    .filter((r) => managerIdOf(r))
    .sort((a, b) => rowTime(b) - rowTime(a));
  return Array.from(
    new Set(matches.map(managerIdOf).filter((id): id is string => id !== null)),
  );
}

/** One row of `/managers/:id/positions/summary`, normalized. */
export interface PositionSummary {
  managerId: string;
  oracleId: string;
  expiryMs: number;
  strikeRaw: string; // 1e9-scaled protocol units — exact market_key::new argument
  strikeUsd: number;
  isUp: boolean;
  /** Lifetime minted (what the UI shows as position size). */
  mintedQuantity: string;
  /** Still-unredeemed quantity (what a keeper can redeem). */
  openQuantity: string;
  cost: string;
  payout: string;
  activityAtMs: number;
  status: string; // open | settling | redeemed (server vocabulary)
}

export interface PositionKeyParts {
  managerId: string;
  oracleId: string;
  expiryMs: number;
  strikeRaw: string;
  isUp: boolean;
}

export interface RedeemedPositionEvent extends PositionKeyParts {
  digest: string;
  eventDigest: string | null;
  owner: string | null;
  executor: string | null;
  quantity: string;
  payout: string;
  tMs: number;
}

export async function managerPositions(
  managerId: string,
  server: string = DEFAULT_SERVER,
): Promise<PositionSummary[]> {
  const res = await fetch(`${server}/managers/${managerId}/positions/summary`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    managerId,
    oracleId: String(row.oracle_id ?? ""),
    expiryMs: numberValue(row.expiry),
    strikeRaw: baseUnitString(row.strike),
    strikeUsd: Math.round(numberValue(row.strike) / 1e9),
    isUp: row.is_up === true || String(row.is_up) === "true",
    mintedQuantity: baseUnitString(row.minted_quantity ?? row.open_quantity),
    openQuantity: baseUnitString(row.open_quantity ?? row.minted_quantity),
    cost: baseUnitString(row.total_cost ?? row.open_cost_basis),
    payout: baseUnitString(row.total_payout),
    activityAtMs: numberValue(row.last_activity_at ?? row.first_minted_at),
    status: String(row.status ?? "open"),
  }));
}

export async function recentRedeemedPositions(
  server: string = DEFAULT_SERVER,
): Promise<RedeemedPositionEvent[]> {
  const res = await fetch(`${server}/positions/redeemed`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows
    .map((row) => ({
      digest: String(row.digest ?? ""),
      eventDigest:
        typeof row.event_digest === "string" ? row.event_digest : null,
      managerId: String(row.manager_id ?? ""),
      owner: typeof row.owner === "string" ? row.owner : null,
      executor: typeof row.executor === "string" ? row.executor : null,
      oracleId: String(row.oracle_id ?? ""),
      expiryMs: numberValue(row.expiry),
      strikeRaw: baseUnitString(row.strike),
      isUp: boolValue(row.is_up),
      quantity: baseUnitString(row.quantity),
      payout: baseUnitString(row.payout),
      tMs: numberValue(row.checkpoint_timestamp_ms),
    }))
    .filter(
      (row) =>
        row.digest.length > 0 &&
        /^0x[0-9a-f]{64}$/i.test(row.managerId) &&
        /^0x[0-9a-f]{64}$/i.test(row.oracleId),
    );
}

export function findRedeemedEventForPosition(
  position: PositionKeyParts,
  rows: RedeemedPositionEvent[],
): RedeemedPositionEvent | null {
  return (
    rows.find(
      (row) =>
        row.managerId.toLowerCase() === position.managerId.toLowerCase() &&
        row.oracleId.toLowerCase() === position.oracleId.toLowerCase() &&
        row.expiryMs === position.expiryMs &&
        row.strikeRaw === position.strikeRaw &&
        row.isUp === position.isUp &&
        BigInt(row.payout) > 0n,
    ) ?? null
  );
}

export async function findRedeemedEvent(
  position: PositionKeyParts,
  server: string = DEFAULT_SERVER,
): Promise<RedeemedPositionEvent | null> {
  return findRedeemedEventForPosition(
    position,
    await recentRedeemedPositions(server),
  );
}

/** `trading_balance` of one manager, base units as string ("0" on any failure). */
export async function managerBalance(
  managerId: string,
  server: string = DEFAULT_SERVER,
): Promise<string> {
  try {
    const res = await fetch(`${server}/managers/${managerId}/summary`, {
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const s = (await res.json()) as { trading_balance?: number | string };
      return String(s.trading_balance ?? "0");
    }
  } catch {
    // fall through — callers treat "0" as unknown-but-spendable-nothing
  }
  return "0";
}
