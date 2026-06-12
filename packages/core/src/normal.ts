/** Standard normal CDF via Abramowitz–Stegun 7.1.26 erf approximation (|err| < 1.5e-7). */
export function normCdf(x: number): number {
  if (Number.isNaN(x)) return NaN;
  if (x > 8) return 1;
  if (x < -8) return 0;
  const t = 1 / (1 + 0.3275911 * Math.abs(x) * Math.SQRT1_2);
  const erf =
    1 -
    t *
      (0.254829592 +
        t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
