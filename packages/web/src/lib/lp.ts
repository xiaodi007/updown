import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import {
  API,
  CLOCK,
  DUSDC_TYPE,
  PREDICT_OBJECT,
  PREDICT_PACKAGE,
} from "./chain";
import type { ChainReader } from "./bet";

/**
 * LP supply/withdraw through the same sponsor → zkLogin sign → submit flow
 * as bets. PLP is the vault's (non-generic) LP token; supply/withdraw return
 * a coin that must be transferred back to the sender inside the PTB.
 */

export const PLP_TYPE = `${PREDICT_PACKAGE}::plp::PLP`;
export const PLP_DECIMALS = 6;

type SignFn = (args: { transaction: Transaction }) => Promise<{
  bytes: string;
  signature: string;
}>;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `api ${res.status}`);
  return json;
}

// same dual-sig dance as bet.ts — duplicated because bet.ts keeps it private
// and the two flows version independently
async function sponsorSignSubmit(
  kind: Transaction,
  sender: string,
  sign: SignFn,
  client: ChainReader,
): Promise<string> {
  const txKindB64 = toBase64(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await kind.build({ client: client as any, onlyTransactionKind: true }),
  );
  const { txBytesB64, sponsorSignatureB64 } = await post<{
    txBytesB64: string;
    sponsorSignatureB64: string;
  }>("/tx/sponsor", { sender, txKindB64 });

  const signed = await sign({
    transaction: Transaction.from(fromBase64(txBytesB64)),
  });
  if (signed.bytes !== txBytesB64) {
    throw new Error("wallet altered sponsored transaction — aborting for safety");
  }
  const result = await post<{ digest: string; status: string; error?: string }>(
    "/tx/submit",
    { txBytesB64, signatures: [signed.signature, sponsorSignatureB64] },
  );
  if (result.status !== "success") {
    throw new Error(result.error ?? "transaction failed on-chain");
  }
  return result.digest;
}

/** total balance + a merged-primary plan for one coin type in the wallet */
async function gatherCoins(
  client: ChainReader,
  owner: string,
  coinType: string,
  needed: bigint,
): Promise<{ primaryId: string; mergeIds: string[] }> {
  const coins = await client.getCoins({ owner, coinType });
  const usable = coins.data.filter((c) => BigInt(c.balance) > 0n);
  const total = usable.reduce((s, c) => s + BigInt(c.balance), 0n);
  if (total < needed || usable.length === 0) {
    const sym = coinType === DUSDC_TYPE ? "dUSDC" : "PLP";
    throw new Error(
      `Not enough ${sym}: need ${Number(needed) / 1e6}, wallet has ${Number(total) / 1e6}`,
    );
  }
  return {
    primaryId: usable[0]!.coinObjectId,
    mergeIds: usable.slice(1).map((c) => c.coinObjectId),
  };
}

function exactCoin(
  kind: Transaction,
  plan: { primaryId: string; mergeIds: string[] },
  amount: bigint,
) {
  if (plan.mergeIds.length > 0) {
    kind.mergeCoins(
      kind.object(plan.primaryId),
      plan.mergeIds.map((id) => kind.object(id)),
    );
  }
  const [coin] = kind.splitCoins(kind.object(plan.primaryId), [
    kind.pure.u64(amount),
  ]);
  return coin!;
}

/** Supply dUSDC into the vault; the PLP shares land back in the wallet. */
export async function supplyLp(opts: {
  client: ChainReader;
  sender: string;
  amount: bigint; // dUSDC base units
  sign: SignFn;
  onStage: (stage: string) => void;
}): Promise<string> {
  const { client, sender, amount, sign, onStage } = opts;
  onStage("Preparing supply…");
  const plan = await gatherCoins(client, sender, DUSDC_TYPE, amount);

  const kind = new Transaction();
  const coin = exactCoin(kind, plan, amount);
  const lp = kind.moveCall({
    target: `${PREDICT_PACKAGE}::predict::supply`,
    typeArguments: [DUSDC_TYPE],
    arguments: [kind.object(PREDICT_OBJECT), coin, kind.object(CLOCK)],
  });
  kind.transferObjects([lp], kind.pure.address(sender));

  onStage("Waiting for your signature…");
  return sponsorSignSubmit(kind, sender, sign, client);
}

/** Burn PLP shares; the dUSDC comes back to the wallet. */
export async function withdrawLp(opts: {
  client: ChainReader;
  sender: string;
  shares: bigint; // PLP base units
  sign: SignFn;
  onStage: (stage: string) => void;
}): Promise<string> {
  const { client, sender, shares, sign, onStage } = opts;
  onStage("Preparing withdrawal…");
  const plan = await gatherCoins(client, sender, PLP_TYPE, shares);

  const kind = new Transaction();
  const lpCoin = exactCoin(kind, plan, shares);
  const out = kind.moveCall({
    target: `${PREDICT_PACKAGE}::predict::withdraw`,
    typeArguments: [DUSDC_TYPE],
    arguments: [kind.object(PREDICT_OBJECT), lpCoin, kind.object(CLOCK)],
  });
  kind.transferObjects([out], kind.pure.address(sender));

  onStage("Waiting for your signature…");
  return sponsorSignSubmit(kind, sender, sign, client);
}

/** Wallet PLP balance, base units. */
export async function plpBalance(client: ChainReader, owner: string): Promise<bigint> {
  const coins = await client.getCoins({ owner, coinType: PLP_TYPE });
  return coins.data.reduce((s, c) => s + BigInt(c.balance), 0n);
}
