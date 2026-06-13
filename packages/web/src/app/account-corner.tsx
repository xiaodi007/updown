"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ConnectButton,
  useCurrentAccount,
  useSignTransaction,
  useSuiClient,
} from "@mysten/dapp-kit";
import {
  DUSDC_DECIMALS,
  SUI_NETWORK,
  suiscanTxUrl,
  suivisionTxUrl,
} from "@/lib/chain";
import type { ChainReader } from "@/lib/sponsor";
import {
  formatUnits,
  loadWalletAssets,
  parseUnits,
  requestFaucet,
  shortAddress,
  transferCoin,
  validAddress,
  walletExplorerUrl,
  withdrawManagerDusdc,
  type WalletReader,
  type WalletAsset,
} from "@/lib/wallet";
import { useTxConfirmation } from "./tx-confirmation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

interface UserContext {
  managerId: string | null;
  managerBalance: string;
}

function fmtAppBalance(base: string | null) {
  return formatUnits(base ?? "0", DUSDC_DECIMALS, 2);
}

/** Header account chip: zkLogin connect button plus a wallet drawer. */
export function AccountCorner() {
  const account = useCurrentAccount();
  const client = useSuiClient();
  const { mutateAsync: signTransaction } = useSignTransaction();
  const confirm = useTxConfirmation();
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [ctx, setCtx] = useState<UserContext | null>(null);
  const [assets, setAssets] = useState<WalletAsset[]>([]);
  const [selectedType, setSelectedType] = useState("");
  const [claimAmount, setClaimAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastDigest, setLastDigest] = useState<string | null>(null);
  const address = account?.address;
  const reader = client as unknown as WalletReader;

  const selectedAsset = useMemo(
    () => assets.find((asset) => asset.coinType === selectedType) ?? assets[0],
    [assets, selectedType],
  );

  const refresh = useCallback(async () => {
    if (!address) {
      setCtx(null);
      setAssets([]);
      return;
    }
    const [context, walletAssets] = await Promise.all([
      fetch(`${API}/user/${address}/context?fresh=1`, {
        cache: "no-store",
      }).then(async (res) => {
        const json = (await res.json()) as UserContext & { error?: string };
        if (!res.ok) throw new Error(json.error ?? `api ${res.status}`);
        return json;
      }),
      loadWalletAssets(reader, address),
    ]);
    setCtx(context);
    setAssets(walletAssets);
    setSelectedType((prev) =>
      prev && walletAssets.some((asset) => asset.coinType === prev)
        ? prev
        : (walletAssets[0]?.coinType ?? ""),
    );
  }, [address, client]);

  useEffect(() => {
    void refresh().catch(() => {});
    if (!address) return;
    const id = setInterval(() => {
      void refresh().catch(() => {});
    }, 15_000);
    return () => clearInterval(id);
  }, [address, refresh]);

  const sign = useCallback(
    async ({ transaction }: { transaction: never }) => {
      const r = await signTransaction({ transaction, chain: `sui:${SUI_NETWORK}` });
      return { bytes: r.bytes, signature: r.signature };
    },
    [signTransaction],
  );

  if (!account || !address) return <ConnectButton connectText="Sign in" />;

  const busy = stage !== null;
  const managerBalance = BigInt(ctx?.managerBalance ?? "0");
  const claimAll = () => setClaimAmount(formatUnits(managerBalance, DUSDC_DECIMALS, 6));

  const run = async (label: string, work: () => Promise<string>) => {
    if (busy) return;
    setStage(label);
    setError(null);
    setLastDigest(null);
    try {
      const digest = await work();
      setLastDigest(digest);
      setClaimAmount("");
      setTransferAmount("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStage(null);
    }
  };

  const submitClaim = () =>
    run("Withdrawing…", async () => {
      if (!ctx?.managerId) throw new Error("manager not found");
      const amount = parseUnits(claimAmount, DUSDC_DECIMALS);
      if (amount > managerBalance) throw new Error("amount exceeds app balance");
      return withdrawManagerDusdc({
        client: reader,
        sender: address,
        managerId: ctx.managerId,
        amount,
        sign: sign as never,
        confirm,
      });
    });

  const submitTransfer = () =>
    run("Sending…", async () => {
      if (!selectedAsset) throw new Error("select an asset");
      if (!validAddress(recipient)) throw new Error("bad recipient");
      const amount = parseUnits(transferAmount, selectedAsset.decimals);
      if (amount > BigInt(selectedAsset.balance)) throw new Error("amount exceeds balance");
      return transferCoin({
        client: reader,
        sender: address,
        recipient,
        asset: selectedAsset,
        amount,
        sign: sign as never,
        confirm,
      });
    });

  const submitFaucet = () =>
    run("Requesting faucet…", async () => {
      const { digest } = await requestFaucet(address, confirm);
      return digest;
    });

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          className="num rounded-full border px-3 py-1 text-xs"
          style={{ borderColor: "var(--border)", color: "var(--ink)" }}
          title="PredictManager app balance"
          onClick={() => setOpen(true)}
        >
          {fmtAppBalance(ctx?.managerBalance ?? null)} dUSDC
        </button>
        <button
          className="num cursor-pointer rounded-full border px-3 py-1 text-xs transition active:scale-95"
          style={{
            borderColor: "var(--border)",
            color: copied ? "var(--win)" : "var(--ink-2)",
          }}
          title={`${address} — click to copy`}
          onClick={async () => {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          onDoubleClick={() => setOpen(true)}
        >
          {copied ? "copied" : shortAddress(address)}
        </button>
        <button
          className="rounded-full border px-3 py-1 text-xs"
          style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
          onClick={() => setOpen(true)}
        >
          Wallet
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/25">
          <aside
            className="flex h-full w-full max-w-md flex-col gap-5 overflow-y-auto border-l p-5"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-medium">Wallet</h2>
                <p className="num mt-1 truncate text-xs" style={{ color: "var(--ink-2)" }}>
                  {address}
                </p>
              </div>
              <button
                aria-label="Close wallet"
                className="rounded-full border px-2 py-1 text-xs"
                style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
                onClick={() => setOpen(false)}
              >
                x
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                className="rounded-[var(--radius-btn)] border px-3 py-2 text-xs"
                style={{ borderColor: "var(--border)" }}
                onClick={async () => {
                  await navigator.clipboard.writeText(address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                Copy
              </button>
              <a
                className="rounded-[var(--radius-btn)] border px-3 py-2 text-center text-xs"
                style={{ borderColor: "var(--border)" }}
                href={walletExplorerUrl(address)}
                target="_blank"
                rel="noreferrer"
              >
                Explorer
              </a>
              <button
                className="rounded-[var(--radius-btn)] border px-3 py-2 text-xs"
                style={{ borderColor: "var(--border)" }}
                onClick={() => void refresh().catch((e) => setError((e as Error).message))}
              >
                Refresh
              </button>
            </div>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium">Assets</h3>
                <button
                  className="text-xs underline"
                  style={{ color: "var(--ink-2)" }}
                  disabled={busy}
                  onClick={submitFaucet}
                >
                  Faucet
                </button>
              </div>
              <div className="divide-y rounded-[var(--radius-card)] border" style={{ borderColor: "var(--border)" }}>
                {assets.length === 0 ? (
                  <p className="p-3 text-xs" style={{ color: "var(--ink-2)" }}>
                    No wallet assets found.
                  </p>
                ) : (
                  assets.map((asset) => (
                    <button
                      key={asset.coinType}
                      className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-3 px-3 py-2 text-left text-sm"
                      onClick={() => setSelectedType(asset.coinType)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{asset.symbol}</span>
                        <span className="block truncate text-xs" style={{ color: "var(--ink-2)" }}>
                          {asset.name}
                        </span>
                      </span>
                      <span className="num self-center">
                        {formatUnits(asset.balance, asset.decimals, 4)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-medium">Withdraw PnL</h3>
              <div className="flex items-center justify-between gap-3 text-xs" style={{ color: "var(--ink-2)" }}>
                <span>App balance</span>
                <span className="num">{fmtAppBalance(ctx?.managerBalance ?? null)} dUSDC</span>
              </div>
              <div className="flex gap-2">
                <input
                  inputMode="decimal"
                  value={claimAmount}
                  onChange={(e) => setClaimAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  className="num min-w-0 flex-1 rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
                  style={{ borderColor: "var(--border)" }}
                  placeholder="0.00"
                  disabled={busy || managerBalance === 0n}
                />
                <button
                  className="rounded-[var(--radius-btn)] border px-3 py-2 text-xs"
                  style={{ borderColor: "var(--border)" }}
                  disabled={busy || managerBalance === 0n}
                  onClick={claimAll}
                >
                  Max
                </button>
              </div>
              <button
                className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
                style={{ background: "var(--accent)", color: "#fff" }}
                disabled={busy || managerBalance === 0n || !claimAmount}
                onClick={submitClaim}
              >
                Withdraw dUSDC
              </button>
            </section>

            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-medium">Transfer</h3>
              <select
                value={selectedAsset?.coinType ?? ""}
                onChange={(e) => setSelectedType(e.target.value)}
                className="rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--border)" }}
                disabled={busy || assets.length === 0}
              >
                {assets.map((asset) => (
                  <option key={asset.coinType} value={asset.coinType}>
                    {asset.symbol} · {formatUnits(asset.balance, asset.decimals, 4)}
                  </option>
                ))}
              </select>
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value.trim())}
                className="num rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
                style={{ borderColor: validAddress(recipient) || !recipient ? "var(--border)" : "var(--loss)" }}
                placeholder="0x recipient"
                disabled={busy}
              />
              <input
                inputMode="decimal"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                className="num rounded-[var(--radius-btn)] border bg-transparent px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--border)" }}
                placeholder="0.00"
                disabled={busy || !selectedAsset}
              />
              <button
                className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium disabled:opacity-60"
                style={{ background: "var(--accent)", color: "#fff" }}
                disabled={busy || !selectedAsset || !recipient || !transferAmount}
                onClick={submitTransfer}
              >
                Send
              </button>
            </section>

            {stage && (
              <p className="text-sm" style={{ color: "var(--ink-2)" }}>
                {stage}
              </p>
            )}
            {error && (
              <p className="text-xs" style={{ color: "var(--loss)" }}>
                {error}
              </p>
            )}
            {lastDigest && (
              <div className="flex flex-wrap gap-3 text-xs">
                <a
                  className="num underline"
                  style={{ color: "var(--win)" }}
                  href={suivisionTxUrl(lastDigest)}
                  target="_blank"
                  rel="noreferrer"
                >
                  SuiVision {shortAddress(lastDigest)}
                </a>
                <a
                  className="num underline"
                  style={{ color: "var(--ink-2)" }}
                  href={suiscanTxUrl(lastDigest)}
                  target="_blank"
                  rel="noreferrer"
                >
                  SuiScan
                </a>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
