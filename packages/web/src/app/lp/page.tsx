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
import { plpBalance, supplyLp, withdrawLp, PLP_DECIMALS } from "@/lib/lp";
import { SUI_NETWORK, suivisionTxUrl } from "@/lib/chain";
import type { ChainReader } from "@/lib/sponsor";
import { useTxConfirmation } from "../tx-confirmation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface Stress {
  nSigma: number;
  shockPct: number;
  spotUpUsd: number;
  spotDownUsd: number;
  worstCaseExtraLossUsd: number;
  vaultValueAfterWorstUsd: number;
  coverageRatio: number;
}
interface Risk {
  lossProb?: number;
  p05?: number;
  p95?: number;
  sampleDays?: number;
  bars?: number;
  stress?: Stress | null;
  unavailable?: string;
}
interface FlowPoint {
  tMs: number;
  sharePrice: number;
  vaultValueUsd: number;
}
interface ApyPoint {
  tMs: number;
  sharePrice: number;
  apy: number | null;
}
interface VaultSummary {
  fetchedAt: string;
  vaultValueUsd: number | null;
  totalMtmUsd: number | null;
  totalMaxPayoutUsd: number | null;
  availableLiquidityUsd: number | null;
  availableWithdrawalUsd: number | null;
  plpSupply: number | null;
  worstCasePayoutPct: number | null;
  risk: Risk | null;
  flows: FlowPoint[];
  apySeries: ApyPoint[];
  apy7d: number | null;
  netDepositsUsd: number | null;
  totalSuppliedUsd: number | null;
  totalWithdrawnUsd: number | null;
  totalHousePnlUsd: number | null;
}

const fmt$ = (n: number | null | undefined, dp = 0) =>
  n === null || n === undefined
    ? "—"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      });
const fmtPct = (n: number | null | undefined, dp = 1) =>
  n === null || n === undefined ? "—" : `${n.toFixed(dp)}%`;
const signed$ = (n: number | null | undefined, dp = 2) =>
  n === null || n === undefined
    ? "—"
    : `${n >= 0 ? "+" : "-"}$${fmt$(Math.abs(n), dp)}`;
const dateLabel = (tMs: number) =>
  new Date(tMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

function AxisLabels({ times }: { times: number[] }) {
  if (times.length < 2) return null;
  const middle = times[Math.floor(times.length / 2)]!;
  return (
    <div
      className="num mt-1 grid grid-cols-3 text-[10px]"
      style={{ color: "var(--ink-2)" }}
    >
      <span>{dateLabel(times[0]!)}</span>
      <span className="text-center">{dateLabel(middle)}</span>
      <span className="text-right">{dateLabel(times[times.length - 1]!)}</span>
    </div>
  );
}

function NumberCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div
      className="flex flex-col gap-1 rounded-[var(--radius-card)] border p-4"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <span className="text-xs" style={{ color: "var(--ink-2)" }}>
        {label}
      </span>
      <span className="num text-xl leading-tight">{value}</span>
      {sub && (
        <span className="text-xs" style={{ color: "var(--ink-2)" }}>
          {sub}
        </span>
      )}
    </div>
  );
}

function Sparkline({ flows }: { flows: FlowPoint[] }) {
  if (flows.length < 2) return null;
  const ys = flows.map((p) => p.sharePrice);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = max - min || 1;
  const pts = flows
    .map(
      (p, i) =>
        `${((i / (flows.length - 1)) * 100).toFixed(2)},${(22 - ((p.sharePrice - min) / span) * 20).toFixed(2)}`,
    )
    .join(" ");
  return (
    <div>
      <svg
        viewBox="0 0 100 24"
        className="h-6 w-full"
        preserveAspectRatio="none"
        aria-hidden
      >
        <polyline
          points={pts}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.5"
        />
      </svg>
      <AxisLabels times={flows.map((p) => p.tMs)} />
    </div>
  );
}

function ApySparkline({ points }: { points: ApyPoint[] }) {
  const valid = points.filter((p) => Number.isFinite(p.apy ?? NaN));
  if (valid.length < 2) return <div className="skeleton h-20" aria-hidden />;
  const ys = valid.map((p) => p.apy!);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = max - min || 1;
  const pts = valid
    .map(
      (p, i) =>
        `${((i / Math.max(1, valid.length - 1)) * 100).toFixed(2)},${(40 - (((p.apy ?? 0) - min) / span) * 34).toFixed(2)}`,
    )
    .join(" ");
  const zeroY =
    min < 0 && max > 0 ? 40 - ((0 - min) / span) * 34 : null;
  return (
    <div>
      <svg
        viewBox="0 0 100 44"
        className="h-24 w-full"
        preserveAspectRatio="none"
        aria-hidden
      >
        {zeroY !== null && (
          <line
            x1="0"
            y1={zeroY}
            x2="100"
            y2={zeroY}
            stroke="var(--border)"
            strokeWidth="1"
          />
        )}
        <polyline
          points={pts}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.8"
        />
      </svg>
      <AxisLabels times={valid.map((p) => p.tMs)} />
    </div>
  );
}

function ApyCard({ summary }: { summary: VaultSummary }) {
  const latest = summary.apySeries
    .slice()
    .reverse()
    .find((p) => p.apy !== null);
  return (
    <section
      className="flex flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">APY from PLP shares</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            Rolling 7d annualized return from share price, so deposits and
            withdrawals do not distort it.
          </p>
        </div>
        <span
          className="num text-2xl leading-tight"
          style={{
            color:
              (summary.apy7d ?? 0) >= 0 ? "var(--win)" : "var(--loss)",
          }}
        >
          {fmtPct(summary.apy7d)}
        </span>
      </div>
      <ApySparkline points={summary.apySeries} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
          <p className="text-xs" style={{ color: "var(--ink-2)" }}>
            House earned
          </p>
          <p className="num mt-1 text-sm">
            {signed$(summary.totalHousePnlUsd, 2)}
          </p>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            value - net deposits
          </p>
        </div>
        <div className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
          <p className="text-xs" style={{ color: "var(--ink-2)" }}>
            Net deposits
          </p>
          <p className="num mt-1 text-sm">
            ${fmt$(summary.netDepositsUsd, 2)}
          </p>
        </div>
        <div className="border-t pt-3" style={{ borderColor: "var(--border)" }}>
          <p className="text-xs" style={{ color: "var(--ink-2)" }}>
            Last APY point
          </p>
          <p className="num mt-1 text-sm">{latest ? fmtPct(latest.apy) : "—"}</p>
          {latest && (
            <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
              {new Date(latest.tMs).toLocaleTimeString("en-US")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function FlowsCard({ flows }: { flows: FlowPoint[] }) {
  const recent = flows.slice(-8).reverse();
  return (
    <section
      className="flex flex-col gap-2 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium">Pool track record</span>
        <span className="text-xs" style={{ color: "var(--ink-2)" }}>
          share price, all-time
        </span>
      </div>
      <Sparkline flows={flows} />
      <div className="flex flex-col gap-1">
        {recent.map((p, i) => {
          const prev = recent[i + 1];
          const delta = prev ? p.vaultValueUsd - prev.vaultValueUsd : null;
          return (
            <div
              key={p.tMs}
              className="flex items-center justify-between text-xs"
            >
              <span style={{ color: "var(--ink-2)" }}>
                {new Date(p.tMs).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}
              </span>
              <span className="num">{p.sharePrice.toFixed(6)}</span>
              <span
                className="num"
                style={{
                  color:
                    delta === null
                      ? "var(--ink-2)"
                      : delta >= 0
                        ? "var(--win)"
                        : "var(--loss)",
                }}
              >
                {delta === null
                  ? "·"
                  : `${delta >= 0 ? "+" : ""}${fmt$(delta, 0)}`}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function LpPanel({
  summary,
  onSettled,
}: {
  summary: VaultSummary;
  onSettled: () => void;
}) {
  const account = useCurrentAccount();
  const client = useSuiClient();
  const { mutateAsync: signTransaction } = useSignTransaction();
  const confirmTx = useTxConfirmation();
  const [mode, setMode] = useState<"supply" | "withdraw">("supply");
  const [amount, setAmount] = useState("10");
  const [shares, setShares] = useState<bigint>(0n);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastDigest, setLastDigest] = useState<string | null>(null);

  const reader = client as unknown as ChainReader;
  const sharePrice =
    summary.plpSupply && summary.vaultValueUsd
      ? summary.vaultValueUsd / summary.plpSupply
      : 1;

  const refreshShares = useCallback(() => {
    if (!account) {
      setShares(0n);
      return;
    }
    void plpBalance(reader, account.address)
      .then(setShares)
      .catch(() => {});
  }, [account, reader]);
  useEffect(refreshShares, [refreshShares]);

  if (!account) {
    return (
      <p className="text-center text-xs" style={{ color: "var(--ink-2)" }}>
        Sign in with Google to supply — no wallet, no gas needed.
      </p>
    );
  }

  const sharesNum = Number(shares) / 10 ** PLP_DECIMALS;
  const positionUsd = sharesNum * sharePrice;
  const amountNum = Number(amount) || 0;
  const valid =
    amountNum > 0 && (mode === "supply" || amountNum <= sharesNum + 1e-9);

  const submit = async () => {
    if (stage !== null || !valid) return;
    setError(null);
    setLastDigest(null);
    try {
      const sign = async ({ transaction }: { transaction: never }) => {
        const r = await signTransaction({
          transaction,
          chain: `sui:${SUI_NETWORK}`,
        });
        return { bytes: r.bytes, signature: r.signature };
      };
      const base = BigInt(Math.round(amountNum * 1e6));
      const digest =
        mode === "supply"
          ? await supplyLp({
              client: reader,
              sender: account.address,
              amount: base,
              sign: sign as never,
              onStage: setStage,
              confirm: confirmTx,
            })
          : await withdrawLp({
              client: reader,
              sender: account.address,
              shares: base,
              sign: sign as never,
              onStage: setStage,
              confirm: confirmTx,
            });
      setLastDigest(digest);
      setStage("Confirming…");
      // give the fullnode coin index a beat before re-reading balances
      await new Promise((r) => setTimeout(r, 1500));
      setStage(null);
      refreshShares();
      onSettled();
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
        <span className="font-medium">Your seat at the house</span>
        <span className="num text-xs" style={{ color: "var(--ink-2)" }}>
          {sharesNum > 0
            ? `${sharesNum.toFixed(2)} shares ≈ $${fmt$(positionUsd, 2)}`
            : "no shares yet"}
        </span>
      </div>

      <div className="flex gap-2">
        {(["supply", "withdraw"] as const).map((m) => (
          <button
            key={m}
            onClick={() => {
              setMode(m);
              setError(null);
            }}
            disabled={stage !== null}
            className="flex-1 rounded-[var(--radius-btn)] border px-3 py-2 text-sm capitalize"
            style={{
              borderColor: mode === m ? "var(--accent)" : "var(--border)",
              color: mode === m ? "var(--accent)" : "var(--ink-2)",
            }}
          >
            {m}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          disabled={stage !== null}
          className="num w-full rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
          style={{ borderColor: "var(--border)" }}
          aria-label={mode === "supply" ? "dUSDC amount" : "shares to withdraw"}
        />
        <span className="text-xs" style={{ color: "var(--ink-2)" }}>
          {mode === "supply" ? "dUSDC" : "shares"}
        </span>
        {mode === "withdraw" && sharesNum > 0 && (
          <button
            className="text-xs underline"
            style={{ color: "var(--ink-2)" }}
            disabled={stage !== null}
            onClick={() => setAmount(sharesNum.toFixed(6))}
          >
            max
          </button>
        )}
      </div>

      <p className="num text-xs" style={{ color: "var(--ink-2)" }}>
        {mode === "supply"
          ? `≈ ${(amountNum / sharePrice).toFixed(2)} shares at ${sharePrice.toFixed(6)}`
          : `≈ $${fmt$(amountNum * sharePrice, 2)} back at ${sharePrice.toFixed(6)}`}
      </p>

      {error && (
        <p className="text-xs" style={{ color: "var(--loss)" }}>
          {error}
        </p>
      )}
      {lastDigest && !stage && (
        <a
          className="num text-xs underline"
          style={{ color: "var(--win)" }}
          href={suivisionTxUrl(lastDigest)}
          target="_blank"
          rel="noreferrer"
        >
          done ✓ view transaction
        </a>
      )}

      <button
        onClick={submit}
        disabled={stage !== null || !valid}
        className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        {stage ??
          (mode === "supply"
            ? `Supply ${amountNum || 0} dUSDC`
            : `Withdraw ${amountNum || 0} shares`)}
      </button>
    </section>
  );
}

export default function LpPage() {
  const [s, setS] = useState<VaultSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API}/vault/summary`, { cache: "no-store" });
      if (!res.ok) throw new Error(`api ${res.status}`);
      setS((await res.json()) as VaultSummary);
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

  const risk = s?.risk ?? null;
  const stress = risk?.stress ?? null;
  const lossPct =
    risk?.lossProb !== undefined
      ? `${(risk.lossProb * 100).toFixed(risk.lossProb < 0.005 ? 1 : 0)}%`
      : "—";

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-5 py-8">
      <AppNav />

      <section>
        <p
          className="text-xs font-medium uppercase tracking-normal"
          style={{ color: "var(--ink-2)" }}
        >
          Be the House
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-serif)] text-3xl font-medium leading-tight">
          House Pool
        </h1>
        <p
          className="mt-2 max-w-2xl text-sm leading-5"
          style={{ color: "var(--ink-2)" }}
        >
          The vault is the counterparty to every bet. Supply dUSDC, own a share
          of the house&apos;s spread income, and carry the payout risk honestly.
        </p>
      </section>

      {err && (
        <div
          className="rounded-[var(--radius-card)] border px-4 py-3 text-sm"
          style={{
            background: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--ink-2)",
          }}
        >
          Data feed unreachable — numbers paused.
        </div>
      )}

      {!s ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="skeleton h-24" aria-hidden />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <NumberCard label="Pool value" value={`$${fmt$(s.vaultValueUsd)}`} />
          <NumberCard
            label="7d APY"
            value={fmtPct(s.apy7d)}
            sub="from PLP share price"
          />
          <NumberCard
            label="House earned"
            value={signed$(s.totalHousePnlUsd, 2)}
            sub="value minus net deposits"
          />
          <NumberCard
            label="Open bets could win"
            value={`$${fmt$(s.totalMaxPayoutUsd)}`}
            sub={
              s.worstCasePayoutPct !== null
                ? `${s.worstCasePayoutPct}% of the pool`
                : undefined
            }
          />
          <NumberCard
            label="Chance you're down in 7d"
            value={risk?.unavailable ? "…" : lossPct}
            sub={
              risk?.unavailable
                ? "accumulating history"
                : `replaying last ${risk?.sampleDays ?? "—"}d of real results`
            }
          />
          <NumberCard
            label="Withdrawable now"
            value={`$${fmt$(s.availableWithdrawalUsd)}`}
            sub="no lockup"
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          {s && <ApyCard summary={s} />}

          {s && <LpPanel summary={s} onSettled={() => void refresh()} />}

          {stress && (
            <section
              className="rounded-[var(--radius-card)] border p-5"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <h2 className="text-sm font-medium">Stress coverage</h2>
              <p
                className="mt-2 text-xs leading-5"
                style={{ color: "var(--ink-2)" }}
              >
                A ±{stress.nSigma}σ price shock (±
                {(stress.shockPct * 100).toFixed(1)}%) with the whole book
                against the house costs{" "}
                <span className="num">
                  ${fmt$(stress.worstCaseExtraLossUsd)}
                </span>
                . The pool still holds{" "}
                <span className="num">
                  ${fmt$(stress.vaultValueAfterWorstUsd)}
                </span>{" "}
                (<span className="num">{fmt$(stress.coverageRatio, 0)}x</span>{" "}
                covered).
              </p>
            </section>
          )}

          {s && s.flows.length > 0 && <FlowsCard flows={s.flows} />}
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <ActivityPanel title="Pool-side protocol activity" />
        </aside>
      </div>

      <footer
        className="mt-auto flex flex-col gap-2 pt-8 text-center text-xs"
        style={{ color: "var(--ink-2)" }}
      >
        <Link href="/status" className="underline">
          Evidence Console — live pricing, vault, and keeper proof →
        </Link>
        Every number independently re-priced from on-chain data
      </footer>
    </main>
  );
}
