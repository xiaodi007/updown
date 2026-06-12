import "dotenv/config";

function env(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export const config = {
  predictServer: env("PREDICT_SERVER", "https://predict-server.testnet.mystenlabs.com"),
  predictId: env(
    "PREDICT_OBJECT",
    "0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a",
  ),
  // sync cadence (ms)
  fastIntervalMs: Number(env("SYNC_FAST_MS", "20000")), // svi + vault
  slowIntervalMs: Number(env("SYNC_SLOW_MS", "60000")), // oracle list
  // how many most-recent active oracles to track svi for
  sviTrackCount: Number(env("SVI_TRACK_COUNT", "6")),
  // engine-vs-protocol reconciliation cadence
  auditIntervalMs: Number(env("AUDIT_INTERVAL_MS", "30000")),
  httpTimeoutMs: Number(env("HTTP_TIMEOUT_MS", "15000")),
};
