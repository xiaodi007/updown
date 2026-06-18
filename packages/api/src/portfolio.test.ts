import { describe, expect, it } from "vitest";
import type { PositionSummary } from "@updown/chain";
import {
  summarizeLpPosition,
  summarizePortfolio,
} from "./portfolio.js";

const managerA = `0x${"a".repeat(64)}`;
const managerB = `0x${"b".repeat(64)}`;
const oracle = `0x${"c".repeat(64)}`;

function position(
  patch: Partial<PositionSummary> & Pick<PositionSummary, "managerId">,
): PositionSummary {
  return {
    managerId: patch.managerId,
    oracleId: patch.oracleId ?? oracle,
    expiryMs: patch.expiryMs ?? Date.UTC(2026, 5, 13, 12),
    strikeRaw: patch.strikeRaw ?? "66000000000000",
    strikeUsd: patch.strikeUsd ?? 66000,
    isUp: patch.isUp ?? true,
    mintedQuantity: patch.mintedQuantity ?? "10000000",
    openQuantity: patch.openQuantity ?? "10000000",
    cost: patch.cost ?? "6000000",
    payout: patch.payout ?? "0",
    activityAtMs: patch.activityAtMs ?? Date.UTC(2026, 5, 13, 12),
    status: patch.status ?? "open",
  };
}

describe("summarizePortfolio", () => {
  it("keeps open bets out of realized PnL and reports at-risk/can-win", () => {
    const now = Date.UTC(2026, 5, 13, 11, 45);
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "0" }],
      positions: [
        position({
          managerId: managerA,
          cost: "4000000",
          mintedQuantity: "10000000",
          openQuantity: "10000000",
          status: "open",
        }),
      ],
      now,
    });

    expect(summary.realizedPnlUsd).toBe(0);
    expect(summary.openAtRiskUsd).toBe(4);
    expect(summary.openCanWinUsd).toBe(10);
    expect(summary.openCount).toBe(1);
    expect(summary.lpPosition.shares).toBe(0);
  });

  it("moves expired unpaid open rows into settling", () => {
    const now = Date.UTC(2026, 5, 13, 12);
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "0" }],
      positions: [
        position({
          managerId: managerA,
          expiryMs: now - 1,
          cost: "4000000",
          mintedQuantity: "10000000",
          openQuantity: "10000000",
          status: "open",
        }),
      ],
      now,
    });

    expect(summary.positions[0]?.status).toBe("settling");
    expect(summary.openAtRiskUsd).toBe(0);
    expect(summary.openCanWinUsd).toBe(0);
    expect(summary.openCount).toBe(0);
  });

  it("reports positive realized PnL for redeemed wins", () => {
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "10000000" }],
      positions: [
        position({
          managerId: managerA,
          cost: "4000000",
          payout: "10000000",
          openQuantity: "0",
          status: "redeemed",
        }),
      ],
    });

    expect(summary.realizedPnlUsd).toBe(6);
    expect(summary.settledCostUsd).toBe(4);
    expect(summary.settledPayoutUsd).toBe(10);
    expect(summary.appBalanceUsd).toBe(10);
    expect(summary.withdrawManagerId).toBe(managerA);
  });

  it("reports negative realized PnL for redeemed losses", () => {
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "0" }],
      positions: [
        position({
          managerId: managerA,
          cost: "2500000",
          payout: "0",
          openQuantity: "0",
          status: "redeemed",
        }),
      ],
    });

    expect(summary.realizedPnlUsd).toBe(-2.5);
    expect(summary.settledCount).toBe(1);
  });

  it("aggregates positions and app balances across multiple managers", () => {
    const now = Date.UTC(2026, 5, 13, 11, 45);
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA, managerB],
      managerBalances: [
        { managerId: managerA, balance: "1500000" },
        { managerId: managerB, balance: "2500000" },
      ],
      positions: [
        position({
          managerId: managerA,
          cost: "2000000",
          payout: "5000000",
          openQuantity: "0",
          status: "redeemed",
        }),
        position({
          managerId: managerB,
          cost: "3000000",
          mintedQuantity: "7000000",
          openQuantity: "7000000",
          status: "open",
        }),
      ],
      now,
    });

    expect(summary.realizedPnlUsd).toBe(3);
    expect(summary.openAtRiskUsd).toBe(3);
    expect(summary.openCanWinUsd).toBe(7);
    expect(summary.appBalanceUsd).toBe(4);
    expect(summary.positions).toHaveLength(2);
  });

  it("reports LP value and appreciation from complete supply history", () => {
    const lpPosition = summarizeLpPosition({
      shares: 10,
      sharePrice: 1.1,
      events: [
        { kind: "supply", tMs: 1, amountUsd: 10, shares: 10 },
      ],
    });

    expect(lpPosition.sharesUsd).toBe(11);
    expect(lpPosition.costBasisUsd).toBe(10);
    expect(lpPosition.appreciationUsd).toBeCloseTo(1);
    expect(lpPosition.appreciationPct).toBeCloseTo(10);
  });

  it("reduces LP cost basis when shares are withdrawn", () => {
    const lpPosition = summarizeLpPosition({
      shares: 5,
      sharePrice: 1.2,
      events: [
        { kind: "supply", tMs: 1, amountUsd: 10, shares: 10 },
        { kind: "withdraw", tMs: 2, amountUsd: 5.5, shares: 5 },
      ],
    });

    expect(lpPosition.sharesUsd).toBe(6);
    expect(lpPosition.costBasisUsd).toBeCloseTo(5);
    expect(lpPosition.appreciationUsd).toBeCloseTo(1);
  });

  it("falls back to current LP value when event history is unavailable", () => {
    const lpPosition = summarizeLpPosition({
      shares: 5,
      sharePrice: 1.2,
    });

    expect(lpPosition.sharesUsd).toBe(6);
    expect(lpPosition.costBasisUsd).toBe(6);
    expect(lpPosition.appreciationUsd).toBeNull();
    expect(lpPosition.appreciationPct).toBeNull();
  });

  it("builds a cumulative betting PnL curve from redeemed positions", () => {
    const t1 = Date.UTC(2026, 5, 13, 12);
    const t2 = Date.UTC(2026, 5, 13, 13);
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "0" }],
      positions: [
        position({
          managerId: managerA,
          cost: "4000000",
          payout: "10000000",
          openQuantity: "0",
          status: "redeemed",
          activityAtMs: t1,
        }),
        position({
          managerId: managerA,
          cost: "3000000",
          payout: "1000000",
          openQuantity: "0",
          status: "redeemed",
          activityAtMs: t2,
        }),
      ],
      now: t2 + 60_000,
    });

    expect(summary.earningsCurveIncludesHouse).toBe(false);
    expect(summary.earningsCurve.find((p) => p.tMs === t1)?.totalPnlUsd).toBe(
      6,
    );
    expect(summary.earningsCurve.at(-1)?.realizedBetPnlUsd).toBe(4);
    expect(summary.earningsCurve.at(-1)?.totalPnlUsd).toBe(4);
  });

  it("starts LP supply history at zero and marks later share-price gains", () => {
    const tSupply = Date.UTC(2026, 5, 13, 12);
    const tNow = Date.UTC(2026, 5, 14, 12);
    const lpEvents = [
      { kind: "supply" as const, tMs: tSupply, amountUsd: 10, shares: 10 },
    ];
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [],
      managerBalances: [],
      positions: [],
      lpPosition: summarizeLpPosition({
        shares: 10,
        sharePrice: 1.1,
        events: lpEvents,
      }),
      lpEvents,
      sharePricePoints: [{ tMs: tNow, sharePrice: 1.1 }],
      now: tNow,
    });

    expect(summary.earningsCurveIncludesHouse).toBe(true);
    expect(summary.earningsCurve.find((p) => p.tMs === tSupply)?.housePnlUsd).toBe(
      0,
    );
    expect(summary.earningsCurve.at(-1)?.housePnlUsd).toBeCloseTo(1);
    expect(summary.earningsCurve.at(-1)?.totalPnlUsd).toBeCloseTo(1);
  });

  it("realizes LP gain on withdraw and keeps remaining FIFO cost basis", () => {
    const tSupply = Date.UTC(2026, 5, 13, 12);
    const tWithdraw = Date.UTC(2026, 5, 13, 13);
    const tNow = Date.UTC(2026, 5, 14, 12);
    const lpEvents = [
      { kind: "supply" as const, tMs: tSupply, amountUsd: 10, shares: 10 },
      { kind: "withdraw" as const, tMs: tWithdraw, amountUsd: 6, shares: 5 },
    ];
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [],
      managerBalances: [],
      positions: [],
      lpPosition: summarizeLpPosition({
        shares: 5,
        sharePrice: 1.2,
        events: lpEvents,
      }),
      lpEvents,
      sharePricePoints: [{ tMs: tNow, sharePrice: 1.2 }],
      now: tNow,
    });

    const latest = summary.earningsCurve.at(-1);
    expect(summary.earningsCurveIncludesHouse).toBe(true);
    expect(latest?.houseValueUsd).toBeCloseTo(6);
    expect(latest?.houseCostBasisUsd).toBeCloseTo(5);
    expect(latest?.housePnlUsd).toBeCloseTo(2);
  });

  it("falls back to betting-only earnings when LP history is unavailable", () => {
    const t1 = Date.UTC(2026, 5, 13, 12);
    const summary = summarizePortfolio({
      address: `0x${"d".repeat(64)}`,
      managerIds: [managerA],
      managerBalances: [{ managerId: managerA, balance: "0" }],
      positions: [
        position({
          managerId: managerA,
          cost: "2000000",
          payout: "5000000",
          openQuantity: "0",
          status: "redeemed",
          activityAtMs: t1,
        }),
      ],
      lpPosition: summarizeLpPosition({ shares: 5, sharePrice: 1.2 }),
      sharePricePoints: [{ tMs: t1, sharePrice: 1.2 }],
      now: t1 + 60_000,
    });

    const latest = summary.earningsCurve.at(-1);
    expect(summary.earningsCurveIncludesHouse).toBe(false);
    expect(latest?.housePnlUsd).toBeNull();
    expect(latest?.totalPnlUsd).toBe(3);
  });
});
