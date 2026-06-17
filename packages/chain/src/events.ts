import { SuiJsonRpcClient, type EventId } from "@mysten/sui/jsonRpc";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { chainConfig } from "./config.js";

export interface OracleSettledEvent {
  cursor: EventId;
  digest: string;
  oracleId: string;
  expiryMs: number;
  settlementPrice: string;
  timestampMs: number;
}

export const oracleSettledEventType = `${chainConfig.predictPackage}::oracle::OracleSettled`;

export function makeEventClient() {
  return new SuiJsonRpcClient({
    network: chainConfig.network,
    url: chainConfig.jsonRpcUrl,
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value).toString();
  return null;
}

function numberField(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeAddress(value: string | null): string | null {
  if (!value) return null;
  try {
    return normalizeSuiAddress(value);
  } catch {
    return null;
  }
}

function normalizeOracleSettledEvent(event: {
  id: EventId;
  type: string;
  timestampMs?: string | null;
  parsedJson: unknown;
}): OracleSettledEvent | null {
  if (event.type !== oracleSettledEventType) return null;
  const json = record(event.parsedJson);
  if (!json) return null;

  const oracleId = normalizeAddress(stringField(json, "oracle_id"));
  const expiryMs = numberField(json, "expiry");
  const settlementPrice = stringField(json, "settlement_price");
  const timestampMs =
    Number(event.timestampMs ?? 0) || numberField(json, "timestamp") || 0;

  if (!oracleId || expiryMs === null || !settlementPrice) return null;
  return {
    cursor: event.id,
    digest: event.id.txDigest,
    oracleId,
    expiryMs,
    settlementPrice,
    timestampMs,
  };
}

export async function queryOracleSettledEvents(options: {
  client?: SuiJsonRpcClient;
  cursor?: EventId | null;
  limit?: number;
  order?: "ascending" | "descending";
  signal?: AbortSignal;
}): Promise<{ events: OracleSettledEvent[]; cursor: EventId | null }> {
  const rpc = options.client ?? makeEventClient();
  const page = await rpc.queryEvents({
    query: { MoveEventType: oracleSettledEventType },
    cursor: options.cursor ?? null,
    limit: options.limit ?? 50,
    order: options.order ?? "ascending",
    signal: options.signal,
  });
  const events = page.data
    .map(normalizeOracleSettledEvent)
    .filter((e): e is OracleSettledEvent => e !== null);
  return {
    events,
    cursor: page.nextCursor ?? events.at(-1)?.cursor ?? options.cursor ?? null,
  };
}
