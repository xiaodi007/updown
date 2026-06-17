"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  useCurrentAccount,
  useSignTransaction,
  useSuiClient,
} from "@mysten/dapp-kit";
import { ActivityPanel } from "../activity-panel";
import { AppNav } from "../app-nav";
import {
  loadBets,
  placeBet,
  saveBet,
  type BetRecord,
  type MarketSide,
} from "@/lib/bet";
import type { ChainReader } from "@/lib/sponsor";
import { SUI_NETWORK, suiscanObjectUrl, suivisionTxUrl } from "@/lib/chain";
import { useTxConfirmation } from "../tx-confirmation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface SideQuote {
  askPrice: number;
  fair: number;
  deviationBps: number;
  expensive: boolean;
  strikeUsd: number;
  cost10: string;
  win10: string;
}
interface Market {
  oracleId: string;
  underlying: string;
  expiryMs: number;
  secondsLeft: number;
  forwardUsd: number | null;
  ivAtm: number | null;
  quoteAgeMs: number | null;
  stale: boolean;
  up: SideQuote | null;
  down: SideQuote | null;
}
interface MarketsLiveResponse {
  generatedAt: string;
  marketCount: number;
  defaultOracleId: string | null;
  markets: Market[];
}
type BetFilter = "all" | "current";

const fmt$ = (n: number | null, dp = 0) =>
  n === null
    ? "—"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      });
const fmtUnits = (base: string, dp = 2) => (Number(base) / 1e6).toFixed(dp);
const marketLabel = (m: Pick<Market, "underlying">) => `${m.underlying} · 15m`;
const pct = (n: number | null, dp = 0) =>
  n === null ? "—" : `${n.toFixed(dp)}%`;

function secondsLabel(total: number) {
  const seconds = Math.max(0, Math.floor(total));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest}s`;
  return `${minutes}m ${String(rest).padStart(2, "0")}s`;
}

function signedUsd(n: number | null, dp = 0) {
  if (n === null) return "—";
  return `${n >= 0 ? "+" : "-"}$${fmt$(Math.abs(n), dp)}`;
}

function sidePrice(q: SideQuote | null) {
  return q ? q.askPrice * 100 : null;
}

function marketStats(market: Market | null) {
  if (!market) {
    return {
      upPrice: null,
      downPrice: null,
      upShare: 50,
      strike: null,
      spotDiff: null,
      spotDiffPct: null,
      timeLeft: "—",
      freshness: "waiting",
      warnings: [] as string[],
    };
  }

  const upPrice = sidePrice(market.up);
  const downPrice = sidePrice(market.down);
  const total = (upPrice ?? 0) + (downPrice ?? 0);
  const upShare = total > 0 ? ((upPrice ?? 0) / total) * 100 : 50;
  const strike = market.up?.strikeUsd ?? market.down?.strikeUsd ?? null;
  const spotDiff =
    market.forwardUsd !== null && strike !== null
      ? market.forwardUsd - strike
      : null;
  const spotDiffPct =
    spotDiff !== null && strike !== null && strike > 0
      ? (spotDiff / strike) * 100
      : null;
  const expensiveSides = [
    market.up?.expensive ? "Up" : null,
    market.down?.expensive ? "Down" : null,
  ].filter(Boolean);

  return {
    upPrice,
    downPrice,
    upShare,
    strike,
    spotDiff,
    spotDiffPct,
    timeLeft: secondsLabel(market.secondsLeft),
    freshness:
      market.quoteAgeMs === null
        ? "waiting"
        : `${Math.round(market.quoteAgeMs / 1000)}s ago`,
    warnings:
      expensiveSides.length > 0
        ? [`${expensiveSides.join(" and ")} looks expensive vs our fair price.`]
        : [],
  };
}

function betStatus(b: BetRecord, now = Date.now()) {
  const left = Math.max(0, Math.floor((b.expiryMs - now) / 1000));
  if (left > 0 && b.status !== "redeemed") {
    return { label: "live", detail: secondsLabel(left), active: true };
  }
  if (b.status === "redeemed") {
    return { label: "redeemed", detail: "paid to app balance", active: false };
  }
  return { label: "settling", detail: b.status ?? "settling", active: false };
}

function betStats(bets: BetRecord[]) {
  const statuses = bets.map((b) => ({ bet: b, status: betStatus(b) }));
  const live = statuses.filter((row) => row.status.label === "live");
  const unsettled = statuses.filter((row) => row.status.label !== "redeemed");
  const sum = (rows: typeof statuses, key: "cost" | "quantity") =>
    rows.reduce((acc, row) => acc + Number(row.bet[key]) / 1e6, 0);

  return {
    open: live.length,
    atRisk: sum(unsettled, "cost"),
    canWin: sum(unsettled, "quantity"),
    done: statuses.length - live.length,
  };
}

function filterBets(bets: BetRecord[], market: Market | null, mode: BetFilter) {
  if (mode === "all" || !market) return bets;
  return bets.filter((b) => b.oracleId === market.oracleId);
}

function Countdown({
  secondsLeft,
  total = 900,
}: {
  secondsLeft: number;
  total?: number;
}) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, secondsLeft / total));
  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");
  return (
    <div className="relative h-16 w-16">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth="4"
        />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: "stroke-dashoffset 1s linear" }}
        />
      </svg>
      <div className="num absolute inset-0 flex items-center justify-center text-sm">
        {mm}:{ss}
      </div>
    </div>
  );
}

function BetButton({
  side,
  q,
  disabled,
  onSelect,
}: {
  side: "up" | "down";
  q: SideQuote | null;
  disabled: boolean;
  onSelect: () => void;
}) {
  const isUp = side === "up";
  if (!q) return <div className="skeleton h-44 flex-1" aria-hidden />;
  const prob = Math.round(q.askPrice * 100);
  const sideColor = isUp ? "var(--win)" : "var(--loss)";
  const sideTint = isUp
    ? "rgba(46, 125, 79, 0.12)"
    : "rgba(163, 50, 43, 0.12)";
  return (
    <button
      disabled={disabled}
      onClick={onSelect}
      title={`Ask ${(q.askPrice * 100).toFixed(2)}%, fair ${(q.fair * 100).toFixed(2)}%, deviation ${q.deviationBps}bps`}
      className="group flex flex-1 cursor-pointer flex-col items-stretch justify-start overflow-hidden rounded-[var(--radius-card)] border p-5 text-left shadow-[0_12px_30px_rgba(31,30,29,0.08)] transition duration-200 hover:-translate-y-1 hover:shadow-[0_18px_42px_rgba(31,30,29,0.14)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none disabled:hover:translate-y-0"
      style={{
        background: `linear-gradient(135deg, ${sideTint}, var(--surface) 58%)`,
        borderColor: sideColor,
      }}
    >
      <div className="flex items-baseline justify-between">
        <span
          className="text-xl font-semibold"
          style={{ color: sideColor }}
        >
          {isUp ? "Up ↑" : "Down ↓"}
        </span>
        <span
          className="num rounded-full border px-3 py-1 text-2xl"
          style={{ borderColor: sideColor, color: sideColor }}
        >
          {prob}%
        </span>
      </div>
      <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>
        market thinks {isUp ? "up" : "down"}
      </p>
      <div
        className="mt-5 rounded-[var(--radius-btn)] border p-3 transition group-hover:scale-[1.01]"
        style={{ borderColor: "var(--border)", background: "var(--surface)" }}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs" style={{ color: "var(--ink-2)" }}>
            Pay
          </span>
          <span className="num text-lg">{fmtUnits(q.cost10)}</span>
          <span className="text-xs" style={{ color: "var(--ink-2)" }}>
            -&gt;
          </span>
          <span className="num text-lg">10.00</span>
        </div>
        <div
          className="mt-3 flex items-center justify-between border-t pt-3"
          style={{ borderColor: "var(--border)" }}
        >
          <span className="text-xs" style={{ color: "var(--ink-2)" }}>
            Net
          </span>
          <span className="num text-base" style={{ color: "var(--win)" }}>
            +{fmtUnits(q.win10)}
          </span>
          <span className="text-xs" style={{ color: "var(--ink-2)" }}>
            Risk
          </span>
          <span className="num text-base" style={{ color: sideColor }}>
            {fmtUnits(q.cost10)}
          </span>
        </div>
      </div>
      {q.expensive && (
        <p className="mt-2 text-xs" style={{ color: "var(--accent)" }}>
          Price +{(q.deviationBps / 100).toFixed(1)}% vs fair
        </p>
      )}
    </button>
  );
}

function MyBetsPanel({
  accountConnected,
  bets,
  market,
  filter,
  onFilter,
}: {
  accountConnected: boolean;
  bets: BetRecord[];
  market: Market | null;
  filter: BetFilter;
  onFilter: (filter: BetFilter) => void;
}) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const visibleBets = filterBets(bets, market, filter);
  const stats = betStats(bets);
  const showFilters = accountConnected && bets.length > 0 && market !== null;
  const emptyCopy = !accountConnected
    ? "Sign in to track your bets here."
    : filter === "current" && bets.length > 0
      ? `No bets in ${market ? marketLabel(market) : "this market"} yet.`
      : "No open bets yet.";

  return (
    <section
      className="flex flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">My bets</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            {accountConnected
              ? "Track open and recent positions."
              : "Your positions will appear here after sign-in."}
          </p>
        </div>
        {showFilters && (
          <div className="flex gap-2">
            {(["all", "current"] as const).map((mode) => {
              const active = filter === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onFilter(mode)}
                  className="rounded-[var(--radius-btn)] border px-2.5 py-1 text-xs transition"
                  style={{
                    background: active ? "var(--ink)" : "transparent",
                    borderColor: active ? "var(--ink)" : "var(--border)",
                    color: active ? "var(--bg)" : "var(--ink-2)",
                  }}
                >
                  {mode === "all"
                    ? "All bets"
                    : market
                      ? marketLabel(market)
                      : "Current"}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {accountConnected && bets.length > 0 && (
        <div
          className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3 text-xs"
          style={{ borderColor: "var(--border)" }}
        >
          <div>
            <p style={{ color: "var(--ink-2)" }}>Open bets</p>
            <p className="num mt-1 text-sm">{stats.open}</p>
          </div>
          <div>
            <p style={{ color: "var(--ink-2)" }}>At risk</p>
            <p className="num mt-1 text-sm">{stats.atRisk.toFixed(2)} dUSDC</p>
          </div>
          <div>
            <p style={{ color: "var(--ink-2)" }}>Can win</p>
            <p className="num mt-1 text-sm">{stats.canWin.toFixed(2)} dUSDC</p>
          </div>
          <div>
            <p style={{ color: "var(--ink-2)" }}>Settling/Redeemed</p>
            <p className="num mt-1 text-sm">{stats.done}</p>
          </div>
        </div>
      )}

      {visibleBets.length === 0 ? (
        <div
          className="rounded-[var(--radius-btn)] border px-4 py-5 text-center text-sm"
          style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
        >
          {emptyCopy}
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto pr-1">
          {visibleBets.map((b, i) => {
            const status = betStatus(b);
            const href = b.digest.startsWith("position:")
              ? suiscanObjectUrl(b.managerId ?? b.address)
              : suivisionTxUrl(b.digest);
            const statusColor =
              status.label === "redeemed"
                ? "var(--win)"
                : status.label === "settling"
                  ? "var(--accent)"
                  : "var(--ink-2)";
            return (
              <a
                key={b.digest}
                href={href}
                target="_blank"
                rel="noreferrer"
                className="block py-3 text-sm"
                style={{
                  borderTop: i === 0 ? "none" : "1px solid var(--border)",
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    style={{ color: b.isUp ? "var(--win)" : "var(--loss)" }}
                  >
                    {b.isUp ? "Up" : "Down"} ${b.strikeUsd.toLocaleString()}
                    {(b.fills ?? 1) > 1 && (
                      <span
                        className="ml-1 text-xs"
                        style={{ color: "var(--ink-2)" }}
                      >
                        x{b.fills}
                      </span>
                    )}
                  </span>
                  <span
                    className="rounded-full border px-2 py-0.5 text-[11px]"
                    style={{ borderColor: "var(--border)", color: statusColor }}
                  >
                    {status.label}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-3 text-xs">
                  <span className="num" style={{ color: "var(--ink-2)" }}>
                    {status.detail}
                  </span>
                  <span className="num" style={{ color: "var(--ink-2)" }}>
                    paid {fmtUnits(b.cost)} → can win {fmtUnits(b.quantity)}
                  </span>
                </div>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}

function MarketPicker({
  markets,
  selectedOracleId,
  onSelect,
}: {
  markets: Market[];
  selectedOracleId: string | null;
  onSelect: (oracleId: string) => void;
}) {
  if (markets.length === 0)
    return <div className="skeleton h-12 w-44" aria-hidden />;

  return (
    <div
      role="listbox"
      aria-label="Live markets"
      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
    >
      {markets.map((market) => {
        const active = market.oracleId === selectedOracleId;
        const minutesLeft = Math.max(0, Math.floor(market.secondsLeft / 60));
        return (
          <button
            key={market.oracleId}
            type="button"
            role="option"
            aria-selected={active}
            onClick={() => onSelect(market.oracleId)}
            className="min-w-[118px] shrink-0 rounded-[var(--radius-btn)] border px-3 py-2 text-left transition hover:-translate-y-0.5 active:scale-[0.99]"
            style={{
              background: active ? "var(--ink)" : "transparent",
              borderColor: active ? "var(--ink)" : "var(--border)",
              color: active ? "var(--bg)" : "var(--ink)",
            }}
          >
            <span className="num block whitespace-nowrap text-xs">
              {marketLabel(market)}
            </span>
            <span
              className="mt-1 flex items-center gap-1 text-[11px]"
              style={{ color: active ? "var(--bg)" : "var(--ink-2)" }}
            >
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{
                  background: market.stale ? "var(--loss)" : "var(--win)",
                }}
              />
              {market.stale ? "paused" : `${minutesLeft}m left`}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function MarketMetric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11px]" style={{ color: "var(--ink-2)" }}>
        {label}
      </p>
      <p className="num mt-1 truncate text-sm">{value}</p>
      {detail && (
        <p
          className="mt-1 truncate text-[11px]"
          style={{ color: "var(--ink-2)" }}
        >
          {detail}
        </p>
      )}
    </div>
  );
}

function CurrentMarketPanel({ market }: { market: Market | null }) {
  const stats = marketStats(market);
  const upWidth = Math.max(5, Math.min(95, stats.upShare));
  const spotDetail =
    stats.spotDiffPct === null
      ? undefined
      : `${pct(stats.spotDiffPct, 2)} from strike`;

  return (
    <section
      className="flex flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium">Current market</h2>
        {market?.stale && (
          <span className="text-xs" style={{ color: "var(--loss)" }}>
            paused
          </span>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-xs">
          <span style={{ color: "var(--win)" }}>
            Up {pct(stats.upPrice, 0)}
          </span>
          <span style={{ color: "var(--loss)" }}>
            Down {pct(stats.downPrice, 0)}
          </span>
        </div>
        <div
          className="flex h-2 overflow-hidden rounded-full"
          style={{ background: "var(--border)" }}
        >
          <div style={{ width: `${upWidth}%`, background: "var(--win)" }} />
          <div className="flex-1" style={{ background: "var(--loss)" }} />
        </div>
      </div>

      <div
        className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3"
        style={{ borderColor: "var(--border)" }}
      >
        <MarketMetric label="Up price" value={pct(stats.upPrice, 1)} />
        <MarketMetric label="Down price" value={pct(stats.downPrice, 1)} />
        <MarketMetric label="Strike" value={`$${fmt$(stats.strike, 0)}`} />
        <MarketMetric
          label="Spot vs strike"
          value={signedUsd(stats.spotDiff, 0)}
          detail={spotDetail}
        />
        <MarketMetric label="Time left" value={stats.timeLeft} />
        <MarketMetric
          label="Quote freshness"
          value={market?.stale ? "paused" : stats.freshness}
        />
      </div>

      {stats.warnings.length > 0 && (
        <p className="text-xs" style={{ color: "var(--accent)" }}>
          {stats.warnings.join(" ")}
        </p>
      )}
    </section>
  );
}

function positionKey(b: BetRecord) {
  return [b.oracleId, b.expiryMs, b.strikeUsd, b.isUp ? "up" : "down"].join(
    ":",
  );
}

function mergeDisplayBets(local: BetRecord[], chain: BetRecord[]) {
  const byPosition = new Map(local.map((b) => [positionKey(b), b]));
  for (const row of chain) {
    const prev = byPosition.get(positionKey(row));
    if (!prev || row.placedAt >= prev.placedAt)
      byPosition.set(positionKey(row), row);
  }
  return [...byPosition.values()].sort((a, b) => b.placedAt - a.placedAt);
}

async function loadChainBets(address: string): Promise<BetRecord[]> {
  const res = await fetch(`${API}/user/${address}/positions?fresh=1`);
  const json = (await res.json()) as BetRecord[] | { error?: string };
  if (!res.ok || !Array.isArray(json)) {
    const message = Array.isArray(json)
      ? `api ${res.status}`
      : (json.error ?? `api ${res.status}`);
    throw new Error(message);
  }
  return json;
}

function PortfolioTeaser({ connected }: { connected: boolean }) {
  return (
    <Link
      href="/portfolio"
      className="block rounded-[var(--radius-card)] border p-5 transition hover:-translate-y-0.5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium">Portfolio</h2>
          <p
            className="mt-1 text-xs leading-5"
            style={{ color: "var(--ink-2)" }}
          >
            {connected
              ? "See realized PnL, open risk, and withdrawable app balance."
              : "Sign in, then track realized PnL and open positions here."}
          </p>
        </div>
        <span className="text-sm" style={{ color: "var(--accent)" }}>
          →
        </span>
      </div>
    </Link>
  );
}

const CHIPS = [5, 10, 25] as const;

function BetPanel({
  side,
  market,
  onDone,
  onCancel,
}: {
  side: "up" | "down";
  market: Market;
  onDone: (rec: BetRecord) => void;
  onCancel: () => void;
}) {
  const account = useCurrentAccount();
  const client = useSuiClient();
  const { mutateAsync: signTransaction } = useSignTransaction();
  const confirmTx = useTxConfirmation();
  const [payout, setPayout] = useState<number>(10);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = side === "up" ? market.up : market.down;
  if (!account || !q) return null;
  const cost = q.askPrice * payout;
  const marketPaused = market.stale || market.secondsLeft < 60;

  const confirm = async () => {
    if (stage !== null) return;
    setStage("Checking account…");
    setError(null);
    try {
      const res = await fetch(`${API}/user/${account.address}/context`);
      const ctx = (await res.json()) as {
        managerBalance: string;
        error?: string;
      };
      if (!res.ok) throw new Error(ctx.error ?? `api ${res.status}`);
      const rec = await placeBet({
        client: client as unknown as ChainReader,
        sender: account.address,
        side: {
          oracleId: market.oracleId,
          expiryMs: market.expiryMs,
          strikeUsd: q.strikeUsd,
          isUp: side === "up",
          askPrice: q.askPrice,
        },
        quantity: BigInt(payout * 1_000_000),
        managerBalance: BigInt(ctx.managerBalance ?? "0"),
        sign: async ({ transaction }) => {
          const r = await signTransaction({
            transaction,
            chain: `sui:${SUI_NETWORK}`,
          });
          return { bytes: r.bytes, signature: r.signature };
        },
        onStage: setStage,
        confirm: confirmTx,
      });
      saveBet(rec);
      setStage(null);
      onDone(rec);
    } catch (e) {
      setStage(null);
      setError((e as Error).message);
    }
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-baseline justify-between">
        <span
          className="font-medium"
          style={{ color: side === "up" ? "var(--win)" : "var(--loss)" }}
        >
          Bet {side === "up" ? "Up" : "Down"} · ${q.strikeUsd.toLocaleString()}
        </span>
        <button
          className="text-xs disabled:opacity-50"
          style={{ color: "var(--ink-2)" }}
          onClick={onCancel}
          disabled={stage !== null}
        >
          cancel
        </button>
      </div>
      <div className="flex gap-2">
        {CHIPS.map((c) => (
          <button
            key={c}
            onClick={() => setPayout(c)}
            disabled={stage !== null}
            className="num flex-1 rounded-[var(--radius-btn)] border px-3 py-2 text-sm"
            style={{
              borderColor: payout === c ? "var(--accent)" : "var(--border)",
              color: payout === c ? "var(--accent)" : "var(--ink-2)",
            }}
          >
            win {c}
          </button>
        ))}
      </div>
      <p className="num text-sm">
        Pay ~{cost.toFixed(2)} → win back {payout.toFixed(2)} · Max loss{" "}
        {cost.toFixed(2)}
      </p>
      {error && (
        <p className="text-xs" style={{ color: "var(--loss)" }}>
          {error}
        </p>
      )}
      <button
        onClick={confirm}
        disabled={stage !== null || marketPaused}
        className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        {stage ??
          (marketPaused
            ? "Market paused"
            : `Confirm · pay ~${cost.toFixed(2)} dUSDC`)}
      </button>
    </section>
  );
}

export default function BetPage() {
  const account = useCurrentAccount();
  const [markets, setMarkets] = useState<Market[]>([]);
  const [selectedOracleId, setSelectedOracleId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<"up" | "down" | null>(null);
  const [betFilter, setBetFilter] = useState<BetFilter>("all");
  const [bets, setBets] = useState<BetRecord[]>([]);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const res = await fetch(`${API}/markets/live`, { cache: "no-store" });
        if (!res.ok) throw new Error(`api ${res.status}`);
        const data = (await res.json()) as MarketsLiveResponse;
        const nextMarkets = Array.isArray(data.markets) ? data.markets : [];
        if (live) {
          setMarkets(nextMarkets);
          setSelectedOracleId((prev) =>
            prev && nextMarkets.some((market) => market.oracleId === prev)
              ? prev
              : (data.defaultOracleId ?? nextMarkets[0]?.oracleId ?? null),
          );
          setLoaded(true);
          setErr(null);
        }
      } catch (e) {
        if (live) {
          setLoaded(true);
          setErr((e as Error).message);
        }
      }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  const refreshBets = useCallback(() => {
    if (!account) {
      setBets([]);
      return;
    }
    const local = loadBets(account.address);
    setBets(local);
    void loadChainBets(account.address)
      .then((chain) => setBets(mergeDisplayBets(local, chain)))
      .catch(() => {});
  }, [account]);
  useEffect(refreshBets, [refreshBets]);

  const m =
    markets.find((market) => market.oracleId === selectedOracleId) ??
    markets[0] ??
    null;
  const disabled = !m || m.stale || m.secondsLeft < 60;
  const noMarkets = loaded && !err && markets.length === 0;
  const underlying = m?.underlying ?? "Market";
  const activeOracleId = m?.oracleId ?? selectedOracleId;
  const marketCountCopy = loaded
    ? `${markets.length} live ${markets.length === 1 ? "market" : "markets"} from DeepBook Predict testnet`
    : "Loading live markets from DeepBook Predict testnet";
  const marketExplainer =
    markets.length === 0
      ? "Waiting for DeepBook Predict to list an active market."
      : markets.length === 1
        ? "DeepBook testnet currently lists one market."
        : "Choose a live market; quotes and betting update below.";
  const chooseMarket = useCallback((oracleId: string) => {
    setSelectedOracleId(oracleId);
    setSelected(null);
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-5 py-8">
      <AppNav />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section
            className="flex flex-col gap-4 rounded-[var(--radius-card)] border p-5"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-col gap-2">
                  <span className="text-xs" style={{ color: "var(--ink-2)" }}>
                    {marketCountCopy}
                  </span>
                  <MarketPicker
                    markets={markets}
                    selectedOracleId={activeOracleId}
                    onSelect={chooseMarket}
                  />
                </div>
                <p className="mt-3 text-sm" style={{ color: "var(--ink-2)" }}>
                  {underlying} 15-min market — above or below{" "}
                  <span className="num">
                    ${m?.up ? fmt$(m.up.strikeUsd) : "—"}
                  </span>
                  ?
                </p>
                <p className="num mt-1 text-3xl">
                  ${fmt$(m?.forwardUsd ?? null, 0)}
                </p>
                <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
                  {m?.ivAtm ? `vol ${(m.ivAtm * 100).toFixed(0)}%` : ""}
                  {m?.quoteAgeMs != null && (
                    <span className="ml-2 inline-flex items-center gap-1">
                      <span
                        className="inline-block h-1.5 w-1.5 rounded-full"
                        style={{
                          background: m.stale ? "var(--loss)" : "var(--win)",
                        }}
                      />
                      verified on-chain {Math.round((m.quoteAgeMs ?? 0) / 1000)}
                      s ago
                    </span>
                  )}
                </p>
              </div>
              {m && <Countdown secondsLeft={m.secondsLeft} />}
            </div>
            <p className="text-xs" style={{ color: "var(--ink-2)" }}>
              {marketExplainer}
            </p>
          </section>

          <CurrentMarketPanel market={m} />

          {(m?.stale || err || (loaded && markets.length === 0)) && (
            <div
              className="rounded-[var(--radius-card)] border px-4 py-3 text-sm"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--ink-2)",
              }}
            >
              {err
                ? "Data feed unreachable — betting paused."
                : markets.length === 0
                  ? "No active market is listed right now — betting will resume on the next oracle window."
                  : "Price feed delayed — betting paused until fresh."}
            </div>
          )}

          {noMarkets ? (
            <section
              className="rounded-[var(--radius-card)] border px-4 py-5 text-center text-sm"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--ink-2)",
              }}
            >
              No quote is open to trade yet.
            </section>
          ) : (
            <section className="flex gap-4">
              <BetButton
                side="up"
                q={m?.up ?? null}
                disabled={disabled || !account}
                onSelect={() => setSelected("up")}
              />
              <BetButton
                side="down"
                q={m?.down ?? null}
                disabled={disabled || !account}
                onSelect={() => setSelected("down")}
              />
            </section>
          )}

          {!account && m && (
            <p
              className="text-center text-xs"
              style={{ color: "var(--ink-2)" }}
            >
              Sign in with Google to place a bet — no wallet, no gas needed.
            </p>
          )}

          {selected && m && (
            <BetPanel
              side={selected}
              market={m}
              onCancel={() => setSelected(null)}
              onDone={() => {
                setSelected(null);
                refreshBets();
              }}
            />
          )}

          <MyBetsPanel
            accountConnected={Boolean(account)}
            bets={bets}
            market={m}
            filter={betFilter}
            onFilter={setBetFilter}
          />
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <ActivityPanel compact />
          <PortfolioTeaser connected={Boolean(account)} />
        </aside>
      </div>

      <footer
        className="mt-auto pt-8 text-center text-xs"
        style={{ color: "var(--ink-2)" }}
      >
        Every number independently re-priced from on-chain data ·{" "}
        <Link href="/status" className="underline">
          Evidence Console
        </Link>
      </footer>
    </main>
  );
}
