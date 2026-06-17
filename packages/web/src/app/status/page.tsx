"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AppNav } from "../app-nav";
import { suiscanObjectUrl, suivisionTxUrl } from "@/lib/chain";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface DegradedSource {
  source: string;
  error: string;
}
interface VaultPoint {
  tMs: number;
  vaultValueUsd: number | null;
  totalMaxPayoutUsd: number | null;
  availableWithdrawalUsd: number | null;
  plpSupply: number | null;
  sharePrice: number | null;
}
interface QuotePoint {
  tMs: number;
  oracleId: string;
  passId: string;
  side: "UP" | "DOWN";
  strikeUsd: number;
  fair: number;
  ask: number;
  deviationBps: number;
  expensive: boolean;
}
interface KeeperRow {
  tMs: number;
  outcome: string;
  managerId: string;
  oracleId: string;
  expiryMs: number;
  side: "UP" | "DOWN";
  quantity: string;
  digest: string | null;
  proofDigest: string | null;
  proofSource: "updown-keeper" | "external-keeper" | null;
  executor: string | null;
  error: string | null;
}
interface CaseRow {
  title: string;
  status: string;
  detail: string;
}
interface Anomaly {
  level: "info" | "warn";
  message: string;
}
interface StatusSummary {
  generatedAt: string;
  degraded: DegradedSource[];
  lags: {
    quoteAuditMs: number | null;
    vaultSnapshotMs: number | null;
    oracleListMs: number | null;
    keeperLedgerMs: number | null;
    predictServer: unknown;
  };
  vaultCheck: {
    localVaultValueUsd: number | null;
    serverVaultValueUsd: number | null;
    diffUsd: number | null;
    diffPct: number | null;
    latestSnapshotAt: string | null;
  };
  vaultSeries: VaultPoint[];
  quoteDeviation: {
    rows: QuotePoint[];
    avgAbsDeviationBps: number | null;
    expensiveCount: number;
  };
  keeperLedger: KeeperRow[];
  keeperTotals: Record<string, number>;
  cases: CaseRow[];
  appUsers: number;
  anomalies: Anomaly[];
}

const fmt$ = (n: number | null | undefined, dp = 0) =>
  n === null || n === undefined
    ? "-"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      });
const fmtAge = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return "-";
  if (ms < 1000) return "<1s";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  return `${Math.round(ms / 60_000)}m`;
};
const fmtUnits = (base: string) => (Number(base) / 1e6).toFixed(2);
const fmtPctFromBps = (bps: number | null | undefined) =>
  bps === null || bps === undefined
    ? "-"
    : `${(Math.abs(bps) / 100).toFixed(2)}%`;
const fmtSignedPct = (n: number | null | undefined, dp = 2) =>
  n === null || n === undefined
    ? "-"
    : `${n >= 0 ? "+" : "-"}${Math.abs(n).toFixed(dp)}%`;
const shortId = (id: string | null | undefined) =>
  id ? `${id.slice(0, 6)}...${id.slice(-4)}` : "-";

function keeperOutcome(row: KeeperRow) {
  if (row.outcome === "error") {
    return {
      label: "Redeem needs attention",
      detail: row.error ?? "keeper attempt failed",
      tone: "bad" as const,
    };
  }
  if (row.outcome === "raced") {
    return {
      label: "Paid by external keeper",
      detail: row.executor
        ? `payout landed in manager; executor ${shortId(row.executor)}`
        : "payout landed in manager before UpDown keeper sent a tx",
      tone: "good" as const,
    };
  }
  return {
    label: "Paid by UpDown keeper",
    detail: "payout landed in manager",
    tone: "good" as const,
  };
}

function predictStatus(value: unknown) {
  if (!value || typeof value !== "object") {
    return {
      status: "-",
      lagSeconds: null as number | null,
      lagText: "server status unavailable",
    };
  }
  const body = value as Record<string, unknown>;
  const lag =
    typeof body.max_time_lag_seconds === "number"
      ? body.max_time_lag_seconds
      : null;
  return {
    status: typeof body.status === "string" ? body.status : "-",
    lagSeconds: lag,
    lagText: lag === null ? "server lag unavailable" : `server max lag ${lag}s`,
  };
}

function Panel({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          {detail && (
            <p
              className="mt-1 text-xs leading-5"
              style={{ color: "var(--ink-2)" }}
            >
              {detail}
            </p>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}

function EvidenceCard({
  question,
  verdict,
  sentence,
  support,
  proofs = [],
  tone = "neutral",
}: {
  question: string;
  verdict: string;
  sentence: string;
  support: string;
  proofs?: Array<{ label: string; value: string; source: string }>;
  tone?: "neutral" | "good" | "bad";
}) {
  const color =
    tone === "good"
      ? "var(--win)"
      : tone === "bad"
        ? "var(--loss)"
        : "var(--accent)";
  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <p
        className="text-xs font-medium uppercase tracking-normal"
        style={{ color: "var(--ink-2)" }}
      >
        {question}
      </p>
      <p className="text-xl font-medium leading-tight" style={{ color }}>
        {verdict}
      </p>
      <p className="text-sm leading-5" style={{ color: "var(--ink-2)" }}>
        {sentence}
      </p>
      <p className="num text-xs" style={{ color: "var(--ink-2)" }}>
        {support}
      </p>
      {proofs.length > 0 && (
        <div
          className="grid gap-2 border-t pt-3"
          style={{ borderColor: "var(--border)" }}
        >
          {proofs.map((proof) => (
            <div key={proof.label} className="grid gap-1">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px]" style={{ color: "var(--ink-2)" }}>
                  {proof.label}
                </span>
                <span className="num text-xs text-right">{proof.value}</span>
              </div>
              <p
                className="truncate text-[10px]"
                style={{ color: "var(--ink-2)" }}
              >
                {proof.source}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Metric({
  label,
  value,
  tone = "neutral",
  title,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "bad";
  title?: string;
}) {
  const color =
    tone === "good"
      ? "var(--win)"
      : tone === "bad"
        ? "var(--loss)"
        : "var(--ink)";
  return (
    <div title={title} className="min-w-0">
      <p className="text-xs" style={{ color: "var(--ink-2)" }}>
        {label}
      </p>
      <p className="num truncate text-lg" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

function Sparkline({
  points,
  tone = "var(--accent)",
}: {
  points: Array<number | null>;
  tone?: string;
}) {
  const valid = points.filter((p): p is number => Number.isFinite(p ?? NaN));
  if (valid.length < 2) return <div className="skeleton h-16" aria-hidden />;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const span = max - min || 1;
  const coords = points
    .map((p, i) => {
      if (p === null) return null;
      const x = (i / Math.max(1, points.length - 1)) * 100;
      const y = 38 - ((p - min) / span) * 34;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .filter(Boolean)
    .join(" ");
  return (
    <svg
      viewBox="0 0 100 42"
      className="h-20 w-full"
      preserveAspectRatio="none"
      aria-hidden
    >
      <line
        x1="0"
        y1="38"
        x2="100"
        y2="38"
        stroke="var(--border)"
        strokeWidth="1"
      />
      <polyline points={coords} fill="none" stroke={tone} strokeWidth="1.8" />
    </svg>
  );
}

function DeviationBars({ rows }: { rows: QuotePoint[] }) {
  const last = rows.slice(-56);
  if (last.length === 0) return <div className="skeleton h-20" aria-hidden />;
  const max = Math.max(100, ...last.map((r) => Math.abs(r.deviationBps)));
  return (
    <div
      className="grid h-24 items-end gap-px"
      style={{ gridTemplateColumns: `repeat(${last.length}, minmax(0, 1fr))` }}
      aria-label="quote deviation bars"
    >
      {last.map((r) => {
        const h = Math.max(3, (Math.abs(r.deviationBps) / max) * 88);
        const color = r.expensive
          ? "var(--accent)"
          : r.side === "UP"
            ? "var(--win)"
            : "var(--loss)";
        return (
          <div
            key={`${r.tMs}:${r.side}:${r.passId}`}
            title={`${r.side} ${r.deviationBps}bps vs fair, ask ${(r.ask * 100).toFixed(1)}%`}
            className="w-full rounded-t-sm"
            style={{
              height: h,
              background: color,
              opacity: r.expensive ? 1 : 0.55,
            }}
          />
        );
      })}
    </div>
  );
}

function PipelineRow({
  label,
  age,
  warnAt,
}: {
  label: string;
  age: number | null;
  warnAt: number;
}) {
  const stale = age !== null && age > warnAt;
  return (
    <div
      className="flex items-center justify-between border-b py-2 text-sm last:border-b-0"
      style={{ borderColor: "var(--border)" }}
    >
      <span>{label}</span>
      <span
        className="num"
        style={{ color: stale ? "var(--loss)" : "var(--ink-2)" }}
      >
        {fmtAge(age)}
      </span>
    </div>
  );
}

function JsonPreview({ value }: { value: unknown }) {
  const text = useMemo(() => JSON.stringify(value ?? {}, null, 2), [value]);
  return (
    <pre
      className="max-h-36 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-card)] border p-3 text-[11px] leading-4"
      style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
    >
      {text}
    </pre>
  );
}

export default function StatusPage() {
  const [summary, setSummary] = useState<StatusSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API}/status/summary`, { cache: "no-store" });
      const json = (await res.json()) as StatusSummary | { error?: string };
      if (!res.ok)
        throw new Error(
          "error" in json && json.error ? json.error : `api ${res.status}`,
        );
      setSummary(json as StatusSummary);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  const latestVault = summary?.vaultSeries.at(-1);
  const newestQuote = summary?.quoteDeviation.rows.at(-1);
  const quoteRows = summary?.quoteDeviation.rows ?? [];
  const latestUp = [...quoteRows].reverse().find((r) => r.side === "UP") ?? null;
  const latestDown =
    [...quoteRows].reverse().find((r) => r.side === "DOWN") ?? null;
  const server = predictStatus(summary?.lags.predictServer);
  const quoteFresh = (summary?.lags.quoteAuditMs ?? Infinity) < 90_000;
  const vaultFresh = (summary?.lags.vaultSnapshotMs ?? Infinity) < 120_000;
  const poolMatches = Math.abs(summary?.vaultCheck.diffPct ?? Infinity) <= 0.05;
  const payoutCount =
    (summary?.keeperTotals.redeemed ?? 0) + (summary?.keeperTotals.raced ?? 0);
  const latestPayoutProof =
    summary?.keeperLedger.find((r) => r.proofDigest || r.digest) ?? null;
  const latestProofDigest =
    latestPayoutProof?.proofDigest ?? latestPayoutProof?.digest ?? null;
  const latestDeviation = newestQuote?.deviationBps ?? null;
  const latestDeviationSide =
    newestQuote && latestDeviation !== null
      ? `${newestQuote.side} was ${fmtPctFromBps(latestDeviation)} ${
          latestDeviation >= 0 ? "above" : "below"
        } fair`
      : "waiting for quote checks";
  const latestQuoteDiffPct = newestQuote
    ? (newestQuote.ask - newestQuote.fair) * 100
    : null;
  const quoteCalc = newestQuote
    ? `${(newestQuote.ask * 100).toFixed(1)}% - ${(newestQuote.fair * 100).toFixed(1)}% = ${fmtSignedPct(latestQuoteDiffPct, 1)}`
    : "-";
  const poolCalc =
    summary?.vaultCheck.serverVaultValueUsd !== null &&
    summary?.vaultCheck.serverVaultValueUsd !== undefined &&
    summary?.vaultCheck.localVaultValueUsd !== null &&
    summary?.vaultCheck.localVaultValueUsd !== undefined
      ? `$${fmt$(summary.vaultCheck.serverVaultValueUsd, 2)} - $${fmt$(summary.vaultCheck.localVaultValueUsd, 2)} = ${summary.vaultCheck.diffUsd !== null && summary.vaultCheck.diffUsd !== undefined ? `${summary.vaultCheck.diffUsd >= 0 ? "+" : "-"}$${fmt$(Math.abs(summary.vaultCheck.diffUsd), 2)}` : "-"}`
      : "-";
  const freshnessCalc = summary
    ? `${fmtAge(summary.lags.quoteAuditMs)} < 90s / ${fmtAge(summary.lags.vaultSnapshotMs)} < 120s`
    : "-";
  const payoutCalc = summary
    ? `${summary.keeperTotals.redeemed ?? 0} + ${summary.keeperTotals.raced ?? 0} = ${payoutCount}`
    : "-";
  const healthy =
    summary &&
    summary.degraded.length === 0 &&
    (summary.lags.quoteAuditMs ?? Infinity) < 90_000 &&
    (summary.lags.vaultSnapshotMs ?? Infinity) < 120_000;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-5 py-8">
      <AppNav />

      <section
        className="border-b pb-5"
        style={{ borderColor: "var(--border)" }}
      >
        <p
          className="text-xs font-medium uppercase tracking-normal"
          style={{ color: "var(--ink-2)" }}
        >
          Evidence Console
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-serif)] text-3xl font-medium leading-tight">
          UpDown is live: pricing checked, pool mirrored, payouts tracked.
        </h1>
        <p
          className="mt-2 max-w-2xl text-sm leading-5"
          style={{ color: "var(--ink-2)" }}
        >
          The simple Bet and House screens stay calm because this page carries
          the raw proof: quote checks, vault mirror, freshness, and payout
          evidence.
        </p>
      </section>

      {err && (
        <div
          className="rounded-[var(--radius-card)] border px-4 py-3 text-sm"
          style={{
            background: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--loss)",
          }}
        >
          Status API unreachable: {err}
        </div>
      )}

      {!summary ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-64" aria-hidden />
          ))}
        </div>
      ) : (
        <>
          {summary.degraded.length > 0 && (
            <Panel title="Degraded sources">
              <div className="grid gap-2 sm:grid-cols-2">
                {summary.degraded.map((d) => (
                  <div
                    key={d.source}
                    className="rounded-[var(--radius-card)] border p-3 text-xs"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <p className="font-medium">{d.source}</p>
                    <p className="mt-1" style={{ color: "var(--ink-2)" }}>
                      {d.error}
                    </p>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <EvidenceCard
              question="Is the price independently checked?"
              verdict={newestQuote ? "Yes" : "Waiting"}
              sentence="Our engine re-prices every UP/DOWN quote before it reaches the button."
              support={`Latest check: ${latestDeviationSide}`}
              proofs={[
                {
                  label: "Ask - fair",
                  value: quoteCalc,
                  source: newestQuote
                    ? `${shortId(newestQuote.oracleId)} quote audit`
                    : "waiting for quote audit",
                },
              ]}
              tone={newestQuote ? "good" : "neutral"}
            />
            <EvidenceCard
              question="Does the pool match the protocol?"
              verdict={poolMatches ? "Matched" : "Check diff"}
              sentence="The local mirror and live DeepBook vault value are compared side by side."
              support={`Difference: $${fmt$(summary.vaultCheck.diffUsd, 2)}`}
              proofs={[
                {
                  label: "Protocol - app mirror",
                  value: poolCalc,
                  source: "DeepBook vault read / local vault snapshot",
                },
              ]}
              tone={poolMatches ? "good" : "bad"}
            />
            <EvidenceCard
              question="Is the data fresh enough to bet?"
              verdict={healthy ? "Fresh" : "Paused if stale"}
              sentence="When pricing data falls behind, the Bet buttons quietly disable."
              support={`quote ${fmtAge(summary.lags.quoteAuditMs)} / vault ${fmtAge(summary.lags.vaultSnapshotMs)} / ${server.lagText}`}
              proofs={[
                {
                  label: "Freshness gate",
                  value: freshnessCalc,
                  source: "quote audit age / vault snapshot age",
                },
                {
                  label: "Predict server",
                  value:
                    server.lagSeconds === null ? server.status : `${server.lagSeconds}s`,
                  source: "DeepBook Predict status endpoint",
                },
              ]}
              tone={healthy ? "good" : "bad"}
            />
            <EvidenceCard
              question="Do winnings get paid automatically?"
              verdict={payoutCount > 0 ? "Tracked" : "Ready"}
              sentence="Winnings land in the user's manager balance; external keeper wins are labeled as paid."
              support={`${payoutCount} paid outcome(s), ${summary.appUsers} watched user(s)`}
              proofs={[
                {
                  label: "Keeper proof count",
                  value: payoutCalc,
                  source: "UpDown keeper ledger + external redeemed events",
                },
                {
                  label: "Latest proof",
                  value: shortId(latestProofDigest),
                  source: latestPayoutProof
                    ? `${latestPayoutProof.proofSource ?? "keeper"} tx digest`
                    : "no proof digest yet",
                },
              ]}
              tone={payoutCount > 0 ? "good" : "neutral"}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Price check">
              <p
                className="text-sm leading-5"
                style={{ color: "var(--ink-2)" }}
              >
                Our engine re-prices every UP/DOWN quote; orange bars mean the
                protocol quote looked expensive.
              </p>
              <div className="grid grid-cols-3 gap-3">
                <Metric
                  label="Avg difference"
                  value={`${fmtPctFromBps(summary.quoteDeviation.avgAbsDeviationBps)}`}
                  title={`${fmt$(summary.quoteDeviation.avgAbsDeviationBps)}bps average absolute deviation`}
                />
                <Metric
                  label="Expensive checks"
                  value={String(summary.quoteDeviation.expensiveCount)}
                />
                <Metric
                  label="Latest check"
                  value={
                    newestQuote
                      ? `${fmtPctFromBps(newestQuote.deviationBps)}`
                      : "-"
                  }
                  tone={newestQuote?.expensive ? "bad" : "neutral"}
                  title={latestDeviationSide}
                />
              </div>
              {(latestUp || latestDown) && (
                <div
                  className="flex flex-col gap-1 border-t pt-3"
                  style={{ borderColor: "var(--border)" }}
                >
                  <div
                    className="flex items-center justify-between text-xs"
                    style={{ color: "var(--ink-2)" }}
                  >
                    <span>Latest pair</span>
                    <span>our fair vs on-chain ask</span>
                  </div>
                  {[latestUp, latestDown]
                    .filter((r): r is QuotePoint => r !== null)
                    .map((r) => (
                      <div
                        key={r.side}
                        className="flex items-center justify-between text-sm"
                      >
                        <span
                          style={{
                            color:
                              r.side === "UP" ? "var(--win)" : "var(--loss)",
                          }}
                        >
                          {r.side}
                        </span>
                        <span className="num" style={{ color: "var(--ink-2)" }}>
                          our {(r.fair * 100).toFixed(1)}% → on-chain{" "}
                          {(r.ask * 100).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                </div>
              )}
              <DeviationBars rows={summary.quoteDeviation.rows} />
              <details
                className="border-t pt-3 text-xs"
                style={{ borderColor: "var(--border)" }}
              >
                <summary className="cursor-pointer font-medium">
                  Details
                </summary>
                <p className="mt-2 leading-5" style={{ color: "var(--ink-2)" }}>
                  Latest check: {latestDeviationSide}. Average difference is{" "}
                  {fmt$(summary.quoteDeviation.avgAbsDeviationBps)}bps across
                  recent checks.
                </p>
              </details>
            </Panel>

            <Panel title="Pool check">
              <div className="grid grid-cols-3 gap-3">
                <Metric
                  label="App mirror"
                  value={`$${fmt$(summary.vaultCheck.localVaultValueUsd)}`}
                />
                <Metric
                  label="Protocol"
                  value={`$${fmt$(summary.vaultCheck.serverVaultValueUsd)}`}
                />
                <Metric
                  label="Difference"
                  value={`$${fmt$(summary.vaultCheck.diffUsd, 2)}`}
                  tone={poolMatches ? "good" : "bad"}
                />
              </div>
              <Sparkline
                points={summary.vaultSeries.map((p) => p.sharePrice)}
              />
              <div className="grid grid-cols-2 gap-3">
                <Metric
                  label="PLP share price"
                  value={latestVault?.sharePrice?.toFixed(6) ?? "-"}
                />
                <Metric
                  label="Open bets could win"
                  value={`$${fmt$(latestVault?.totalMaxPayoutUsd)}`}
                />
              </div>
            </Panel>

            <Panel title="Freshness">
              <p
                className="text-sm leading-5"
                style={{ color: "var(--ink-2)" }}
              >
                The app only enables betting when local pricing and vault data
                are recent enough.
              </p>
              <div>
                <PipelineRow
                  label="Quote audit"
                  age={summary.lags.quoteAuditMs}
                  warnAt={90_000}
                />
                <PipelineRow
                  label="Vault snapshot"
                  age={summary.lags.vaultSnapshotMs}
                  warnAt={120_000}
                />
                <PipelineRow
                  label="Oracle list"
                  age={summary.lags.oracleListMs}
                  warnAt={180_000}
                />
                <PipelineRow
                  label="Keeper ledger"
                  age={summary.lags.keeperLedgerMs}
                  warnAt={3_600_000}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Metric
                  label="Predict server"
                  value={server.status}
                  tone={server.status === "OK" ? "good" : "bad"}
                />
                <Metric
                  label="Server lag"
                  value={
                    server.lagSeconds === null ? "-" : `${server.lagSeconds}s`
                  }
                />
              </div>
              <details
                className="border-t pt-3 text-xs"
                style={{ borderColor: "var(--border)" }}
              >
                <summary className="cursor-pointer font-medium">
                  Details
                </summary>
                <div className="mt-3">
                  <JsonPreview value={summary.lags.predictServer} />
                </div>
              </details>
            </Panel>

            <Panel title="Auto-payout proof">
              <p
                className="text-sm leading-5"
                style={{ color: "var(--ink-2)" }}
              >
                Payouts settle into the user's PredictManager balance. External
                keeper claims are still successful paid outcomes.
              </p>
              <div className="grid grid-cols-3 gap-3">
                <Metric
                  label="UpDown paid"
                  value={String(summary.keeperTotals.redeemed ?? 0)}
                  tone="good"
                />
                <Metric
                  label="External paid"
                  value={String(summary.keeperTotals.raced ?? 0)}
                  tone="good"
                />
                <Metric
                  label="Errors"
                  value={String(summary.keeperTotals.error ?? 0)}
                  tone={
                    (summary.keeperTotals.error ?? 0) > 0 ? "bad" : "neutral"
                  }
                />
              </div>
              <div className="flex flex-col gap-2">
                {summary.keeperLedger.length === 0 ? (
                  <p className="text-sm" style={{ color: "var(--ink-2)" }}>
                    No keeper ledger rows yet.
                  </p>
                ) : (
                  summary.keeperLedger.slice(0, 5).map((r) => {
                    const outcome = keeperOutcome(r);
                    const proofDigest = r.proofDigest ?? r.digest;
                    const href = proofDigest
                      ? suivisionTxUrl(proofDigest)
                      : suiscanObjectUrl(r.managerId);
                    const color =
                      outcome.tone === "bad" ? "var(--loss)" : "var(--win)";
                    return (
                      <a
                        key={`${r.tMs}:${r.managerId}:${r.oracleId}:${r.side}`}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-[var(--radius-card)] border px-3 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_auto_auto]"
                        style={{ borderColor: "var(--border)" }}
                        title={r.error ?? outcome.detail}
                      >
                        <span className="min-w-0">
                          <span
                            className="block truncate font-medium"
                            style={{ color }}
                          >
                            {outcome.label} · {r.side}
                          </span>
                          <span
                            className="block truncate"
                            style={{ color: "var(--ink-2)" }}
                          >
                            {outcome.detail}
                          </span>
                        </span>
                        <span
                          className="num self-center"
                          style={{ color: "var(--ink-2)" }}
                        >
                          {fmtUnits(r.quantity)} dUSDC
                        </span>
                        <span
                          className="num hidden self-center sm:inline"
                          style={{ color: "var(--ink-2)" }}
                        >
                          {proofDigest
                            ? shortId(proofDigest)
                            : new Date(r.tMs).toLocaleTimeString("en-US", {
                                hour12: false,
                              })}
                        </span>
                      </a>
                    );
                  })
                )}
              </div>
              <div className="flex flex-col gap-2">
                {summary.cases.map((c) => (
                  <div
                    key={c.title}
                    className="rounded-[var(--radius-card)] border p-3 text-xs"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium">{c.title}</p>
                      <span
                        className="num"
                        style={{
                          color:
                            c.status === "waiting"
                              ? "var(--ink-2)"
                              : "var(--win)",
                        }}
                      >
                        {c.status}
                      </span>
                    </div>
                    <p
                      className="mt-1 leading-5"
                      style={{ color: "var(--ink-2)" }}
                    >
                      {c.detail}
                    </p>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          {summary.anomalies.length > 0 && (
            <Panel title="Anomaly log">
              <div className="flex flex-col gap-2">
                {summary.anomalies.map((a, i) => (
                  <div
                    key={`${a.message}:${i}`}
                    className="rounded-[var(--radius-card)] border px-3 py-2 text-sm"
                    style={{
                      borderColor: "var(--border)",
                      color:
                        a.level === "warn" ? "var(--loss)" : "var(--ink-2)",
                    }}
                  >
                    {a.message}
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </>
      )}

      <footer
        className="pt-2 text-center text-xs"
        style={{ color: "var(--ink-2)" }}
      >
        Generated{" "}
        {summary
          ? new Date(summary.generatedAt).toLocaleString("en-US", {
              hour12: false,
            })
          : "-"}
      </footer>
    </main>
  );
}
