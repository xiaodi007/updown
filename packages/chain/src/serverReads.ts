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
