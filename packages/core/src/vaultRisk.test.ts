import { describe, expect, it } from "vitest";
import { barLogReturns, lpLossProbability, stressTest, type SharePricePoint } from "./vaultRisk.js";

const BAR = 5 * 60_000;

/** synthetic share-price series: one point per bar, multiplicative steps */
function series(steps: number[], startMs = 0): SharePricePoint[] {
  let price = 1;
  const out: SharePricePoint[] = [{ tMs: startMs, sharePrice: price }];
  steps.forEach((s, i) => {
    price *= 1 + s;
    out.push({ tMs: startMs + (i + 1) * BAR, sharePrice: price });
  });
  return out;
}

describe("barLogReturns", () => {
  it("collapses intra-bar ticks to last price and skips bad points", () => {
    const pts: SharePricePoint[] = [
      { tMs: 0, sharePrice: 1 },
      { tMs: 1000, sharePrice: 99 }, // same bar — superseded by last tick
      { tMs: BAR - 1, sharePrice: 1 },
      { tMs: BAR, sharePrice: 1.1 },
      { tMs: 2 * BAR, sharePrice: NaN },
      { tMs: 3 * BAR, sharePrice: 1.21 },
    ];
    const r = barLogReturns(pts, BAR);
    expect(r).toHaveLength(2);
    expect(r[0]).toBeCloseTo(Math.log(1.1), 10);
    expect(r[1]).toBeCloseTo(Math.log(1.1), 10);
  });
});

describe("lpLossProbability", () => {
  it("is 0 when every observed return is positive", () => {
    const r = lpLossProbability(series(Array(48).fill(0.001)), {
      horizonDays: 7,
      paths: 500,
      seed: 1,
    });
    expect(r.lossProb).toBe(0);
    expect(r.p05).toBeGreaterThan(0);
  });

  it("is 1 when every observed return is negative", () => {
    const r = lpLossProbability(series(Array(48).fill(-0.001)), {
      horizonDays: 7,
      paths: 500,
      seed: 1,
    });
    expect(r.lossProb).toBe(1);
  });

  it("is ~0.5 for symmetric zero-drift returns", () => {
    const steps = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 0.002 : -0.002 / 1.002));
    const r = lpLossProbability(series(steps), { horizonDays: 7, paths: 4000, seed: 7 });
    expect(r.lossProb).toBeGreaterThan(0.3);
    expect(r.lossProb).toBeLessThan(0.7);
  });

  it("is deterministic under a fixed seed", () => {
    const steps = Array.from({ length: 100 }, (_, i) => Math.sin(i) * 0.003);
    const a = lpLossProbability(series(steps), { horizonDays: 3, paths: 1000, seed: 9 });
    const b = lpLossProbability(series(steps), { horizonDays: 3, paths: 1000, seed: 9 });
    expect(a).toEqual(b);
  });

  it("rises when downside outcomes get fatter", () => {
    const mild = Array.from({ length: 100 }, (_, i) => (i % 4 === 0 ? -0.004 : 0.002));
    const harsh = Array.from({ length: 100 }, (_, i) => (i % 4 === 0 ? -0.012 : 0.002));
    const a = lpLossProbability(series(mild), { horizonDays: 7, paths: 2000, seed: 3 });
    const b = lpLossProbability(series(harsh), { horizonDays: 7, paths: 2000, seed: 3 });
    expect(b.lossProb).toBeGreaterThan(a.lossProb);
  });

  it("throws on insufficient history", () => {
    expect(() =>
      lpLossProbability(series(Array(5).fill(0.001)), { horizonDays: 7, paths: 100 }),
    ).toThrow(/12 bars/);
  });
});

describe("stressTest", () => {
  const base = {
    spotUsd: 63_400,
    sigmaAnnual: 0.38,
    horizonDays: 1,
    vaultValueUsd: 1_000_000,
    totalMtmUsd: 700,
    totalMaxPayoutUsd: 9_000,
  };

  it("scales the shock with σ and reports both directions", () => {
    const r = stressTest(base);
    expect(r.nSigma).toBe(5);
    expect(r.shockPct).toBeCloseTo(5 * 0.38 * Math.sqrt(1 / 365), 10);
    expect(r.spotUpUsd).toBeGreaterThan(base.spotUsd);
    expect(r.spotDownUsd).toBeLessThan(base.spotUsd);
    const half = stressTest({ ...base, sigmaAnnual: 0.19 });
    expect(half.shockPct).toBeCloseTo(r.shockPct / 2, 10);
  });

  it("worst case = max payout beyond MTM reserve; coverage is value/maxPayout", () => {
    const r = stressTest(base);
    expect(r.worstCaseExtraLossUsd).toBe(9_000 - 700);
    expect(r.vaultValueAfterWorstUsd).toBe(1_000_000 - 8_300);
    expect(r.coverageRatio).toBeCloseTo(1_000_000 / 9_000, 10);
  });

  it("is monotone in totalMaxPayout", () => {
    const a = stressTest(base);
    const b = stressTest({ ...base, totalMaxPayoutUsd: 18_000 });
    expect(b.vaultValueAfterWorstUsd).toBeLessThan(a.vaultValueAfterWorstUsd);
    expect(b.coverageRatio).toBeLessThan(a.coverageRatio);
  });
});
