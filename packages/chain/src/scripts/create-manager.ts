import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";

// D1 on-chain footprint: predict::create_manager(ctx): ID — shares a PredictManager.
async function main() {
  const client = new SuiJsonRpcClient({ url: chainConfig.rpcUrl, network: chainConfig.network });
  const kp = loadKeypair();
  const sender = kp.getPublicKey().toSuiAddress();
  console.log(`sender: ${sender}`);

  const tx = new Transaction();
  tx.moveCall({ target: `${chainConfig.predictPackage}::predict::create_manager` });

  const res = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    options: { showEffects: true, showObjectChanges: true },
  });
  console.log(`digest: ${res.digest}`);
  console.log(`status: ${res.effects?.status?.status}`);
  const created = (res.objectChanges ?? []).filter((c) => c.type === "created");
  for (const c of created) {
    if (c.type === "created") console.log(`created: ${c.objectType} → ${c.objectId}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
