"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { TxConfirmDetails } from "@/lib/sponsor";

type Resolver = (value: boolean) => void;
type ConfirmFn = (details: TxConfirmDetails) => Promise<boolean>;

const TxConfirmationContext = createContext<ConfirmFn | null>(null);

export function TxConfirmationProvider({ children }: { children: ReactNode }) {
  const [details, setDetails] = useState<TxConfirmDetails | null>(null);
  const resolver = useRef<Resolver | null>(null);

  const close = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setDetails(null);
  }, []);

  const confirm = useCallback<ConfirmFn>(
    async (next) =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setDetails(next);
      }),
    [],
  );

  const value = useMemo(() => confirm, [confirm]);

  return (
    <TxConfirmationContext.Provider value={value}>
      {children}
      {details && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-4 py-5 sm:items-center">
          <section
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-[var(--radius-card)] border p-5 shadow-2xl"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-medium">{details.title}</h2>
                <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>
                  {details.action}
                </p>
              </div>
              <button
                aria-label="Close"
                className="rounded-full border px-2 py-1 text-xs"
                style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
                onClick={() => close(false)}
              >
                x
              </button>
            </div>

            <div className="mt-4 divide-y" style={{ borderColor: "var(--border)" }}>
              {details.rows.map((row) => (
                <div
                  key={`${row.label}:${row.value}`}
                  className="flex items-center justify-between gap-4 py-2 text-sm"
                >
                  <span style={{ color: "var(--ink-2)" }}>{row.label}</span>
                  <span className="num min-w-0 truncate text-right">{row.value}</span>
                </div>
              ))}
            </div>

            {details.warning && (
              <p className="mt-3 text-xs leading-5" style={{ color: "var(--loss)" }}>
                {details.warning}
              </p>
            )}

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                className="rounded-[var(--radius-btn)] border px-4 py-3 text-sm font-medium"
                style={{ borderColor: "var(--border)", color: "var(--ink-2)" }}
                onClick={() => close(false)}
              >
                Cancel
              </button>
              <button
                className="rounded-[var(--radius-btn)] px-4 py-3 text-sm font-medium"
                style={{ background: "var(--accent)", color: "#fff" }}
                onClick={() => close(true)}
              >
                Continue
              </button>
            </div>
          </section>
        </div>
      )}
    </TxConfirmationContext.Provider>
  );
}

export function useTxConfirmation() {
  const confirm = useContext(TxConfirmationContext);
  if (!confirm) throw new Error("TxConfirmationProvider missing");
  return confirm;
}
