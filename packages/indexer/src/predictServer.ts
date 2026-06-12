import { config } from "./config.js";

async function getJson<T>(path: string, retries = 2): Promise<T> {
  const url = `${config.predictServer}${path}`;
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.httpTimeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
      return (await res.json()) as T;
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
}

// Field names follow the live API (snake_case), observed 2026-06-12.
export interface ServerOracle {
  predict_id: string;
  oracle_id: string;
  oracle_cap_id?: string;
  underlying_asset: string;
  expiry: number;
  min_strike?: number | string;
  tick_size?: number | string;
  status: string;
  activated_at?: number | null;
  settlement_price?: number | string | null;
  settled_at?: number | null;
  created_checkpoint?: number | null;
  [k: string]: unknown;
}

export const predictServer = {
  status: () => getJson<Record<string, unknown>>("/status"),
  oraclesForPredict: (predictId: string) =>
    getJson<ServerOracle[]>(`/predicts/${predictId}/oracles`),
  sviLatest: (oracleId: string) =>
    getJson<Record<string, unknown>>(`/oracles/${oracleId}/svi/latest`),
  pricesLatest: (oracleId: string) =>
    getJson<Record<string, unknown>>(`/oracles/${oracleId}/prices/latest`),
  vaultSummary: (predictId: string) =>
    getJson<Record<string, unknown>>(`/predicts/${predictId}/vault/summary`),
};
