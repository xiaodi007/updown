import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// D1 on-chain footprint: predict::create_manager(ctx): ID — shares a PredictManager.
async function main() {
  const client = makeClient();
  const kp = loadKeypair();
  const sender = kp.getPublicKey().toSuiAddress();
  console.log(`sender: ${sender}`);

  const tx = new Transaction();
  tx.moveCall({ target: `${chainConfig.predictPackage}::predict::create_manager` });

  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true, objectTypes: true },
  });
  const status = txResultStatus(res);
  console.log(`digest: ${status.digest}`);
  console.log(`status: ${status.status} ${status.error ?? ""}`);
  const txRes = res.$kind === "Transaction" ? res.Transaction : res.FailedTransaction;
  for (const [objectId, objectType] of Object.entries(txRes.objectTypes ?? {})) {
    if (objectType.endsWith("::predict_manager::PredictManager")) {
      console.log(`manager: ${objectType} → ${objectId}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
