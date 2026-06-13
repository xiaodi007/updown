import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient, txResultStatus } from "../index.js";

// D5 LP primitive validation: supply dUSDC → PLP shares back → withdraw all.
// Usage: AMOUNT=1000000 tsx lp-probe.ts

const PLP_TYPE = `${chainConfig.predictPackage}::plp::PLP`;

async function main() {
  const amount = BigInt(process.env.AMOUNT ?? "1000000"); // 1 dUSDC
  const client = makeClient();
  const kp = loadKeypair();
  const me = kp.getPublicKey().toSuiAddress();

  const fmt = (v: bigint | string) => (Number(v) / 1e6).toFixed(6);
  const balances = async () => {
    const [usdc, plp] = await Promise.all([
      client.getBalance({ owner: me, coinType: chainConfig.dusdcType }),
      client.getBalance({ owner: me, coinType: PLP_TYPE }),
    ]);
    return { usdc: BigInt(usdc.balance.balance), plp: BigInt(plp.balance.balance) };
  };

  const before = await balances();
  console.log(`before: dUSDC ${fmt(before.usdc)} | PLP ${fmt(before.plp)}`);

  // --- supply ---
  const coins = await client.listCoins({ owner: me, coinType: chainConfig.dusdcType });
  const primary = coins.objects.filter((c) => BigInt(c.balance) >= amount)[0];
  if (!primary) throw new Error("no dUSDC coin large enough");
  let tx = new Transaction();
  const [pay] = tx.splitCoins(tx.object(primary.objectId), [tx.pure.u64(amount)]);
  const lp = tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::supply`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [tx.object(chainConfig.predictObject), pay!, tx.object("0x6")],
  });
  tx.transferObjects([lp], tx.pure.address(me));
  let out = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true },
  });
  let status = txResultStatus(out);
  console.log(`supply ${fmt(amount)}: ${status.digest} ${status.status} ${status.error ?? ""}`);
  if (status.status !== "success") process.exit(1);
  await client.waitForTransaction({ digest: status.digest });

  // fullnode coin index can lag the tx a bit — poll until the shares show up
  let usable: Array<{ objectId: string; balance: string }> = [];
  for (let i = 0; i < 15 && usable.length === 0; i++) {
    const plpCoins = await client.listCoins({ owner: me, coinType: PLP_TYPE });
    usable = plpCoins.objects.filter((c) => BigInt(c.balance) > 0n);
    if (usable.length === 0) await new Promise((r) => setTimeout(r, 1000));
  }
  const mid = await balances();
  console.log(`after supply: dUSDC ${fmt(mid.usdc)} | PLP ${fmt(mid.plp)} (received ${fmt(mid.plp - before.plp)})`);

  // --- withdraw all shares we just got ---
  const got = mid.plp - before.plp;
  if (usable.length === 0) throw new Error("no PLP coins after supply");
  tx = new Transaction();
  const prim = tx.object(usable[0]!.objectId);
  if (usable.length > 1) {
    tx.mergeCoins(prim, usable.slice(1).map((c) => tx.object(c.objectId)));
  }
  const [burn] = tx.splitCoins(prim, [tx.pure.u64(got)]);
  const back = tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::withdraw`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [tx.object(chainConfig.predictObject), burn!, tx.object("0x6")],
  });
  tx.transferObjects([back], tx.pure.address(me));
  out = await client.signAndExecuteTransaction({
    signer: kp,
    transaction: tx,
    include: { effects: true },
  });
  status = txResultStatus(out);
  console.log(`withdraw ${fmt(got)} PLP: ${status.digest} ${status.status} ${status.error ?? ""}`);
  await client.waitForTransaction({ digest: status.digest });

  const after = await balances();
  console.log(`after withdraw: dUSDC ${fmt(after.usdc)} | PLP ${fmt(after.plp)}`);
  console.log(`round trip cost: ${fmt(before.usdc - after.usdc)} dUSDC (share-price drift / fees)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
