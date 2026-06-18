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

export interface SharePricePoint {
  tMs: number;
  sharePrice: number;
}

export interface EarningsCurvePoint {
  tMs: number;
  totalPnlUsd: number;
  realizedBetPnlUsd: number;
  housePnlUsd: number | null;
  houseValueUsd: number | null;
  houseCostBasisUsd: number | null;
}

export interface EarningsCurveResult {
  points: EarningsCurvePoint[];
  includesHouse: boolean;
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
  earningsCurve: EarningsCurvePoint[];
  earningsCurveIncludesHouse: boolean;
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

function cleanPricePoints(points: SharePricePoint[] | undefined) {
  const byTime = new Map<number, SharePricePoint>();
  for (const point of points ?? []) {
    if (!Number.isFinite(point.tMs) || !Number.isFinite(point.sharePrice)) {
      continue;
    }
    if (point.sharePrice <= 0) continue;
    byTime.set(Math.round(point.tMs), {
      tMs: Math.round(point.tMs),
      sharePrice: point.sharePrice,
    });
  }
  return [...byTime.values()].sort((a, b) => a.tMs - b.tMs);
}

function eventShares(events: LpPortfolioEvent[]) {
  const lots: Array<{ shares: number; costUsd: number }> = [];
  for (const event of events.slice().sort((a, b) => a.tMs - b.tMs)) {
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
  return lots.reduce((sum, lot) => sum + lot.shares, 0);
}

function compactCurve(
  points: EarningsCurvePoint[],
  requiredTimes: Set<number>,
  maxPoints = 180,
) {
  if (points.length <= maxPoints) return points;
  const required = new Set<number>([0, points.length - 1]);
  points.forEach((point, i) => {
    if (requiredTimes.has(point.tMs)) required.add(i);
  });
  if (required.size >= maxPoints) {
    return [...required].sort((a, b) => a - b).map((i) => points[i]!);
  }

  const optional = points
    .map((_, i) => i)
    .filter((i) => !required.has(i));
  const slots = maxPoints - required.size;
  for (let i = 0; i < slots; i++) {
    const index = optional[Math.floor((i / Math.max(1, slots)) * optional.length)];
    if (index !== undefined) required.add(index);
  }
  return [...required].sort((a, b) => a - b).map((i) => points[i]!);
}

export function buildEarningsCurve(opts: {
  positions: PortfolioRow[];
  lpEvents?: LpPortfolioEvent[];
  currentShares?: number;
  sharePricePoints?: SharePricePoint[];
  now?: number;
}): EarningsCurveResult {
  const now = opts.now ?? Date.now();
  const bets = opts.positions
    .filter(
      (row) =>
        row.status === "redeemed" &&
        row.realizedPnlUsd !== null &&
        Number.isFinite(row.realizedPnlUsd) &&
        Number.isFinite(row.activityAtMs),
    )
    .slice()
    .sort((a, b) => a.activityAtMs - b.activityAtMs);
  const lpEvents = opts.lpEvents
    ?.filter(
      (event) =>
        Number.isFinite(event.tMs) &&
        Number.isFinite(event.amountUsd) &&
        Number.isFinite(event.shares) &&
        event.shares > 0 &&
        event.amountUsd >= 0,
    )
    .slice()
    .sort((a, b) => a.tMs - b.tMs);
  const currentShares = Math.max(0, opts.currentShares ?? 0);
  const includesHouse =
    lpEvents !== undefined &&
    Math.abs(eventShares(lpEvents) - currentShares) <=
      Math.max(1e-6, currentShares * 0.01);
  const prices = cleanPricePoints(opts.sharePricePoints);
  const userTimes = [
    ...bets.map((row) => row.activityAtMs),
    ...(includesHouse ? (lpEvents ?? []).map((event) => event.tMs) : []),
  ].filter((t) => Number.isFinite(t) && t <= now);

  if (userTimes.length === 0) {
    return { points: [], includesHouse };
  }

  const firstUserTime = Math.min(...userTimes);
  const baselineTime = Math.max(0, firstUserTime - 1);
  const requiredTimes = new Set<number>([baselineTime, now, ...userTimes]);
  const times = new Set<number>([baselineTime, now, ...userTimes]);
  for (const price of prices) {
    if (price.tMs >= baselineTime && price.tMs <= now) times.add(price.tMs);
  }

  const sortedTimes = [...times].sort((a, b) => a - b);
  const lots: Array<{ shares: number; costUsd: number }> = [];
  let betIndex = 0;
  let lpIndex = 0;
  let priceIndex = 0;
  let realizedBetPnlUsd = 0;
  let realizedHousePnlUsd = 0;
  let latestSharePrice: number | null = null;
  let fallbackSharePrice: number | null = null;
  const points: EarningsCurvePoint[] = [];

  for (const tMs of sortedTimes) {
    while (priceIndex < prices.length && prices[priceIndex]!.tMs <= tMs) {
      latestSharePrice = prices[priceIndex]!.sharePrice;
      priceIndex++;
    }
    while (betIndex < bets.length && bets[betIndex]!.activityAtMs <= tMs) {
      realizedBetPnlUsd += bets[betIndex]!.realizedPnlUsd ?? 0;
      betIndex++;
    }

    let eventSharePrice: number | null = null;
    if (includesHouse && lpEvents) {
      while (lpIndex < lpEvents.length && lpEvents[lpIndex]!.tMs <= tMs) {
        const event = lpEvents[lpIndex]!;
        const impliedPrice =
          event.shares > 0 ? event.amountUsd / event.shares : null;
        if (impliedPrice !== null && Number.isFinite(impliedPrice)) {
          eventSharePrice = impliedPrice;
          fallbackSharePrice = impliedPrice;
        }
        if (event.kind === "supply") {
          lots.push({ shares: event.shares, costUsd: event.amountUsd });
        } else {
          let remaining = event.shares;
          let removedCost = 0;
          while (remaining > 0 && lots.length > 0) {
            const lot = lots[0]!;
            const burned = Math.min(lot.shares, remaining);
            const ratio = burned / lot.shares;
            const cost = lot.costUsd * ratio;
            lot.shares -= burned;
            lot.costUsd -= cost;
            removedCost += cost;
            remaining -= burned;
            if (lot.shares <= 1e-9) lots.shift();
          }
          realizedHousePnlUsd += event.amountUsd - removedCost;
        }
        lpIndex++;
      }
    }

    const sharePrice = eventSharePrice ?? latestSharePrice ?? fallbackSharePrice;
    const openShares = lots.reduce((sum, lot) => sum + lot.shares, 0);
    const houseCostBasisUsd = includesHouse
      ? lots.reduce((sum, lot) => sum + lot.costUsd, 0)
      : null;
    const houseValueUsd =
      includesHouse && sharePrice !== null ? openShares * sharePrice : null;
    const housePnlUsd = includesHouse
      ? sharePrice === null && openShares > 0
        ? null
        : realizedHousePnlUsd +
          ((houseValueUsd ?? 0) - (houseCostBasisUsd ?? 0))
      : null;

    points.push({
      tMs,
      totalPnlUsd: realizedBetPnlUsd + (housePnlUsd ?? 0),
      realizedBetPnlUsd,
      housePnlUsd,
      houseValueUsd,
      houseCostBasisUsd,
    });
  }

  return {
    points: compactCurve(points, requiredTimes),
    includesHouse,
  };
}

export function summarizePortfolio(opts: {
  address: string;
  managerIds: string[];
  managerBalances: ManagerBalanceRow[];
  positions: PositionSummary[];
  lpPosition?: LpPositionSummary;
  lpEvents?: LpPortfolioEvent[];
  sharePricePoints?: SharePricePoint[];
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
  const lpPosition =
    opts.lpPosition ??
    summarizeLpPosition({ shares: 0, sharePrice: null, events: [] });
  const earnings = buildEarningsCurve({
    positions,
    lpEvents: opts.lpEvents,
    currentShares: lpPosition.shares,
    sharePricePoints: opts.sharePricePoints,
    now,
  });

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
    lpPosition,
    earningsCurve: earnings.points,
    earningsCurveIncludesHouse: earnings.includesHouse,
    positions,
  };
}
