const DAY_MS = 24 * 60 * 60 * 1000;

export interface SharePricePoint {
  tMs: number;
  sharePrice: number;
}

export interface ApyPoint {
  tMs: number;
  sharePrice: number;
  apy: number | null;
}

export interface VaultEconomicFields {
  vaultValueUsd: number | null;
  netDepositsUsd: number | null;
  totalSuppliedUsd: number | null;
  totalWithdrawnUsd: number | null;
  totalHousePnlUsd: number | null;
}

function baseUsd(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n =
    typeof value === "number"
      ? value
      : typeof value === "bigint"
        ? Number(value)
        : typeof value === "string"
          ? Number(value)
          : NaN;
  return Number.isFinite(n) ? n / 1e6 : null;
}

export function rollingApySeries(
  points: SharePricePoint[],
  windowDays = 7,
): ApyPoint[] {
  const sorted = points
    .filter((p) => Number.isFinite(p.tMs) && Number.isFinite(p.sharePrice))
    .filter((p) => p.sharePrice > 0)
    .slice()
    .sort((a, b) => a.tMs - b.tMs);
  const windowMs = windowDays * DAY_MS;
  let start = 0;

  return sorted.map((point, i) => {
    while (
      start + 1 < i &&
      sorted[start + 1]!.tMs <= point.tMs - windowMs
    ) {
      start++;
    }
    const base = sorted[start];
    const elapsedDays = base ? (point.tMs - base.tMs) / DAY_MS : 0;
    const apy =
      base && elapsedDays > 0
        ? (Math.pow(point.sharePrice / base.sharePrice, 365 / elapsedDays) -
            1) *
          100
        : null;
    return {
      tMs: point.tMs,
      sharePrice: point.sharePrice,
      apy: Number.isFinite(apy ?? NaN) ? apy : null,
    };
  });
}

export function vaultEconomicFields(
  summary: Record<string, unknown> | null | undefined,
): VaultEconomicFields {
  const vaultValueUsd = baseUsd(summary?.vault_value);
  const netDepositsUsd = baseUsd(summary?.net_deposits);
  const totalSuppliedUsd = baseUsd(summary?.total_supplied);
  const totalWithdrawnUsd = baseUsd(summary?.total_withdrawn);
  return {
    vaultValueUsd,
    netDepositsUsd,
    totalSuppliedUsd,
    totalWithdrawnUsd,
    totalHousePnlUsd:
      vaultValueUsd !== null && netDepositsUsd !== null
        ? vaultValueUsd - netDepositsUsd
        : null,
  };
}

export function parseSnapshotRawJson(
  rawJson: string | null | undefined,
): Record<string, unknown> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
