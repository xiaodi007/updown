"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ConnectButton,
  useCurrentAccount,
  useSignTransaction,
  useSuiClient,
} from "@mysten/dapp-kit";
import { loadBets, placeBet, saveBet, type BetRecord, type MarketSide } from "@/lib/bet";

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

const fmt$ = (n: number | null, dp = 0) =>
  n === null
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtUnits = (base: string, dp = 2) => (Number(base) / 1e6).toFixed(dp);

function Countdown({ secondsLeft, total = 900 }: { secondsLeft: number; total?: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, secondsLeft / total));
  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");
  return (
    <div className="relative h-16 w-16">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--border)" strokeWidth="4" />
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
  return (
    <button
      disabled={disabled}
      onClick={onSelect}
      className="flex flex-1 flex-col items-stretch justify-start rounded-[var(--radius-card)] border p-5 text-left transition active:scale-[0.99] disabled:opacity-45"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      <div className="flex items-baseline justify-between">
        <span
          className="text-lg font-medium"
          style={{ color: isUp ? "var(--win)" : "var(--loss)" }}
        >
          {isUp ? "Up ↑" : "Down ↓"}
        </span>
        <span className="num text-2xl">{prob}%</span>
      </div>
      <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>
        market thinks {isUp ? "up" : "down"}
      </p>
      <div className="num mt-4 text-sm leading-6">
        Pay {fmtUnits(q.cost10)} → win back 10.00
        <br />
        net +{fmtUnits(q.win10)} · Max loss {fmtUnits(q.cost10)}
      </div>
      {q.expensive && (
        <p className="mt-2 text-xs" style={{ color: "var(--accent)" }}>
          quote {(q.deviationBps / 100).toFixed(1)}% above fair — maybe wait 30s
        </p>
      )}
    </button>
  );
}

function AccountCorner() {
  const account = useCurrentAccount();
  const [copied, setCopied] = useState(false);
  if (account) {
    return (
      <button
        className="num cursor-pointer rounded-full border px-3 py-1 text-xs transition active:scale-95"
        style={{
          borderColor: "var(--border)",
          color: copied ? "var(--win)" : "var(--ink-2)",
        }}
        title={`${account.address} — click to copy`}
        onClick={async () => {
          await navigator.clipboard.writeText(account.address);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "copied ✓" : `${account.address.slice(0, 6)}…${account.address.slice(-4)}`}
      </button>
    );
  }
  return <ConnectButton connectText="Sign in" />;
}

function PositionList({ bets }: { bets: BetRecord[] }) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  if (bets.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      {bets.slice(0, 4).map((b) => {
        const left = Math.max(0, Math.floor((b.expiryMs - Date.now()) / 1000));
        const live = left > 0;
        const href = b.digest.startsWith("position:")
          ? `https://suiscan.xyz/testnet/object/${b.managerId}`
          : `https://suiscan.xyz/testnet/tx/${b.digest}`;
        const status = live
          ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
          : b.status === "redeemed"
            ? "redeemed"
            : (b.status ?? "settling…");
        return (
          <a
            key={b.digest}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-[var(--radius-card)] border px-4 py-3 text-sm"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <span style={{ color: b.isUp ? "var(--win)" : "var(--loss)" }}>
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
            <span className="num" style={{ color: "var(--ink-2)" }}>
              {fmtUnits(b.cost)} → {fmtUnits(b.quantity)}
            </span>
            <span className="num text-xs" style={{ color: "var(--ink-2)" }}>
              {status}
            </span>
          </a>
        );
      })}
    </section>
  );
}

function positionKey(b: BetRecord) {
  return [b.oracleId, b.expiryMs, b.strikeUsd, b.isUp ? "up" : "down"].join(":");
}

function mergeDisplayBets(local: BetRecord[], chain: BetRecord[]) {
  const byPosition = new Map(local.map((b) => [positionKey(b), b]));
  for (const row of chain) {
    const prev = byPosition.get(positionKey(row));
    if (!prev || row.placedAt >= prev.placedAt) byPosition.set(positionKey(row), row);
  }
  return [...byPosition.values()].sort((a, b) => b.placedAt - a.placedAt);
}

async function loadChainBets(address: string): Promise<BetRecord[]> {
  const res = await fetch(`${API}/user/${address}/positions?fresh=1`);
  const json = (await res.json()) as BetRecord[] | { error?: string };
  if (!res.ok || !Array.isArray(json)) {
    const message = Array.isArray(json) ? `api ${res.status}` : (json.error ?? `api ${res.status}`);
    throw new Error(message);
  }
  return json;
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
  const [payout, setPayout] = useState<number>(10);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const q = side === "up" ? market.up : market.down;
  if (!account || !q) return null;
  const cost = q.askPrice * payout;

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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        client: client as any,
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
          const r = await signTransaction({ transaction, chain: "sui:testnet" });
          return { bytes: r.bytes, signature: r.signature };
        },
        onStage: setStage,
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
        disabled={stage !== null}
        className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        {stage ?? `Confirm · pay ~${cost.toFixed(2)} dUSDC`}
      </button>
    </section>
  );
}

export default function BetPage() {
  const [m, setM] = useState<Market | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const res = await fetch(`${API}/market/current`, { cache: "no-store" });
        if (!res.ok) throw new Error(`api ${res.status}`);
        const data = (await res.json()) as Market;
        if (live) {
          setM(data);
          setErr(null);
        }
      } catch (e) {
        if (live) setErr((e as Error).message);
      }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  const account = useCurrentAccount();
  const [selected, setSelected] = useState<"up" | "down" | null>(null);
  const [bets, setBets] = useState<BetRecord[]>([]);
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

  const disabled = !m || m.stale || m.secondsLeft < 60;

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-8">
      <header className="flex items-center justify-between">
        <h1 className="font-[family-name:var(--font-serif)] text-2xl font-medium">UpDown</h1>
        <AccountCorner />
      </header>

      <section
        className="flex items-center justify-between rounded-[var(--radius-card)] border p-5"
        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      >
        <div>
          <p className="text-sm" style={{ color: "var(--ink-2)" }}>
            BTC in {m ? Math.ceil(m.secondsLeft / 60) : "–"} min — above or below{" "}
            <span className="num">${m?.up ? fmt$(m.up.strikeUsd) : "—"}</span>?
          </p>
          <p className="num mt-1 text-3xl">${fmt$(m?.forwardUsd ?? null, 0)}</p>
          <p className="mt-1 text-xs" style={{ color: "var(--ink-2)" }}>
            {m?.ivAtm ? `vol ${(m.ivAtm * 100).toFixed(0)}%` : ""}
            {m?.quoteAgeMs != null && (
              <span className="ml-2 inline-flex items-center gap-1">
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full"
                  style={{ background: m.stale ? "var(--loss)" : "var(--win)" }}
                />
                verified on-chain {Math.round((m.quoteAgeMs ?? 0) / 1000)}s ago
              </span>
            )}
          </p>
        </div>
        {m && <Countdown secondsLeft={m.secondsLeft} />}
      </section>

      {(m?.stale || err) && (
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
            : "Price feed delayed — betting paused until fresh."}
        </div>
      )}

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

      {!account && m && (
        <p className="text-center text-xs" style={{ color: "var(--ink-2)" }}>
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

      <PositionList bets={bets} />

      <footer className="mt-auto pt-8 text-center text-xs" style={{ color: "var(--ink-2)" }}>
        Every number independently re-priced from on-chain data · Status →
      </footer>
    </main>
  );
}
