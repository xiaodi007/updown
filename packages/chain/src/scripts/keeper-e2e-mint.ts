import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// D4-4 keeper e2e trigger: hedge-mint BOTH sides of the current market from our
// own manager balance. Exactly one side wins at settlement, giving the keeper a
// real payout to redeem (or to detect as raced). Cost = the double-sided spread.
// Usage: QTY=5000000 API=http://localhost:8787 tsx keeper-e2e-mint.ts

const API = process.env.API ?? "http://localhost:8787";
const QTY = BigInt(process.env.QTY ?? "5000000");

interface MarketCurrent {
  oracleId: string;
  expiryMs: number;
  secondsLeft: number;
  forwardUsd: number | null;
  stale: boolean;
  up: { strikeUsd: number } | null;
}

async function main() {
  const manager = process.env.PREDICT_MANAGER;
  if (!manager) throw new Error("PREDICT_MANAGER not set");

  const market = (await (await fetch(`${API}/market/current`)).json()) as MarketCurrent;
  if (!market.up || market.stale) throw new Error(`no usable market: ${JSON.stringify(market).slice(0, 120)}`);
  if (market.secondsLeft < 90) throw new Error(`market too close to expiry (${market.secondsLeft}s) — wait for next oracle`);
  const strike = BigInt(market.up.strikeUsd) * 1_000_000_000n;
  console.log(
    `market ${market.oracleId.slice(0, 10)}… strike $${market.up.strikeUsd} forward $${market.forwardUsd?.toFixed(2)} expires in ${market.secondsLeft}s — minting ${Number(QTY) / 1e6} dUSDC payout per side`,
  );

  const client = makeClient();
  const kp = loadKeypair();
  const tx = new Transaction();
  for (const isUp of [true, false]) {
    const key = tx.moveCall({
      target: `${chainConfig.predictPackage}::market_key::new`,
      arguments: [
        tx.pure.id(market.oracleId),
        tx.pure.u64(BigInt(market.expiryMs)),
        tx.pure.u64(strike),
        tx.pure.bool(isUp),
      ],
    });
    tx.moveCall({
      target: `${chainConfig.predictPackage}::predict::mint`,
      typeArguments: [chainConfig.dusdcType],
      arguments: [
        tx.object(chainConfig.predictObject),
        tx.object(manager),
        tx.object(market.oracleId),
        key,
        tx.pure.u64(QTY),
        tx.object("0x6"),
      ],
    });
  }
  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true },
  });
  const status = txResultStatus(res);
  const txRes = res.$kind === "Transaction" ? res.Transaction : res.FailedTransaction;
  console.log(`digest: ${status.digest} status: ${status.status} ${status.error ?? ""}`);
  for (const ev of txRes.events ?? []) {
    if (ev.eventType.includes("PositionMinted")) {
      const p = ev.json as { is_up: boolean; cost: string };
      console.log(`minted ${p.is_up ? "UP" : "DOWN"} cost ${Number(p.cost) / 1e6} dUSDC`);
    }
  }
  console.log(`settle ≈ ${new Date(market.expiryMs).toISOString()} — watch /tmp/updown-keeper.log`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
