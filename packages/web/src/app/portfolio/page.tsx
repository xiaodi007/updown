"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useCurrentAccount,
  useSignTransaction,
  useSuiClient,
} from "@mysten/dapp-kit";
import { AppNav } from "../app-nav";
import {
  DUSDC_DECIMALS,
  SUI_NETWORK,
  suiscanObjectUrl,
  suivisionTxUrl,
} from "@/lib/chain";
import {
  formatUnits,
  parseUnits,
  shortAddress,
  withdrawManagerDusdc,
  type WalletReader,
} from "@/lib/wallet";
import { useTxConfirmation } from "../tx-confirmation";
import { HoverLineChart, type HoverLinePoint } from "../hover-charts";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface ManagerBalanceRow {
  managerId: string;
  balance: string;
}

interface PortfolioRow {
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

interface LpPositionSummary {
  shares: number;
  sharesUsd: number | null;
  sharePrice: number | null;
  costBasisUsd: number | null;
  appreciationUsd: number | null;
  appreciationPct: number | null;
}

interface EarningsCurvePoint {
  tMs: number;
  totalPnlUsd: number;
  realizedBetPnlUsd: number;
  housePnlUsd: number | null;
  houseValueUsd: number | null;
  houseCostBasisUsd: number | null;
}

interface PortfolioSummary {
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

const money = (n: number | null | undefined, dp = 2) =>
  n === null || n === undefined
    ? "-"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      });

function signedMoney(n: number) {
  return `${n >= 0 ? "+" : "-"}${money(Math.abs(n), 2)}`;
}

function signedMaybe(n: number | null | undefined) {
  return n === null || n === undefined ? "-" : signedMoney(n);
}

const pnlTone = (n: number | null | undefined) =>
  n === null || n === undefined ? "neutral" : n >= 0 ? "good" : "bad";

function StatCard({
  label,
  value,
  tone = "neutral",
  detail,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "bad";
  detail?: string;
}) {
  const color =
    tone === "good"
      ? "var(--win)"
      : tone === "bad"
        ? "var(--loss)"
        : "var(--ink)";
  return (
    <div
      className="rounded-[var(--radius-card)] border p-4"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <p className="text-xs" style={{ color: "var(--ink-2)" }}>
        {label}
      </p>
      <p className="num mt-2 text-2xl leading-tight" style={{ color }}>
        {value}
      </p>
      {detail && (
        <p className="mt-2 text-xs" style={{ color: "var(--ink-2)" }}>
          {detail}
        </p>
      )}
    </div>
  );
}

function TotalReturnCard({ portfolio }: { portfolio: PortfolioSummary }) {
  const curve = portfolio.earningsCurve ?? [];
  const latest = curve.at(-1);
  const latestTotal =
    latest?.totalPnlUsd ??
    portfolio.realizedPnlUsd +
      (portfolio.lpPosition.appreciationUsd ?? 0);
  const points: HoverLinePoint[] = curve.map((p) => ({
    tMs: p.tMs,
    value: p.totalPnlUsd,
    details: [
      {
        label: "Total",
        value: `${signedMoney(p.totalPnlUsd)} dUSDC`,
        tone: pnlTone(p.totalPnlUsd),
      },
      {
        label: "Bets",
        value: `${signedMoney(p.realizedBetPnlUsd)} dUSDC`,
        tone: pnlTone(p.realizedBetPnlUsd),
      },
      {
        label: "House",
        value:
          p.housePnlUsd === null
            ? "Unavailable"
            : `${signedMoney(p.housePnlUsd)} dUSDC`,
        tone: pnlTone(p.housePnlUsd),
      },
      {
        label: "House value",
        value:
          p.houseValueUsd === null
            ? "-"
            : `${money(p.houseValueUsd, 2)} dUSDC`,
      },
      {
        label: "Cost basis",
        value:
          p.houseCostBasisUsd === null
            ? "-"
            : `${money(p.houseCostBasisUsd, 2)} dUSDC`,
      },
    ],
  }));
  return (
    <section
      className="flex flex-col gap-4 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Total return</h2>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            Redeemed bets plus House PLP value against cost basis.
          </p>
        </div>
        <span
          className="num text-2xl leading-tight"
          style={{
            color: latestTotal >= 0 ? "var(--win)" : "var(--loss)",
          }}
        >
          {signedMoney(latestTotal)} dUSDC
        </span>
      </div>
      <HoverLineChart
        points={points}
        formatValue={(value) => `${signedMoney(value)} dUSDC`}
        tone={latestTotal >= 0 ? "var(--win)" : "var(--loss)"}
        ariaLabel="Total portfolio return"
      />
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs"
        style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
      >
        <span>Open bets enter only after redemption.</span>
        <span className="num">
          {portfolio.earningsCurveIncludesHouse
            ? "House included"
            : "House history unavailable"}
        </span>
      </div>
    </section>
  );
}

function WithdrawPanel({
  portfolio,
  onDone,
}: {
  portfolio: PortfolioSummary;
  onDone: () => void;
}) {
  const account = useCurrentAccount();
  const client = useSuiClient();
  const { mutateAsync: signTransaction } = useSignTransaction();
  const confirm = useTxConfirmation();
  const [managerId, setManagerId] = useState(portfolio.withdrawManagerId ?? "");
  const [amount, setAmount] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [digest, setDigest] = useState<string | null>(null);
  const reader = client as unknown as WalletReader;

  useEffect(() => {
    setManagerId(
      portfolio.withdrawManagerId ??
        portfolio.managerBalances[0]?.managerId ??
        "",
    );
  }, [portfolio.withdrawManagerId, portfolio.managerBalances]);

  const selected =
    portfolio.managerBalances.find((row) => row.managerId === managerId) ??
    portfolio.managerBalances[0] ??
    null;
  const selectedBalance = BigInt(selected?.balance ?? "0");
  const busy = stage !== null;

  const submit = async () => {
    if (!account || !selected || busy) return;
    setStage("Withdrawing...");
    setError(null);
    setDigest(null);
    try {
      const base = parseUnits(amount, DUSDC_DECIMALS);
      if (base <= 0n) throw new Error("enter an amount");
      if (base > selectedBalance)
        throw new Error("amount exceeds this manager");
      const tx = await withdrawManagerDusdc({
        client: reader,
        sender: account.address,
        managerId: selected.managerId,
        amount: base,
        sign: async ({ transaction }) => {
          const r = await signTransaction({
            transaction,
            chain: `sui:${SUI_NETWORK}`,
          });
          return { bytes: r.bytes, signature: r.signature };
        },
        confirm,
      });
      setDigest(tx);
      setAmount("");
      await new Promise((r) => setTimeout(r, 1200));
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStage(null);
    }
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div>
        <h2 className="text-sm font-medium">Withdraw app balance</h2>
        <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
          Winnings settle into PredictManager balance before you move them back
          to the wallet.
        </p>
      </div>

      {portfolio.managerBalances.length > 0 && (
        <div className="grid gap-2">
          {portfolio.managerBalances.map((row) => {
            const active = row.managerId === selected?.managerId;
            const balance = formatUnits(row.balance, DUSDC_DECIMALS, 2);
            return (
              <button
                key={row.managerId}
                type="button"
                onClick={() => setManagerId(row.managerId)}
                disabled={busy}
                className="rounded-[var(--radius-btn)] border p-3 text-left transition hover:-translate-y-0.5 disabled:opacity-60 disabled:hover:translate-y-0"
                style={{
                  background: active
                    ? "rgba(217, 119, 87, 0.10)"
                    : "transparent",
                  borderColor: active ? "var(--accent)" : "var(--border)",
                }}
              >
                <span className="flex items-center justify-between gap-3">
                  <span>
                    <span className="block text-[11px]" style={{ color: "var(--ink-2)" }}>
                      Manager
                    </span>
                    <span className="num mt-1 block text-sm">
                      {shortAddress(row.managerId)}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block text-[11px]" style={{ color: "var(--ink-2)" }}>
                      Balance
                    </span>
                    <span className="num mt-1 block text-sm">
                      {balance} dUSDC
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 text-xs">
        <span style={{ color: "var(--ink-2)" }}>Selected balance</span>
        <span className="num">
          {formatUnits(selected?.balance ?? "0", DUSDC_DECIMALS, 2)} dUSDC
        </span>
      </div>

      <div className="flex gap-2">
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          className="num min-w-0 flex-1 rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
          style={{ borderColor: "var(--border)" }}
          placeholder="0.00"
          disabled={busy || selectedBalance === 0n}
        />
        <button
          className="rounded-[var(--radius-btn)] border px-3 py-2 text-xs"
          style={{ borderColor: "var(--border)" }}
          disabled={busy || selectedBalance === 0n}
          onClick={() =>
            setAmount(formatUnits(selectedBalance, DUSDC_DECIMALS, 6))
          }
        >
          Max
        </button>
      </div>

      {error && (
        <p className="text-xs" style={{ color: "var(--loss)" }}>
          {error}
        </p>
      )}
      {digest && (
        <a
          className="num text-xs underline"
          href={suivisionTxUrl(digest)}
          target="_blank"
          rel="noreferrer"
          style={{ color: "var(--win)" }}
        >
          done - view transaction
        </a>
      )}

      <button
        onClick={submit}
        disabled={busy || selectedBalance === 0n || !amount}
        className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        {stage ?? "Withdraw dUSDC"}
      </button>
    </section>
  );
}

function PositionGroup({
  title,
  rows,
}: {
  title: string;
  rows: PortfolioRow[];
}) {
  const emptyCopy =
    title === "Open"
      ? "No active bets right now; expired unpaid bets appear under Settling."
      : title === "Settling"
        ? "No expired unpaid bets waiting for settlement."
        : "No paid positions yet.";

  return (
    <section
      className="rounded-[var(--radius-card)] border p-5"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{title}</h2>
        <span className="num text-xs" style={{ color: "var(--ink-2)" }}>
          {rows.length}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm" style={{ color: "var(--ink-2)" }}>
          {emptyCopy}
        </p>
      ) : (
        <div className="mt-3 max-h-96 overflow-y-auto">
          {rows.map((row, i) => {
            const pnl = row.realizedPnlUsd;
            return (
              <a
                key={`${row.managerId}:${row.oracleId}:${row.side}:${row.strikeUsd}:${row.status}`}
                href={suiscanObjectUrl(row.managerId)}
                target="_blank"
                rel="noreferrer"
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-3 text-sm"
                style={{
                  borderTop: i === 0 ? "none" : "1px solid var(--border)",
                }}
              >
                <span className="min-w-0">
                  <span
                    className="block font-medium"
                    style={{
                      color: row.side === "UP" ? "var(--win)" : "var(--loss)",
                    }}
                  >
                    {row.side} ${money(row.strikeUsd, 0)}
                  </span>
                  <span
                    className="num mt-1 block truncate text-xs"
                    style={{ color: "var(--ink-2)" }}
                  >
                    paid {money(row.costUsd, 2)} · can win{" "}
                    {money(row.openQuantityUsd || row.quantityUsd, 2)}
                  </span>
                </span>
                <span
                  className="num self-center text-right text-xs"
                  style={{
                    color:
                      pnl === null
                        ? "var(--ink-2)"
                        : pnl >= 0
                          ? "var(--win)"
                          : "var(--loss)",
                  }}
                >
                  {pnl === null ? row.status : signedMoney(pnl)}
                </span>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function PortfolioPage() {
  const account = useCurrentAccount();
  const [portfolio, setPortfolio] = useState<PortfolioSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!account) {
      setPortfolio(null);
      return;
    }
    try {
      const res = await fetch(
        `${API}/user/${account.address}/portfolio?fresh=1`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as PortfolioSummary | { error?: string };
      if (!res.ok)
        throw new Error(
          "error" in json && json.error ? json.error : `api ${res.status}`,
        );
      setPortfolio(json as PortfolioSummary);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [account]);

  useEffect(() => {
    void refresh();
    if (!account) return;
    const id = setInterval(refresh, 15_000);
    return () => clearInterval(id);
  }, [account, refresh]);

  const groups = useMemo(() => {
    const rows = portfolio?.positions ?? [];
    return {
      open: rows.filter((row) => row.status === "open"),
      settling: rows.filter((row) => row.status === "settling"),
      redeemed: rows.filter((row) => row.status === "redeemed"),
    };
  }, [portfolio]);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-5 py-8">
      <AppNav />

      <section>
        <p
          className="text-xs font-medium uppercase tracking-normal"
          style={{ color: "var(--ink-2)" }}
        >
          Portfolio
        </p>
        <h1 className="mt-2 font-[family-name:var(--font-serif)] text-3xl font-medium leading-tight">
          Realized PnL first, open risk separate.
        </h1>
        <p
          className="mt-2 max-w-2xl text-sm leading-5"
          style={{ color: "var(--ink-2)" }}
        >
          Settled wins and losses drive the headline number. Open bets stay in
          at-risk and can-win buckets until redemption.
        </p>
      </section>

      {!account && (
        <section
          className="rounded-[var(--radius-card)] border p-5 text-sm"
          style={{ background: "var(--surface)", borderColor: "var(--border)" }}
        >
          Sign in from the top-right account control to load your portfolio.
        </section>
      )}

      {err && (
        <section
          className="rounded-[var(--radius-card)] border p-4 text-sm"
          style={{
            background: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--loss)",
          }}
        >
          Portfolio API unreachable: {err}
        </section>
      )}

      {account && !portfolio && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-28" aria-hidden />
          ))}
        </div>
      )}

      {portfolio && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Realized PnL"
              value={`${signedMoney(portfolio.realizedPnlUsd)} dUSDC`}
              tone={portfolio.realizedPnlUsd >= 0 ? "good" : "bad"}
              detail={`${portfolio.settledCount} settled position${
                portfolio.settledCount === 1 ? "" : "s"
              }`}
            />
            <StatCard
              label="App balance"
              value={`${money(portfolio.appBalanceUsd, 2)} dUSDC`}
              detail="Withdrawable from PredictManager"
            />
            <StatCard
              label="House stake"
              value={`${money(portfolio.lpPosition.sharesUsd, 2)} dUSDC`}
              detail={`${portfolio.lpPosition.shares.toFixed(2)} PLP shares`}
            />
            <StatCard
              label="House gain"
              value={`${signedMaybe(portfolio.lpPosition.appreciationUsd)} dUSDC`}
              tone={
                portfolio.lpPosition.appreciationUsd === null
                  ? "neutral"
                  : portfolio.lpPosition.appreciationUsd >= 0
                    ? "good"
                    : "bad"
              }
              detail={
                portfolio.lpPosition.appreciationUsd === null
                  ? "Cost basis unavailable"
                  : "PLP value minus cost basis"
              }
            />
            <StatCard
              label="Open at risk"
              value={`${money(portfolio.openAtRiskUsd, 2)} dUSDC`}
              tone={portfolio.openAtRiskUsd > 0 ? "bad" : "neutral"}
              detail={`${portfolio.openCount} open position${
                portfolio.openCount === 1 ? "" : "s"
              }`}
            />
            <StatCard
              label="Can still win"
              value={`${money(portfolio.openCanWinUsd, 2)} dUSDC`}
              tone={portfolio.openCanWinUsd > 0 ? "good" : "neutral"}
              detail="Open payout not marked to model value"
            />
          </div>

          <TotalReturnCard portfolio={portfolio} />

          <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            <WithdrawPanel
              portfolio={portfolio}
              onDone={() => void refresh()}
            />
            <section
              className="rounded-[var(--radius-card)] border p-5"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-medium">Manager coverage</h2>
                  <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
                    {portfolio.managerIds.length} manager
                    {portfolio.managerIds.length === 1 ? "" : "s"} scanned for
                    positions and app balance.
                  </p>
                </div>
                <span className="num text-xs" style={{ color: "var(--ink-2)" }}>
                  {new Date(portfolio.generatedAt).toLocaleTimeString("en-US", {
                    hour12: false,
                  })}
                </span>
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {portfolio.managerBalances.length === 0 ? (
                  <p className="text-sm" style={{ color: "var(--ink-2)" }}>
                    No PredictManager found yet.
                  </p>
                ) : (
                  portfolio.managerBalances.map((row) => (
                    <a
                      key={row.managerId}
                      href={suiscanObjectUrl(row.managerId)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-[var(--radius-btn)] border p-3 text-xs"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <span className="num block">
                        {shortAddress(row.managerId)}
                      </span>
                      <span
                        className="num mt-1 block"
                        style={{ color: "var(--ink-2)" }}
                      >
                        {formatUnits(row.balance, DUSDC_DECIMALS, 2)} dUSDC
                      </span>
                    </a>
                  ))
                )}
              </div>
            </section>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <PositionGroup title="Open" rows={groups.open} />
            <PositionGroup title="Settling" rows={groups.settling} />
            <PositionGroup title="Redeemed" rows={groups.redeemed} />
          </div>
        </>
      )}

      <footer
        className="mt-auto pt-8 text-center text-xs"
        style={{ color: "var(--ink-2)" }}
      >
        Every number independently re-priced from on-chain data.
      </footer>
    </main>
  );
}
