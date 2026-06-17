"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ActivityPanel } from "./activity-panel";
import { AppNav } from "./app-nav";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface Market {
  underlying: string;
  forwardUsd: number | null;
  quoteAgeMs: number | null;
  stale: boolean;
  up: { askPrice: number; strikeUsd: number } | null;
  down: { askPrice: number } | null;
}

interface MarketsLiveResponse {
  markets: Market[];
}

interface VaultSummary {
  vaultValueUsd: number | null;
  apy7d: number | null;
  totalHousePnlUsd: number | null;
  totalMaxPayoutUsd: number | null;
}

interface StatusSummary {
  vaultCheck: {
    diffUsd: number | null;
    diffPct: number | null;
  };
  quoteDeviation: {
    avgAbsDeviationBps: number | null;
    expensiveCount: number;
  };
  keeperTotals: Record<string, number>;
  appUsers: number;
}

const fmt$ = (n: number | null | undefined, dp = 0) =>
  n === null || n === undefined
    ? "-"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      });

const fmtPct = (n: number | null | undefined, dp = 1) =>
  n === null || n === undefined ? "-" : `${n.toFixed(dp)}%`;

const signedMoney = (n: number | null | undefined, dp = 2) =>
  n === null || n === undefined
    ? "-"
    : `${n >= 0 ? "+" : "-"}$${fmt$(Math.abs(n), dp)}`;

const fmtAge = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return "waiting";
  if (ms < 1000) return "now";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  return `${Math.round(ms / 60_000)}m ago`;
};

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0 border-t pt-3" style={{ borderColor: "var(--border)" }}>
      <p className="text-xs" style={{ color: "var(--ink-2)" }}>
        {label}
      </p>
      <p className="num mt-1 truncate text-xl">{value}</p>
      {detail && (
        <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
          {detail}
        </p>
      )}
    </div>
  );
}

function ProofLine({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-4 border-b py-3 text-sm last:border-b-0"
      style={{ borderColor: "var(--border)" }}
    >
      <span style={{ color: "var(--ink-2)" }}>{label}</span>
      <span className="num text-right">{value}</span>
    </div>
  );
}

export default function LandingPage() {
  const [market, setMarket] = useState<Market | null>(null);
  const [vault, setVault] = useState<VaultSummary | null>(null);
  const [status, setStatus] = useState<StatusSummary | null>(null);

  const refresh = useCallback(async () => {
    const [marketsRes, vaultRes, statusRes] = await Promise.allSettled([
      fetch(`${API}/markets/live`, { cache: "no-store" }),
      fetch(`${API}/vault/summary`, { cache: "no-store" }),
      fetch(`${API}/status/summary`, { cache: "no-store" }),
    ]);
    if (marketsRes.status === "fulfilled" && marketsRes.value.ok) {
      const data = (await marketsRes.value.json()) as MarketsLiveResponse;
      setMarket(data.markets[0] ?? null);
    }
    if (vaultRes.status === "fulfilled" && vaultRes.value.ok) {
      setVault((await vaultRes.value.json()) as VaultSummary);
    }
    if (statusRes.status === "fulfilled" && statusRes.value.ok) {
      setStatus((await statusRes.value.json()) as StatusSummary);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  const upPct = market?.up ? market.up.askPrice * 100 : null;
  const downPct = market?.down ? market.down.askPrice * 100 : null;
  const paidOut =
    (status?.keeperTotals.redeemed ?? 0) + (status?.keeperTotals.raced ?? 0);
  const tape = useMemo(() => {
    const up = upPct ?? 50;
    return Array.from({ length: 18 }, (_, i) => {
      const phase = (i % 6) * 7;
      const height = Math.max(14, Math.min(86, up + phase - 18));
      return height;
    });
  }, [upPct]);

  return (
    <main className="flex w-full flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-5 py-8">
        <AppNav />
      </div>

      <section
        className="relative overflow-hidden border-y"
        style={{ borderColor: "var(--border)" }}
      >
        <div
          className="absolute inset-0 grid items-end gap-px opacity-20"
          style={{ gridTemplateColumns: "repeat(18, minmax(0, 1fr))" }}
          aria-hidden
        >
          {tape.map((height, i) => (
            <div
              key={i}
              className="w-full"
              style={{
                height: `${height}%`,
                background: i % 3 === 0 ? "var(--win)" : "var(--accent)",
              }}
            />
          ))}
        </div>
        <div className="relative mx-auto grid min-h-[520px] w-full max-w-6xl content-center gap-10 px-5 py-12 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="max-w-3xl">
            <p
              className="text-xs font-medium uppercase tracking-normal"
              style={{ color: "var(--ink-2)" }}
            >
              DeepBook Predict, made human
            </p>
            <h1 className="mt-4 font-[family-name:var(--font-serif)] text-5xl font-medium leading-[1.02] sm:text-6xl">
              UpDown
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-7">
              Bet live DeepBook Predict markets in one tap, or supply the
              house pool behind every market. Every headline number is checked
              against live protocol data before it reaches the screen.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/bet"
                className="rounded-[var(--radius-btn)] px-5 py-3 text-sm font-medium"
                style={{ background: "var(--accent)", color: "#fff" }}
              >
                Start betting
              </Link>
              <Link
                href="/lp"
                className="rounded-[var(--radius-btn)] border px-5 py-3 text-sm font-medium"
                style={{ borderColor: "var(--border)" }}
              >
                Be the house
              </Link>
              <Link
                href="/status"
                className="rounded-[var(--radius-btn)] border px-5 py-3 text-sm font-medium"
                style={{ borderColor: "var(--border)" }}
              >
                See evidence
              </Link>
            </div>
          </div>

          <aside
            className="self-center rounded-[var(--radius-card)] border p-5"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <p className="text-sm font-medium">Live protocol readout</p>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <Stat
                label={market?.underlying ? `${market.underlying} spot` : "Market"}
                value={`$${fmt$(market?.forwardUsd ?? null)}`}
                detail={market?.stale ? "paused" : fmtAge(market?.quoteAgeMs)}
              />
              <Stat
                label="Up / Down"
                value={`${fmtPct(upPct, 0)} / ${fmtPct(downPct, 0)}`}
                detail={
                  market?.up ? `strike $${fmt$(market.up.strikeUsd)}` : "waiting"
                }
              />
              <Stat
                label="House pool"
                value={`$${fmt$(vault?.vaultValueUsd)}`}
                detail={`7d APY ${fmtPct(vault?.apy7d)}`}
              />
              <Stat
                label="House PnL"
                value={signedMoney(vault?.totalHousePnlUsd)}
                detail="value minus net deposits"
              />
            </div>
            <div className="mt-5">
              <ProofLine
                label="Vault mirror diff"
                value={`$${fmt$(status?.vaultCheck.diffUsd, 2)}`}
              />
              <ProofLine
                label="Avg quote deviation"
                value={fmtPct(
                  status?.quoteDeviation.avgAbsDeviationBps === null ||
                    status?.quoteDeviation.avgAbsDeviationBps === undefined
                    ? null
                    : status.quoteDeviation.avgAbsDeviationBps / 100,
                  2,
                )}
              />
              <ProofLine
                label="Auto-paid outcomes"
                value={`${paidOut} / ${status?.appUsers ?? 0} watched users`}
              />
            </div>
          </aside>
        </div>
      </section>

      <div className="mx-auto grid w-full max-w-6xl gap-6 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section
          className="grid gap-4 md:grid-cols-3"
          aria-label="Product paths"
        >
          {[
            {
              title: "Two-button markets",
              body: "The Bet screen turns DeepBook Predict quotes into price-as-probability, max loss, and payout in plain numbers.",
              href: "/bet",
              label: "Bet",
            },
            {
              title: "House pool",
              body: "LPs see APY, pool earnings, drawdown stress, withdrawable liquidity, and their own shares.",
              href: "/lp",
              label: "House",
            },
            {
              title: "Evidence console",
              body: "The judge-facing view shows our calculations next to protocol numbers, freshness, and payout proof.",
              href: "/status",
              label: "Evidence",
            },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-[var(--radius-card)] border p-5 transition hover:-translate-y-0.5"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <p className="text-sm font-medium">{item.title}</p>
              <p className="mt-2 text-sm leading-6" style={{ color: "var(--ink-2)" }}>
                {item.body}
              </p>
              <p className="mt-4 text-sm" style={{ color: "var(--accent)" }}>
                {item.label} →
              </p>
            </Link>
          ))}
        </section>
        <ActivityPanel compact />
      </div>
    </main>
  );
}
