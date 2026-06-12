/**
 * PLP vault risk — the two honest numbers behind "Be the House":
 *
 * 1. lpLossProbability — P(LP share value lower in `horizonDays`), by block
 *    bootstrap of the vault's OWN realized share-price returns. Share price
 *    (vault value / PLP supply) is invariant to supplies/withdrawals, so the
 *    series captures exactly what an LP experienced: spread income vs payout
 *    lumps. No model of future flow — just "if the recent regime repeats".
 *
 * 2. stressTest — instantaneous ±Nσ spot shock against the protocol's own
 *    worst-case number (total_max_payout): what's left of the vault if the
 *    whole open book realizes against it.
 *
 * Pure functions, deterministic under `seed` (mulberry32) — no I/O.
 */

export interface SharePricePoint {
  tMs: number;
  /** vault value / PLP supply, any consistent unit */
  sharePrice: number;
}

export interface LossProbParams {
  horizonDays: number;
  paths?: number;
  /** resample bar width; default 5 min ≈ oracle settlement cadence */
  barMs?: number;
  seed?: number;
}

export interface LossProbResult {
  /** P(horizon return < 0) in [0,1] */
  lossProb: number;
  /** horizon simple-return quantiles */
  p05: number;
  p50: number;
  p95: number;
  /** how much history actually backed this (may be < horizonDays) */
  sampleDays: number;
  /** resampled bars available */
  bars: number;
}

/** mulberry32 — tiny deterministic PRNG, good enough for bootstrap draws. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Last share price per bar → log returns between consecutive non-empty bars. */
export function barLogReturns(series: SharePricePoint[], barMs: number): number[] {
  const sorted = [...series]
    .filter((p) => Number.isFinite(p.sharePrice) && p.sharePrice > 0)
    .sort((a, b) => a.tMs - b.tMs);
  const lastPerBar = new Map<number, number>();
  for (const p of sorted) lastPerBar.set(Math.floor(p.tMs / barMs), p.sharePrice);
  const closes = [...lastPerBar.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    returns.push(Math.log(cur / prev));
  }
  return returns;
}

export function lpLossProbability(
  series: SharePricePoint[],
  params: LossProbParams,
): LossProbResult {
  const barMs = params.barMs ?? 5 * 60_000;
  const paths = params.paths ?? 4000;
  const returns = barLogReturns(series, barMs);
  if (returns.length < 12) {
    throw new Error(`need ≥12 bars of share-price history, have ${returns.length}`);
  }
  const horizonBars = Math.max(1, Math.round((params.horizonDays * 86_400_000) / barMs));
  const rand = mulberry32(params.seed ?? 42);

  const horizonReturns = new Array<number>(paths);
  let losses = 0;
  for (let p = 0; p < paths; p++) {
    let sum = 0;
    for (let i = 0; i < horizonBars; i++) {
      sum += returns[Math.floor(rand() * returns.length)]!;
    }
    horizonReturns[p] = Math.expm1(sum);
    if (sum < 0) losses++;
  }
  horizonReturns.sort((a, b) => a - b);
  const q = (x: number) => horizonReturns[Math.min(paths - 1, Math.floor(x * paths))]!;

  const tsSorted = series.map((p) => p.tMs).sort((a, b) => a - b);
  const spanMs = tsSorted.length > 1 ? tsSorted[tsSorted.length - 1]! - tsSorted[0]! : 0;
  return {
    lossProb: losses / paths,
    p05: q(0.05),
    p50: q(0.5),
    p95: q(0.95),
    sampleDays: +(spanMs / 86_400_000).toFixed(2),
    bars: returns.length,
  };
}

export interface StressParams {
  /** current forward/spot, USD */
  spotUsd: number;
  /** current ATM implied vol, annualized (e.g. 0.38) */
  sigmaAnnual: number;
  /** shock horizon for σ scaling, days (e.g. 1) */
  horizonDays: number;
  vaultValueUsd: number;
  totalMtmUsd: number;
  totalMaxPayoutUsd: number;
}

export interface StressResult {
  nSigma: number;
  /** size of the ±Nσ move over the horizon, as a fraction (0.08 = 8%) */
  shockPct: number;
  spotUpUsd: number;
  spotDownUsd: number;
  /** payouts beyond what's already reserved in mark-to-market */
  worstCaseExtraLossUsd: number;
  /** vault value if the whole open book realizes against the vault */
  vaultValueAfterWorstUsd: number;
  /** vault value / total max payout — >1 means fully covered even then */
  coverageRatio: number;
}

export function stressTest(p: StressParams, nSigma = 5): StressResult {
  const shockPct = nSigma * p.sigmaAnnual * Math.sqrt(p.horizonDays / 365);
  const extra = Math.max(0, p.totalMaxPayoutUsd - p.totalMtmUsd);
  return {
    nSigma,
    shockPct,
    spotUpUsd: p.spotUsd * (1 + shockPct),
    spotDownUsd: p.spotUsd * (1 - shockPct),
    worstCaseExtraLossUsd: extra,
    vaultValueAfterWorstUsd: p.vaultValueUsd - extra,
    coverageRatio: p.totalMaxPayoutUsd > 0 ? p.vaultValueUsd / p.totalMaxPayoutUsd : Infinity,
  };
}
