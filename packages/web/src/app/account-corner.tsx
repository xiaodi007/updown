"use client";

import { useState } from "react";
import { ConnectButton, useCurrentAccount } from "@mysten/dapp-kit";

/** Header account chip: zkLogin connect button, or click-to-copy address. */
export function AccountCorner() {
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
