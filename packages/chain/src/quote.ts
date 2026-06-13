import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "./config.js";
import type { ChainClient } from "./client.js";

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
 * Read-only protocol quote via gRPC simulation of predict::get_trade_amounts.
 * Returns (mint_cost, redeem_payout) for the given market key + quantity.
 */
export async function getBinaryQuote(
  client: ChainClient,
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

  tx.setSender(sender);
  const res = await client.simulateTransaction({
    transaction: tx,
    include: { commandResults: true },
    checksEnabled: false,
  });
  const status =
    res.$kind === "Transaction"
      ? res.Transaction.status
      : res.FailedTransaction.status;
  if (!status.success) {
    throw new Error(`simulateTransaction failed: ${status.error.message}`);
  }
  const last = res.commandResults?.[res.commandResults.length - 1];
  const rv = last?.returnValues;
  if (!rv || rv.length < 2)
    throw new Error("get_trade_amounts returned no values");
  const mintCost = BigInt(bcs.u64().parse(rv[0]!.bcs));
  const redeemPayout = BigInt(bcs.u64().parse(rv[1]!.bcs));
  const q = BigInt(req.quantity);
  return {
    mintCost,
    redeemPayout,
    askPrice: q > 0n ? Number(mintCost) / Number(q) : NaN,
    bidPrice: q > 0n ? Number(redeemPayout) / Number(q) : NaN,
  };
}
