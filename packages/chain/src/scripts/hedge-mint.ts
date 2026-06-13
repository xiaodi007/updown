import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// One-off: mint the DOWN side of the same market as first-mint, from existing
// manager balance (no deposit step) — guarantees one winning position at settle
// so redeem_permissionless gets a real payout to claim.
const ORACLE_ID = "0x44be023791926195bbc1d26fb102073149bee3f147d436f64b22b4a650c5c393";
const EXPIRY = 1781243100000n;
const STRIKE = 63400n * 1_000_000_000n;
const QUANTITY = 10_000_000n;

async function main() {
  const manager = process.env.PREDICT_MANAGER!;
  const client = makeClient();
  const kp = loadKeypair();
  const tx = new Transaction();
  const key = tx.moveCall({
    target: `${chainConfig.predictPackage}::market_key::new`,
    arguments: [
      tx.pure.id(ORACLE_ID),
      tx.pure.u64(EXPIRY),
      tx.pure.u64(STRIKE),
      tx.pure.bool(false),
    ],
  });
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::mint`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [
      tx.object(chainConfig.predictObject),
      tx.object(manager),
      tx.object(ORACLE_ID),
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
  console.log(`digest: ${status.digest} status: ${status.status}`);
  for (const ev of txRes.events ?? []) {
    if (ev.eventType.includes("PositionMinted"))
      console.log(`minted: ${JSON.stringify(ev.json).slice(0, 200)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
