import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// First real-money e2e (mint side): split dUSDC → deposit into PredictManager →
// mint an ATM UP binary on the soonest oracle. Settles ~15min later; the keeper
// primitive (redeem_permissionless) gets validated against this position.

const SERVER = process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";
const DEPOSIT = 50_000_000n; // 50 dUSDC into the manager
const QUANTITY = 10_000_000n; // 10 dUSDC payout if right

async function j<T>(path: string): Promise<T> {
  const res = await fetch(`${SERVER}${path}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json() as Promise<T>;
}

async function main() {
  const manager = process.env.PREDICT_MANAGER;
  if (!manager) throw new Error("PREDICT_MANAGER missing in env");
  const client = makeClient();
  const kp = loadKeypair();
  const sender = kp.getPublicKey().toSuiAddress();

  // soonest active oracle with ≥3min runway
  const oracles = await j<Array<Record<string, unknown>>>(
    `/predicts/${chainConfig.predictObject}/oracles`,
  );
  const now = Date.now();
  const oracle = oracles
    .filter((o) => o.status === "active" && Number(o.expiry) > now + 180_000)
    .sort((a, b) => Number(a.expiry) - Number(b.expiry))[0];
  if (!oracle) throw new Error("no suitable active oracle");
  const oracleId = String(oracle.oracle_id);
  const expiry = Number(oracle.expiry);

  const prices = await j<Record<string, unknown>>(`/oracles/${oracleId}/prices/latest`);
  const fwdRaw = Number(prices.forward ?? prices.spot);
  const forwardUsd = fwdRaw / 1e9;
  const strikeUsd = Math.round(forwardUsd / 100) * 100;
  const strike = BigInt(strikeUsd) * 1_000_000_000n;
  console.log(
    `oracle ${oracleId.slice(0, 12)}… expiry ${new Date(expiry).toISOString()} (${((expiry - now) / 60000).toFixed(1)}min) forward=$${forwardUsd.toFixed(0)} strike=$${strikeUsd} side=UP qty=10 dUSDC`,
  );

  // the dUSDC coin we own
  const coins = await client.listCoins({ owner: sender, coinType: chainConfig.dusdcType });
  const coin = coins.objects[0];
  if (!coin) throw new Error("no dUSDC coin owned by sender");

  const tx = new Transaction();
  const [depositCoin] = tx.splitCoins(tx.object(coin.objectId), [tx.pure.u64(DEPOSIT)]);
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict_manager::deposit`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [tx.object(manager), depositCoin!],
  });
  const key = tx.moveCall({
    target: `${chainConfig.predictPackage}::market_key::new`,
    arguments: [
      tx.pure.id(oracleId),
      tx.pure.u64(expiry),
      tx.pure.u64(strike),
      tx.pure.bool(true),
    ],
  });
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::mint`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [
      tx.object(chainConfig.predictObject),
      tx.object(manager),
      tx.object(oracleId),
      key,
      tx.pure.u64(QUANTITY),
      tx.object("0x6"),
    ],
  });

  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true },
  });
  const status = txResultStatus(res);
  const txRes = res.$kind === "Transaction" ? res.Transaction : res.FailedTransaction;
  console.log(`digest: ${status.digest}`);
  console.log(`status: ${status.status} ${status.error ?? ""}`);
  for (const ev of txRes.events ?? []) {
    const t = ev.eventType.split("::").slice(1).join("::");
    console.log(`event: ${t} ${JSON.stringify(ev.json).slice(0, 180)}`);
  }
  console.log(`position settles at ${new Date(expiry).toISOString()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
