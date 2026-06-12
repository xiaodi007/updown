import { bcs } from "@mysten/sui/bcs";
import type { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "./config.js";

export interface BinaryQuoteRequest {
  oracleId: string;
  expiryMs: bigint | number;
  strike: bigint | number; // FLOAT_SCALING-scaled price units (as on-chain)
  isUp: boolean;
  quantity: bigint | number; // payout units (quote base units)
}

export interface BinaryQuote {
  mintCost: bigint; // quote base units to pay now
  redeemPayout: bigint; // quote base units if redeemed now (bid side)
  askPrice: number; // mintCost/quantity in [0,1] — protocol's probability-price
  bidPrice: number;
}

const CLOCK_OBJECT = "0x6";

/**
 * Read-only protocol quote via devInspect of predict::get_trade_amounts.
 * Returns (mint_cost, redeem_payout) for the given market key + quantity.
 */
export async function getBinaryQuote(
  client: SuiJsonRpcClient,
  req: BinaryQuoteRequest,
  sender = "0x0000000000000000000000000000000000000000000000000000000000000000",
): Promise<BinaryQuote> {
  const tx = new Transaction();
  const key = tx.moveCall({
    target: `${chainConfig.predictPackage}::market_key::new`,
    arguments: [
      tx.pure.id(req.oracleId),
      tx.pure.u64(req.expiryMs),
      tx.pure.u64(req.strike),
      tx.pure.bool(req.isUp),
    ],
  });
  tx.moveCall({
    target: `${chainConfig.predictPackage}::predict::get_trade_amounts`,
    arguments: [
      tx.object(chainConfig.predictObject),
      tx.object(req.oracleId),
      key,
      tx.pure.u64(req.quantity),
      tx.object(CLOCK_OBJECT),
    ],
  });

  const res = await client.devInspectTransactionBlock({
    sender,
    transactionBlock: tx,
  });
  if (res.error) throw new Error(`devInspect failed: ${res.error}`);
  const results = res.results;
  const last = results?.[results.length - 1];
  const rv = last?.returnValues;
  if (!rv || rv.length < 2) throw new Error("get_trade_amounts returned no values");
  const mintCost = BigInt(bcs.u64().parse(Uint8Array.from(rv[0]![0])));
  const redeemPayout = BigInt(bcs.u64().parse(Uint8Array.from(rv[1]![0])));
  const q = BigInt(req.quantity);
  return {
    mintCost,
    redeemPayout,
    askPrice: q > 0n ? Number(mintCost) / Number(q) : NaN,
    bidPrice: q > 0n ? Number(redeemPayout) / Number(q) : NaN,
  };
}
