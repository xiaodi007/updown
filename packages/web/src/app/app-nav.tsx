"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AccountCorner } from "./account-corner";

const items = [
  { href: "/bet", label: "Bet" },
  { href: "/lp", label: "House" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/status", label: "Evidence" },
];

export function AppNav() {
  const pathname = usePathname();

  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-2">
        <Link
          href="/"
          className="font-[family-name:var(--font-serif)] text-2xl font-medium"
        >
          UpDown
        </Link>
        <nav className="flex flex-wrap gap-1" aria-label="Primary">
          {items.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-full border px-3 py-1 text-xs transition"
                style={{
                  background: active ? "var(--ink)" : "transparent",
                  borderColor: active ? "var(--ink)" : "var(--border)",
                  color: active ? "var(--bg)" : "var(--ink-2)",
                }}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <AccountCorner />
    </header>
  );
}
