"use client";

import { useEffect, useState } from "react";
import { ConnectButton, useCurrentAccount } from "@mysten/dapp-kit";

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
}: {
  side: "up" | "down";
  q: SideQuote | null;
  disabled: boolean;
}) {
  const isUp = side === "up";
  if (!q) return <div className="skeleton h-44 flex-1" aria-hidden />;
  const prob = Math.round(q.askPrice * 100);
  return (
    <button
      disabled={disabled}
      onClick={() => console.log(`bet ${side} — signing flow lands D4`)}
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
        <BetButton side="up" q={m?.up ?? null} disabled={disabled} />
        <BetButton side="down" q={m?.down ?? null} disabled={disabled} />
      </section>

      <footer className="mt-auto pt-8 text-center text-xs" style={{ color: "var(--ink-2)" }}>
        Every number independently re-priced from on-chain data · Status →
      </footer>
    </main>
  );
}
