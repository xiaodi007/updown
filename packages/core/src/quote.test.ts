import { describe, expect, it } from "vitest";
import { assessQuote, decomposeQuote, expensiveThresholdBps, formatUnits } from "./quote.js";

describe("decomposeQuote", () => {
  // Live numbers from the D1 reconciliation probe: 10 dUSDC payout cost 6.407322
  it("matches the live UP quote from 2026-06-12", () => {
    const d = decomposeQuote(6_407_322n, 10_000_000n);
    expect(d.netWin).toBe(3_592_678n);
    expect(d.maxLoss).toBe(6_407_322n);
    expect(d.multiple).toBeCloseTo(1.5607, 3);
    expect(d.impliedProb).toBeCloseTo(0.6407, 4);
  });

  it("pay 10 → win back 18.4 sentence numbers", () => {
    // ask price 0.5435 → cost 5.435 for 10 payout
    const d = decomposeQuote(5_435_000n, 10_000_000n);
    expect(formatUnits(d.payout, 6)).toBe("10.00");
    expect(formatUnits(d.cost, 6)).toBe("5.43");
    expect(d.multiple).toBeCloseTo(1.84, 2);
  });

  it("rejects nonsense", () => {
    expect(() => decomposeQuote(1n, 0n)).toThrow();
    expect(() => decomposeQuote(-1n, 10n)).toThrow();
  });
});

describe("formatUnits", () => {
  it("formats without float drift", () => {
    expect(formatUnits(6_407_322n, 6)).toBe("6.40");
    expect(formatUnits(123n, 6, 6)).toBe("0.000123");
    expect(formatUnits(-1_500_000n, 6)).toBe("-1.50");
    expect(formatUnits(10_000_000n, 6, 0)).toBe("10");
  });
});

describe("assessQuote", () => {
  it("flags the live UP side as expensive (258bps > 150bps)", () => {
    const a = assessQuote(0.6407, 0.6246);
    expect(a.deviationBps).toBeCloseTo(258, 0);
    expect(a.expensive).toBe(true);
  });

  it("passes the live DOWN side (78bps)", () => {
    const a = assessQuote(0.3783, 0.3754);
    expect(a.deviationBps).toBeCloseTo(77, 0);
    expect(a.expensive).toBe(false);
  });

  it("handles degenerate fair values", () => {
    expect(assessQuote(0.5, 0).expensive).toBe(false);
    expect(Number.isNaN(assessQuote(0.5, 0).deviationBps)).toBe(true);
  });
});

describe("expensiveThresholdBps tiers", () => {
  it("uses 150bps with >10min runway", () => {
    expect(expensiveThresholdBps(601)).toBe(150);
    expect(expensiveThresholdBps(3600)).toBe(150);
  });

  it("uses 300bps between 5 and 10 minutes", () => {
    expect(expensiveThresholdBps(600)).toBe(300);
    expect(expensiveThresholdBps(300)).toBe(300);
  });

  it("uses 600bps under 5 minutes", () => {
    expect(expensiveThresholdBps(299)).toBe(600);
    expect(expensiveThresholdBps(10)).toBe(600);
  });

  it("258bps quote: expensive at 12min, fine at 7min (tier behavior end-to-end)", () => {
    const far = assessQuote(0.6407, 0.6246, { secondsToExpiry: 720 });
    const near = assessQuote(0.6407, 0.6246, { secondsToExpiry: 420 });
    expect(far.expensive).toBe(true);
    expect(near.expensive).toBe(false);
    expect(expensiveThresholdBps(undefined)).toBe(150);
  });
});
