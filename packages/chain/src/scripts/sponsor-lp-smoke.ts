import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { chainConfig } from "../config.js";
import { loadKeypair } from "../wallet.js";
import { makeClient } from "../index.js";

// D5 sponsor-flow smoke: the exact web LP path (faucet → sponsored supply →
// sponsored withdraw) but signed with a keystore key instead of zkLogin.
// Run with a sender ≠ sponsor: SUI_KEYSTORE_ADDRESS=0xcdd7… tsx sponsor-lp-smoke.ts

const API = process.env.API_URL ?? "http://127.0.0.1:8787";
const PLP_TYPE = `${chainConfig.predictPackage}::plp::PLP`;

async function api<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${path} ${res.status}: ${json.error}`);
  return json;
}

async function main() {
  const client = makeClient();
  const kp = loadKeypair();
  const me = kp.getPublicKey().toSuiAddress();
  console.log(`sender: ${me}`);

  // 0) faucet (also exercises the AppUser touchpoint)
  try {
    const grant = await api<{ digest: string }>("/faucet", { address: me });
    console.log(`faucet: ${grant.digest}`);
    await client.waitForTransaction({ digest: grant.digest });
  } catch (e) {
    console.log(`faucet skipped (${(e as Error).message})`);
  }

  const sponsorRoundTrip = async (kind: Transaction, label: string) => {
    const kindB64 = toBase64(
      await kind.build({ client, onlyTransactionKind: true }),
    );
    const { txBytesB64, sponsorSignatureB64 } = await api<{
      txBytesB64: string;
      sponsorSignatureB64: string;
    }>("/tx/sponsor", { sender: me, txKindB64: kindB64 });
    const { signature } = await kp.signTransaction(fromBase64(txBytesB64));
    const result = await api<{ digest: string; status: string; error?: string }>(
      "/tx/submit",
      { txBytesB64, signatures: [signature, sponsorSignatureB64] },
    );
    console.log(`${label}: ${result.digest} ${result.status} ${result.error ?? ""}`);
    if (result.status !== "success") process.exit(1);
    await client.waitForTransaction({ digest: result.digest });
  };

  // 1) sponsored supply 1 dUSDC
  const coins = await client.getCoins({ owner: me, coinType: chainConfig.dusdcType });
  const primary = coins.data.filter((c) => BigInt(c.balance) >= 1_000_000n)[0];
  if (!primary) throw new Error("sender has no dUSDC ≥ 1");
  let kind = new Transaction();
  const [pay] = kind.splitCoins(kind.object(primary.coinObjectId), [kind.pure.u64(1_000_000n)]);
  const lp = kind.moveCall({
    target: `${chainConfig.predictPackage}::predict::supply`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [kind.object(chainConfig.predictObject), pay!, kind.object("0x6")],
  });
  kind.transferObjects([lp], kind.pure.address(me));
  await sponsorRoundTrip(kind, "sponsored supply 1 dUSDC");

  // 2) sponsored withdraw of every share we hold
  let plpCoins: Array<{ coinObjectId: string; balance: string }> = [];
  for (let i = 0; i < 15 && plpCoins.length === 0; i++) {
    const res = await client.getCoins({ owner: me, coinType: PLP_TYPE });
    plpCoins = res.data.filter((c) => BigInt(c.balance) > 0n);
    if (plpCoins.length === 0) await new Promise((r) => setTimeout(r, 1000));
  }
  if (plpCoins.length === 0) throw new Error("no PLP arrived");
  const total = plpCoins.reduce((s, c) => s + BigInt(c.balance), 0n);
  kind = new Transaction();
  const prim = kind.object(plpCoins[0]!.coinObjectId);
  if (plpCoins.length > 1) {
    kind.mergeCoins(prim, plpCoins.slice(1).map((c) => kind.object(c.coinObjectId)));
  }
  const [burn] = kind.splitCoins(prim, [kind.pure.u64(total)]);
  const out = kind.moveCall({
    target: `${chainConfig.predictPackage}::predict::withdraw`,
    typeArguments: [chainConfig.dusdcType],
    arguments: [kind.object(chainConfig.predictObject), burn!, kind.object("0x6")],
  });
  kind.transferObjects([out], kind.pure.address(me));
  await sponsorRoundTrip(kind, `sponsored withdraw ${(Number(total) / 1e6).toFixed(6)} PLP`);

  const bal = await client.getBalance({ owner: me, coinType: chainConfig.dusdcType });
  console.log(`final dUSDC: ${(Number(bal.totalBalance) / 1e6).toFixed(6)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
