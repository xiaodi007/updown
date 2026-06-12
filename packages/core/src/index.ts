// @updown/core — pure pricing & risk math. No I/O, no chain deps.
// Implemented: SVI evaluator (binary/range fair price). D2: quote decomposition.
// D5: ±5σ stress test + loss-probability Monte Carlo for PLP.

export const CORE_VERSION = "0.1.0";
export { normCdf } from "./normal.js";
export {
  FLOAT_SCALING,
  type SviParams,
  decodeSviEvent,
  totalVariance,
  probAbove,
  binaryFairPrice,
  rangeFairPrice,
  impliedVol,
} from "./svi.js";
export {
  type DecomposedQuote,
  type QuoteFairness,
  EXPENSIVE_THRESHOLD_BPS,
  expensiveThresholdBps,
  decomposeQuote,
  formatUnits,
  assessQuote,
} from "./quote.js";
export {
  type SharePricePoint,
  type LossProbParams,
  type LossProbResult,
  type StressParams,
  type StressResult,
  barLogReturns,
  lpLossProbability,
  stressTest,
} from "./vaultRisk.js";
