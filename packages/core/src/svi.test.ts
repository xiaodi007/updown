import { describe, expect, it } from "vitest";
import { normCdf } from "./normal.js";
import {
  binaryFairPrice,
  decodeSviEvent,
  impliedVol,
  probAbove,
  rangeFairPrice,
  totalVariance,
} from "./svi.js";

// Real OracleSVIUpdated event captured from testnet indexer, 2026-06-12
// (oracle 0xbd95bb…, BTC 15-min expiry). FLOAT_SCALING = 1e9.
const LIVE_EVENT = {
  a: 12568,
  b: 1284090,
  rho: 174252593,
  rho_negative: true,
  m: 255910,
  m_negative: true,
  sigma: 1323797,
};

describe("normCdf", () => {
  it("matches known values", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normCdf(-1.959964)).toBeCloseTo(0.025, 4);
    expect(normCdf(10)).toBe(1);
    expect(normCdf(-10)).toBe(0);
  });
});

describe("SVI evaluator", () => {
  const p = decodeSviEvent(LIVE_EVENT);

  it("decodes fixed-point with sign flags", () => {
    expect(p.a).toBeCloseTo(1.2568e-5, 9);
    expect(p.rho).toBeCloseTo(-0.174252593, 9);
    expect(p.m).toBeCloseTo(-0.00025591, 9);
    expect(p.sigma).toBeGreaterThan(0);
  });

  it("total variance is positive around ATM", () => {
    expect(totalVariance(p, 0)).toBeGreaterThan(0);
    expect(totalVariance(p, 0.001)).toBeGreaterThan(0);
    expect(totalVariance(p, -0.001)).toBeGreaterThan(0);
  });

  it("recovers a plausible BTC short-expiry implied vol (~70%) from live params", () => {
    const iv = impliedVol(p, 0, 900); // 15 minutes to expiry
    expect(iv).toBeGreaterThan(0.4);
    expect(iv).toBeLessThan(1.2);
  });

  it("UP + DOWN prices sum to 1", () => {
    const F = 70_000;
    for (const K of [66_000, 69_500, 70_000, 70_500, 74_000]) {
      const up = binaryFairPrice(F, K, true, p);
      const down = binaryFairPrice(F, K, false, p);
      expect(up + down).toBeCloseTo(1, 12);
      expect(up).toBeGreaterThanOrEqual(0);
      expect(up).toBeLessThanOrEqual(1);
    }
  });

  it("P(above) is strictly decreasing in strike", () => {
    const F = 70_000;
    let prev = 1;
    for (const K of [66_000, 68_000, 70_000, 72_000, 74_000]) {
      const prob = probAbove(F, K, p);
      expect(prob).toBeLessThan(prev);
      prev = prob;
    }
  });

  it("ATM probability is near one half (within skew tolerance)", () => {
    const prob = probAbove(70_000, 70_000, p);
    expect(prob).toBeGreaterThan(0.4);
    expect(prob).toBeLessThan(0.6);
  });

  it("adjacent ranges tile the distribution", () => {
    const F = 70_000;
    const cuts = [66_000, 68_000, 70_000, 72_000, 74_000];
    let sum = 0;
    for (let i = 0; i < cuts.length - 1; i++) {
      const r = rangeFairPrice(F, cuts[i]!, cuts[i + 1]!, p);
      expect(r).toBeGreaterThan(0);
      sum += r;
    }
    const direct = probAbove(F, cuts[0]!, p) - probAbove(F, cuts[cuts.length - 1]!, p);
    expect(sum).toBeCloseTo(direct, 12);
  });

  it("degenerate variance falls back to indicator pricing", () => {
    const zero = { a: 0, b: 0, rho: 0, m: 0, sigma: 0 };
    expect(probAbove(70_000, 60_000, zero)).toBe(1);
    expect(probAbove(70_000, 80_000, zero)).toBe(0);
    expect(probAbove(70_000, 70_000, zero)).toBe(0.5);
  });
});
