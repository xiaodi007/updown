import { normCdf } from "./normal.js";

/**
 * SVI (Stochastic Volatility Inspired, Gatheral) total-variance curve, as used by
 * DeepBook Predict's OracleSVI. On-chain params are fixed-point u64/i64 with
 * FLOAT_SCALING = 1e9 (verified in vendor sources/helper/constants.move).
 *
 *   w(k) = a + b * ( rho * (k - m) + sqrt((k - m)^2 + sigma^2) )
 *
 * where k = ln(strike / forward) is log-moneyness and w is TOTAL implied
 * variance to expiry (not annualized vol).
 */
export interface SviParams {
  a: number;
  b: number;
  rho: number; // in (-1, 1)
  m: number;
  sigma: number; // > 0
}

export const FLOAT_SCALING = 1e9;

/** Decode a raw OracleSVIUpdated event payload (indexer rawJson) into floats. */
export function decodeSviEvent(raw: {
  a: number | string;
  b: number | string;
  rho: number | string;
  rho_negative?: boolean;
  m: number | string;
  m_negative?: boolean;
  sigma: number | string;
}): SviParams {
  const n = (v: number | string) => Number(v) / FLOAT_SCALING;
  return {
    a: n(raw.a),
    b: n(raw.b),
    rho: n(raw.rho) * (raw.rho_negative ? -1 : 1),
    m: n(raw.m) * (raw.m_negative ? -1 : 1),
    sigma: n(raw.sigma),
  };
}

/** Total implied variance at log-moneyness k. */
export function totalVariance(p: SviParams, k: number): number {
  const km = k - p.m;
  return p.a + p.b * (p.rho * km + Math.sqrt(km * km + p.sigma * p.sigma));
}

/**
 * Risk-neutral probability that settlement > strike (the fair price of an UP binary
 * paying 1), under lognormal with SVI total variance at the strike's own moneyness:
 *   P(S_T > K) = N(d2),  d2 = -k/sqrt(w) - sqrt(w)/2,  k = ln(K/F)
 */
export function probAbove(forward: number, strike: number, p: SviParams): number {
  if (!(forward > 0) || !(strike > 0)) return NaN;
  const k = Math.log(strike / forward);
  const w = totalVariance(p, k);
  if (!(w > 0)) return forward > strike ? 1 : forward < strike ? 0 : 0.5;
  const sqrtW = Math.sqrt(w);
  return normCdf(-k / sqrtW - sqrtW / 2);
}

/** Fair price of a binary: UP pays 1 if settlement > strike; DOWN pays 1 otherwise. */
export function binaryFairPrice(
  forward: number,
  strike: number,
  isUp: boolean,
  p: SviParams,
): number {
  const up = probAbove(forward, strike, p);
  return isUp ? up : 1 - up;
}

/** Fair price of a vertical range paying 1 if settlement ∈ (lower, higher]. */
export function rangeFairPrice(
  forward: number,
  lower: number,
  higher: number,
  p: SviParams,
): number {
  if (!(higher > lower)) return NaN;
  return probAbove(forward, lower, p) - probAbove(forward, higher, p);
}

/** Annualized implied vol at k, given seconds to expiry (for display/sanity only). */
export function impliedVol(p: SviParams, k: number, secondsToExpiry: number): number {
  const YEAR_SECONDS = 31_536_000;
  const tau = secondsToExpiry / YEAR_SECONDS;
  if (!(tau > 0)) return NaN;
  return Math.sqrt(totalVariance(p, k) / tau);
}
