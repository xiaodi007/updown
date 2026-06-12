/**
 * Quote decomposition — turns protocol quote numbers into the three plain
 * sentences the UI shows. All inputs in quote base units (e.g. dUSDC 6dp)
 * unless noted. No parimutuel math anywhere: the vault is the counterparty
 * and price ≈ risk-neutral probability.
 */

export interface DecomposedQuote {
  /** what the user pays now, base units */
  cost: bigint;
  /** what a winning position pays at settlement, base units (= quantity) */
  payout: bigint;
  /** payout − cost: net profit if right, base units */
  netWin: bigint;
  /** −cost: the most the user can lose, base units (always = cost) */
  maxLoss: bigint;
  /** payout / cost, e.g. 1.84 → "win back 1.84×" */
  multiple: number;
  /** cost / payout in [0,1] — the protocol's probability-price for this side */
  impliedProb: number;
}

export function decomposeQuote(mintCost: bigint, quantity: bigint): DecomposedQuote {
  if (quantity <= 0n) throw new Error("quantity must be positive");
  if (mintCost < 0n) throw new Error("mintCost must be non-negative");
  const cost = mintCost;
  return {
    cost,
    payout: quantity,
    netWin: quantity - cost,
    maxLoss: cost,
    multiple: cost > 0n ? Number(quantity) / Number(cost) : Infinity,
    impliedProb: Number(cost) / Number(quantity),
  };
}

/** Format base units as a decimal string (no float drift), e.g. 6407322 @6dp → "6.41". */
export function formatUnits(amount: bigint, decimals: number, dp = 2): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, dp);
  return `${neg ? "-" : ""}${whole}${dp > 0 ? "." + fracStr : ""}`;
}

export interface QuoteFairness {
  /** (ask − fair) / fair in basis points; positive = quote expensive vs fair */
  deviationBps: number;
  /** true when deviation exceeds the warn threshold */
  expensive: boolean;
  /** fair value of this side in [0,1] from our SVI evaluator */
  fair: number;
}

export const EXPENSIVE_THRESHOLD_BPS = 150;

/**
 * Time-tiered expensive threshold: spreads widen near expiry BY DESIGN (fee ramp),
 * so a flat threshold cries wolf (measured 64% flag rate on testnet with flat 150).
 *   > 10 min: 150bps · 5–10 min: 300bps · < 5 min: 600bps
 */
export function expensiveThresholdBps(secondsToExpiry?: number): number {
  if (secondsToExpiry === undefined || !Number.isFinite(secondsToExpiry)) {
    return EXPENSIVE_THRESHOLD_BPS;
  }
  if (secondsToExpiry > 600) return 150;
  if (secondsToExpiry >= 300) return 300;
  return 600;
}

/** Compare a protocol ask price (cost/quantity in [0,1]) against our fair price. */
export function assessQuote(
  askPrice: number,
  fair: number,
  opts: { thresholdBps?: number; secondsToExpiry?: number } = {},
): QuoteFairness {
  if (!(fair > 0) || !(fair < 1)) {
    return { deviationBps: NaN, expensive: false, fair };
  }
  const threshold = opts.thresholdBps ?? expensiveThresholdBps(opts.secondsToExpiry);
  const deviationBps = ((askPrice - fair) / fair) * 10_000;
  return { deviationBps, expensive: deviationBps > threshold, fair };
}
