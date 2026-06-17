"use client";

import { useCallback, useEffect, useState } from "react";
import { suivisionTxUrl } from "@/lib/chain";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface ActivityStats {
  bettorWallets24h: number;
  betCount24h: number;
  betCost24hUsd: number;
  livePayoutUsd: number;
  lpSuppliers24h: number;
  lpNetInflow24hUsd: number;
}

interface ActivityEvent {
  kind: "bet" | "redeem" | "lp_supply" | "lp_withdraw";
  tMs: number;
  digest: string;
  wallet: string | null;
  side: "UP" | "DOWN" | null;
  costUsd: number | null;
  payoutUsd: number | null;
  amountUsd: number | null;
}

interface ActivitySummary {
  generatedAt: string;
  stats: ActivityStats;
  events: ActivityEvent[];
  degraded: Array<{ source: string; error: string }>;
}

const fmt$ = (n: number | null | undefined, dp = 0) =>
  n === null || n === undefined
    ? "-"
    : n > 0 && n < 1 / 10 ** dp
      ? `<${(1 / 10 ** dp).toFixed(dp)}`
      : n.toLocaleString("en-US", {
          minimumFractionDigits: dp,
          maximumFractionDigits: dp,
        });

const short = (id: string | null | undefined) =>
  id ? `${id.slice(0, 6)}...${id.slice(-4)}` : "unknown";

function age(tMs: number) {
  const ms = Date.now() - tMs;
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${Math.round(ms / 3_600_000)}h`;
}

function eventAction(event: ActivityEvent) {
  if (event.kind === "bet") {
    return "Buy";
  }
  if (event.kind === "redeem") {
    return "Settled";
  }
  return event.kind === "lp_supply" ? "Supply" : "Withdraw";
}

function eventSide(event: ActivityEvent) {
  return event.kind === "bet" || event.kind === "redeem"
    ? (event.side ?? "-")
    : "Pool";
}

function eventStatus(event: ActivityEvent) {
  if (event.kind === "bet") return "Open";
  if (event.kind === "redeem") return "Settled";
  return "Done";
}

function eventAmount(event: ActivityEvent) {
  if (event.kind === "bet") {
    return `${fmt$(event.costUsd, 2)}->${fmt$(event.payoutUsd, 2)}`;
  }
  if (event.kind === "redeem") {
    return fmt$(event.payoutUsd, 2);
  }
  return fmt$(event.amountUsd, 2);
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px]" style={{ color: "var(--ink-2)" }}>
        {label}
      </p>
      <p className="num mt-1 truncate text-base">{value}</p>
    </div>
  );
}

export function ActivityPanel({
  title = "Live protocol activity",
  compact = false,
}: {
  title?: string;
  compact?: boolean;
}) {
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API}/activity/summary`, { cache: "no-store" });
      const json = (await res.json()) as ActivitySummary | { error?: string };
      if (!res.ok)
        throw new Error(
          "error" in json && json.error ? json.error : `api ${res.status}`,
        );
      setSummary(json as ActivitySummary);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 12_000);
    return () => clearInterval(id);
  }, [refresh]);

  return (
    <section
      className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            Real DeepBook Predict events, protocol-wide.
          </p>
        </div>
        {summary && (
          <span
            className="num shrink-0 text-[11px]"
            style={{ color: "var(--ink-2)" }}
          >
            {new Date(summary.generatedAt).toLocaleTimeString("en-US", {
              hour12: false,
            })}
          </span>
        )}
      </div>

      {!summary ? (
        <div className="grid grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-12" aria-hidden />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <Metric
            label="24h wallets"
            value={String(summary.stats.bettorWallets24h)}
          />
          <Metric
            label="24h bet volume"
            value={`${fmt$(summary.stats.betCost24hUsd, 0)} dUSDC`}
          />
          <Metric
            label="Live can-win"
            value={`${fmt$(summary.stats.livePayoutUsd, 0)} dUSDC`}
          />
        </div>
      )}

      {summary && !compact && (
        <div
          className="grid grid-cols-2 gap-3 border-y py-3"
          style={{ borderColor: "var(--border)" }}
        >
          <Metric
            label="24h LP suppliers"
            value={String(summary.stats.lpSuppliers24h)}
          />
          <Metric
            label="24h pool net flow"
            value={`${summary.stats.lpNetInflow24hUsd >= 0 ? "+" : "-"}${fmt$(
              Math.abs(summary.stats.lpNetInflow24hUsd),
              2,
            )} dUSDC`}
          />
        </div>
      )}

      {err && (
        <p className="text-xs" style={{ color: "var(--loss)" }}>
          Activity API unreachable: {err}
        </p>
      )}

      {summary && summary.degraded.length > 0 && (
        <p className="text-xs" style={{ color: "var(--ink-2)" }}>
          {summary.degraded.length} upstream source
          {summary.degraded.length === 1 ? "" : "s"} degraded.
        </p>
      )}

      <div className="flex h-64 flex-col overflow-hidden">
        {!summary ? (
          <div className="skeleton h-full" aria-hidden />
        ) : summary.events.length === 0 ? (
          <div
            className="flex h-full items-center justify-center rounded-[var(--radius-btn)] border text-center text-sm"
            style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
          >
            No recent protocol activity returned.
          </div>
        ) : (
          <div className="overflow-hidden">
            <div
              className="grid grid-cols-[minmax(72px,1fr)_38px_54px_72px_42px] gap-2 border-b pb-2 text-[10px] uppercase tracking-normal"
              style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
            >
              <span>Action</span>
              <span>Side</span>
              <span>Status</span>
              <span className="text-right">Amount</span>
              <span className="text-right">Time</span>
            </div>
            {summary.events.slice(0, compact ? 6 : 10).map((event, i) => (
              <a
                key={`${event.digest}:${event.kind}:${event.tMs}:${i}`}
                href={suivisionTxUrl(event.digest)}
                target="_blank"
                rel="noreferrer"
                className="grid grid-cols-[minmax(72px,1fr)_38px_54px_72px_42px] gap-2 py-2 text-xs transition hover:bg-black/[0.03]"
                style={{
                  borderTop: i === 0 ? "none" : "1px solid var(--border)",
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {eventAction(event)}
                  </span>
                  <span
                    className="num block truncate text-[10px]"
                    style={{ color: "var(--ink-2)" }}
                  >
                    {short(event.wallet)} / {short(event.digest)}
                  </span>
                </span>
                <span
                  className="self-center font-medium"
                  style={{
                    color:
                      event.side === "UP"
                        ? "var(--win)"
                        : event.side === "DOWN"
                          ? "var(--loss)"
                          : "var(--ink-2)",
                  }}
                >
                  {eventSide(event)}
                </span>
                <span className="self-center" style={{ color: "var(--ink-2)" }}>
                  {eventStatus(event)}
                </span>
                <span
                  className="num self-center truncate text-right"
                  title="dUSDC"
                >
                  {eventAmount(event)}
                </span>
                <span
                  className="num self-center text-right"
                  style={{ color: "var(--ink-2)" }}
                >
                  {age(event.tMs)}
                </span>
              </a>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
