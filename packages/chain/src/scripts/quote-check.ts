import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { binaryFairPrice, decodeSviEvent, impliedVol, FLOAT_SCALING } from "@updown/core";
import { chainConfig } from "../config.js";
import { getBinaryQuote } from "../quote.js";

// D2 reconciliation probe: our SVI fair price vs protocol's get_trade_amounts quote.
const SERVER = process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";

async function j<T>(path: string): Promise<T> {
  const res = await fetch(`${SERVER}${path}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json() as Promise<T>;
}

async function main() {
  const oracles = await j<Array<Record<string, unknown>>>(
    `/predicts/${chainConfig.predictObject}/oracles`,
  );
  const now = Date.now();
  const active = oracles
    .filter((o) => o.status === "active" && Number(o.expiry) > now + 120_000)
    .sort((a, b) => Number(a.expiry) - Number(b.expiry));
  const oracle = active[0];
  if (!oracle) throw new Error("no active oracle with >2min to expiry");
  const oracleId = String(oracle.oracle_id);
  const expiry = Number(oracle.expiry);
  console.log(
    `oracle ${oracleId.slice(0, 12)}… expiry in ${((expiry - now) / 60000).toFixed(1)}min`,
  );

  const [svi, prices] = await Promise.all([
    j<Record<string, unknown>>(`/oracles/${oracleId}/svi/latest`),
    j<Record<string, unknown>>(`/oracles/${oracleId}/prices/latest`),
  ]);
  const params = decodeSviEvent(svi as Parameters<typeof decodeSviEvent>[0]);
  const spotRaw = Number(prices.spot ?? prices.spot_price);
  const fwdRaw = Number(prices.forward ?? prices.forward_price ?? spotRaw);
  const forward = fwdRaw / FLOAT_SCALING;
  console.log(`spot=${spotRaw / FLOAT_SCALING} forward=${forward}`);
  console.log(`iv(ATM)=${(impliedVol(params, 0, (expiry - now) / 1000) * 100).toFixed(1)}%`);

  // ATM-ish strike aligned to $100, in on-chain FLOAT_SCALING units
  const strikeUsd = Math.round(forward / 100) * 100;
  const strike = BigInt(strikeUsd) * BigInt(FLOAT_SCALING);
  const quantity = 10_000_000n; // 10 dUSDC payout units (6 decimals)

  const client = new SuiJsonRpcClient({ url: chainConfig.rpcUrl, network: chainConfig.network });
  for (const isUp of [true, false]) {
    const fair = binaryFairPrice(forward, strikeUsd, isUp, params);
    const q = await getBinaryQuote(client, {
      oracleId,
      expiryMs: BigInt(expiry),
      strike,
      isUp,
      quantity,
    });
    const sideName = isUp ? "UP  " : "DOWN";
    const spreadBps = ((q.askPrice - fair) / fair) * 10_000;
    console.log(
      `${sideName} strike=$${strikeUsd}  fair=${fair.toFixed(4)}  ask=${q.askPrice.toFixed(4)}  bid=${q.bidPrice.toFixed(4)}  ask-vs-fair=${spreadBps.toFixed(0)}bps  (cost=${q.mintCost} payout_now=${q.redeemPayout})`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
