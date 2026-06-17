import type { PositionSummary } from "@updown/chain";

const base = (value: string | undefined | null) => {
  try {
    return BigInt(value ?? "0");
  } catch {
    return 0n;
  }
};

const usd = (value: bigint | string | undefined | null) =>
  Number(typeof value === "bigint" ? value : base(value)) / 1e6;

export interface ManagerBalanceRow {
  managerId: string;
  balance: string;
}

export interface PortfolioRow {
  managerId: string;
  oracleId: string;
  expiryMs: number;
  strikeUsd: number;
  side: "UP" | "DOWN";
  quantityUsd: number;
  openQuantityUsd: number;
  costUsd: number;
  payoutUsd: number;
  realizedPnlUsd: number | null;
  status: "open" | "settling" | "redeemed";
  activityAtMs: number;
}

export interface LpPortfolioEvent {
  kind: "supply" | "withdraw";
  tMs: number;
  amountUsd: number;
  shares: number;
}

export interface LpPositionSummary {
  shares: number;
  sharesUsd: number | null;
  sharePrice: number | null;
  costBasisUsd: number | null;
  appreciationUsd: number | null;
  appreciationPct: number | null;
}

export interface PortfolioSummary {
  generatedAt: string;
  address: string;
  managerIds: string[];
  managerBalances: ManagerBalanceRow[];
  withdrawManagerId: string | null;
  appBalance: string;
  appBalanceUsd: number;
  realizedPnlUsd: number;
  settledCostUsd: number;
  settledPayoutUsd: number;
  settledCount: number;
  openAtRiskUsd: number;
  openCanWinUsd: number;
  openCount: number;
  lpPosition: LpPositionSummary;
  positions: PortfolioRow[];
}

function rowStatus(row: PositionSummary, now: number): PortfolioRow["status"] {
  if (row.status === "redeemed") return "redeemed";
  if (row.status === "open" && base(row.openQuantity) > 0n && row.expiryMs > now)
    return "open";
  return "settling";
}

function fallbackLpPosition(
  shares: number,
  sharePrice: number | null,
): LpPositionSummary {
  const sharesUsd = sharePrice === null ? null : shares * sharePrice;
  return {
    shares,
    sharesUsd,
    sharePrice,
    costBasisUsd: sharesUsd,
    appreciationUsd: null,
    appreciationPct: null,
  };
}

export function summarizeLpPosition(opts: {
  shares: number;
  sharePrice: number | null;
  events?: LpPortfolioEvent[];
}): LpPositionSummary {
  const shares = Number.isFinite(opts.shares) ? Math.max(0, opts.shares) : 0;
  const sharePrice =
    opts.sharePrice !== null && Number.isFinite(opts.sharePrice)
      ? opts.sharePrice
      : null;
  const sharesUsd = sharePrice === null ? null : shares * sharePrice;
  if (shares <= 0) {
    return {
      shares: 0,
      sharesUsd: sharePrice === null ? null : 0,
      sharePrice,
      costBasisUsd: sharePrice === null ? null : 0,
      appreciationUsd: sharePrice === null ? null : 0,
      appreciationPct: null,
    };
  }
  if (sharePrice === null || !opts.events || opts.events.length === 0) {
    return fallbackLpPosition(shares, sharePrice);
  }

  const lots: Array<{ shares: number; costUsd: number }> = [];
  for (const event of opts.events
    .slice()
    .sort((a, b) => a.tMs - b.tMs)) {
    if (event.shares <= 0 || event.amountUsd < 0) continue;
    if (event.kind === "supply") {
      lots.push({ shares: event.shares, costUsd: event.amountUsd });
      continue;
    }
    let remaining = event.shares;
    while (remaining > 0 && lots.length > 0) {
      const lot = lots[0]!;
      const burned = Math.min(lot.shares, remaining);
      const ratio = burned / lot.shares;
      lot.shares -= burned;
      lot.costUsd -= lot.costUsd * ratio;
      remaining -= burned;
      if (lot.shares <= 1e-9) lots.shift();
    }
  }

  const eventShares = lots.reduce((sum, lot) => sum + lot.shares, 0);
  const tolerance = Math.max(1e-6, shares * 0.01);
  if (Math.abs(eventShares - shares) > tolerance) {
    return fallbackLpPosition(shares, sharePrice);
  }

  const costBasisUsd = lots.reduce((sum, lot) => sum + lot.costUsd, 0);
  const appreciationUsd = sharesUsd === null ? null : sharesUsd - costBasisUsd;
  return {
    shares,
    sharesUsd,
    sharePrice,
    costBasisUsd,
    appreciationUsd,
    appreciationPct:
      appreciationUsd !== null && costBasisUsd > 0
        ? (appreciationUsd / costBasisUsd) * 100
        : null,
  };
}

export function summarizePortfolio(opts: {
  address: string;
  managerIds: string[];
  managerBalances: ManagerBalanceRow[];
  positions: PositionSummary[];
  lpPosition?: LpPositionSummary;
  now?: number;
}): PortfolioSummary {
  const now = opts.now ?? Date.now();
  const generatedAt = new Date(now).toISOString();
  const appBalanceBig = opts.managerBalances.reduce(
    (sum, row) => sum + base(row.balance),
    0n,
  );
  const withdrawManagerId =
    opts.managerBalances.find((row) => base(row.balance) > 0n)?.managerId ??
    opts.managerIds[0] ??
    null;

  const positions = opts.positions
    .map((row) => {
      const status = rowStatus(row, now);
      const cost = base(row.cost);
      const payout = base(row.payout);
      return {
        managerId: row.managerId,
        oracleId: row.oracleId,
        expiryMs: row.expiryMs,
        strikeUsd: row.strikeUsd,
        side: row.isUp ? "UP" : "DOWN",
        quantityUsd: usd(row.mintedQuantity),
        openQuantityUsd: usd(row.openQuantity),
        costUsd: usd(cost),
        payoutUsd: usd(payout),
        realizedPnlUsd: status === "redeemed" ? usd(payout - cost) : null,
        status,
        activityAtMs: row.activityAtMs,
      } satisfies PortfolioRow;
    })
    .sort((a, b) => b.activityAtMs - a.activityAtMs);

  const settled = positions.filter((row) => row.status === "redeemed");
  const open = positions.filter((row) => row.status === "open");
  const sum = (rows: PortfolioRow[], key: keyof PortfolioRow) =>
    rows.reduce((acc, row) => {
      const value = row[key];
      return acc + (typeof value === "number" ? value : 0);
    }, 0);

  return {
    generatedAt,
    address: opts.address,
    managerIds: opts.managerIds,
    managerBalances: opts.managerBalances,
    withdrawManagerId,
    appBalance: appBalanceBig.toString(),
    appBalanceUsd: usd(appBalanceBig),
    realizedPnlUsd: sum(settled, "realizedPnlUsd"),
    settledCostUsd: sum(settled, "costUsd"),
    settledPayoutUsd: sum(settled, "payoutUsd"),
    settledCount: settled.length,
    openAtRiskUsd: sum(open, "costUsd"),
    openCanWinUsd: sum(open, "openQuantityUsd"),
    openCount: open.length,
    lpPosition:
      opts.lpPosition ??
      summarizeLpPosition({ shares: 0, sharePrice: null, events: [] }),
    positions,
  };
}
