import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseLpSupplyActivity,
  parseLpWithdrawalActivity,
  parseMintedActivity,
  protocolActivitySummary,
  summarizeProtocolActivity,
} from "./serverReads.js";

const trader = `0x${"a".repeat(64)}`;
const supplier = `0x${"b".repeat(64)}`;
const manager = `0x${"c".repeat(64)}`;
const oracle = `0x${"d".repeat(64)}`;
const predictId = `0x${"e".repeat(64)}`;
const now = Date.UTC(2026, 5, 13, 12, 0, 0);

const mintRow = {
  digest: "mintDigest",
  checkpoint_timestamp_ms: now - 60_000,
  predict_id: predictId,
  manager_id: manager,
  trader,
  oracle_id: oracle,
  expiry: now + 600_000,
  strike: 66160000000000,
  is_up: false,
  quantity: 2025276,
  cost: 1376819,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("protocol activity parsing", () => {
  it("normalizes minted position rows", () => {
    const event = parseMintedActivity(mintRow);

    expect(event).toMatchObject({
      kind: "bet",
      wallet: trader,
      managerId: manager,
      oracleId: oracle,
      side: "DOWN",
      strikeUsd: 66160,
      costUsd: 1.376819,
      payoutUsd: 2.025276,
    });
  });

  it("normalizes LP supply and withdrawal rows", () => {
    const supply = parseLpSupplyActivity({
      digest: "supplyDigest",
      checkpoint_timestamp_ms: now,
      supplier,
      amount: 10_000_000,
      shares_minted: 9_977_527,
    });
    const withdrawal = parseLpWithdrawalActivity({
      digest: "withdrawDigest",
      checkpoint_timestamp_ms: now,
      withdrawer: supplier,
      amount: 999_999,
      shares_burned: 997_747,
    });

    expect(supply.amountUsd).toBe(10);
    expect(supply.shares).toBe(9.977527);
    expect(withdrawal.amountUsd).toBe(0.999999);
    expect(withdrawal.shares).toBe(0.997747);
  });
});

describe("protocol activity summary", () => {
  it("aggregates 24h wallet, bet, live payout, and LP flow stats", () => {
    const liveBet = parseMintedActivity(mintRow);
    const oldBet = parseMintedActivity({
      ...mintRow,
      digest: "oldDigest",
      checkpoint_timestamp_ms: now - 25 * 60 * 60 * 1000,
      expiry: now - 1,
      cost: 2_000_000,
      quantity: 5_000_000,
    });
    const supply = parseLpSupplyActivity({
      digest: "supplyDigest",
      checkpoint_timestamp_ms: now - 1_000,
      supplier,
      amount: 10_000_000,
      shares_minted: 9_977_527,
    });
    const withdrawal = parseLpWithdrawalActivity({
      digest: "withdrawDigest",
      checkpoint_timestamp_ms: now - 500,
      withdrawer: supplier,
      amount: 3_000_000,
      shares_burned: 2_990_000,
    });

    const stats = summarizeProtocolActivity(
      [liveBet, oldBet, supply, withdrawal],
      now,
    );

    expect(stats.bettorWallets24h).toBe(1);
    expect(stats.betCount24h).toBe(1);
    expect(stats.betCost24hUsd).toBe(1.376819);
    expect(stats.livePayoutUsd).toBe(2.025276);
    expect(stats.lpSuppliers24h).toBe(1);
    expect(stats.lpNetInflow24hUsd).toBe(7);
  });

  it("returns degraded sources without inventing fallback events", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const text = String(url);
      if (text.endsWith("/positions/minted")) {
        return new Response(JSON.stringify([mintRow]), { status: 200 });
      }
      if (text.endsWith("/positions/redeemed")) {
        return new Response("bad gateway", { status: 502 });
      }
      return new Response("[]", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const summary = await protocolActivitySummary({
      server: "https://example.test",
      predictId,
      now,
    });

    expect(summary.events).toHaveLength(1);
    expect(summary.stats.betCount24h).toBe(1);
    expect(summary.degraded).toEqual([
      { source: "positions-redeemed", error: "HTTP 502" },
    ]);
  });
});
