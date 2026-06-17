import { describe, expect, it } from "vitest";
import { rollingApySeries, vaultEconomicFields } from "./vaultMetrics.js";

const day = 24 * 60 * 60 * 1000;

describe("vault metrics", () => {
  it("annualizes rolling 7d share-price returns", () => {
    const start = Date.UTC(2026, 5, 1);
    const series = rollingApySeries([
      { tMs: start, sharePrice: 1 },
      { tMs: start + 7 * day, sharePrice: 1.01 },
    ]);

    expect(series.at(-1)?.apy).toBeCloseTo((1.01 ** (365 / 7) - 1) * 100);
  });

  it("uses the rolling window baseline when more history exists", () => {
    const start = Date.UTC(2026, 5, 1);
    const series = rollingApySeries([
      { tMs: start, sharePrice: 0.9 },
      { tMs: start + 7 * day, sharePrice: 1 },
      { tMs: start + 14 * day, sharePrice: 1.02 },
    ]);

    expect(series.at(-1)?.apy).toBeCloseTo((1.02 ** (365 / 7) - 1) * 100);
  });

  it("computes house PnL from vault value minus net deposits", () => {
    const fields = vaultEconomicFields({
      vault_value: "101000000",
      net_deposits: "100000000",
      total_supplied: "120000000",
      total_withdrawn: "20000000",
    });

    expect(fields.vaultValueUsd).toBe(101);
    expect(fields.netDepositsUsd).toBe(100);
    expect(fields.totalSuppliedUsd).toBe(120);
    expect(fields.totalWithdrawnUsd).toBe(20);
    expect(fields.totalHousePnlUsd).toBe(1);
  });

  it("leaves house PnL unavailable when net deposits are missing", () => {
    const fields = vaultEconomicFields({ vault_value: "101000000" });

    expect(fields.vaultValueUsd).toBe(101);
    expect(fields.netDepositsUsd).toBeNull();
    expect(fields.totalHousePnlUsd).toBeNull();
  });
});
