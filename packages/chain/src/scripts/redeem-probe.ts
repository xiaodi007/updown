import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// Keeper primitive validation: redeem_permissionless on our own settled position.
// Anyone may call it; payout lands in the position owner's manager (deposit_permissionless).
// Usage: ORACLE_ID=0x… EXPIRY=ms STRIKE_USD=63400 IS_UP=true QTY=10000000 tsx redeem-probe.ts

const SERVER = process.env.PREDICT_SERVER ?? "https://predict-server.testnet.mystenlabs.com";

async function main() {
  const manager = process.env.PREDICT_MANAGER!;
  const oracleId = process.env.ORACLE_ID!;
  const expiry = BigInt(process.env.EXPIRY!);
  const strikeUsd = Number(process.env.STRIKE_USD!);
  const isUp = (process.env.IS_UP ?? "true") === "true";
  const quantity = BigInt(process.env.QTY ?? "10000000");
  if (!manager || !oracleId || !expiry || !strikeUsd) throw new Error("missing env");

  // confirm oracle settled + settlement price
  const res = await fetch(`${SERVER}/oracles/${oracleId}/state`, {
    signal: AbortSignal.timeout(20000),
  });
  const state = (await res.json()) as Record<string, unknown>;
  console.log(
    `oracle status=${state.status} settlement=${state.settlement_price ?? "?"} strike=$${strikeUsd} isUp=${isUp}`,
  );

  const client = makeClient();
  const kp = loadKeypair();
  const tx = new Transaction();
  const key = tx.moveCall({
    target: `${chainConfig.predictPackage}::market_key::new`,
    arguments: [
      tx.pure.id(oracleId),
      tx.pure.u64(expiry),
      tx.pure.u64(BigInt(strikeUsd) * 1_000_000_000n),
      tx.pure.bool(isUp),
    ],
  });
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::redeem_permissionless`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [
      tx.object(chainConfig.predictObject),
      tx.object(manager),
      tx.object(oracleId),
      key,
      tx.pure.u64(quantity),
      tx.object("0x6"),
    ],
  });

  const out = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, events: true },
  });
  const status = txResultStatus(out);
  const txRes = out.$kind === "Transaction" ? out.Transaction : out.FailedTransaction;
  console.log(`digest: ${status.digest}`);
  console.log(`status: ${status.status} ${status.error ?? ""}`);
  for (const ev of txRes.events ?? []) {
    console.log(
      `event: ${ev.eventType.split("::").slice(1).join("::")} ${JSON.stringify(ev.json).slice(0, 160)}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
