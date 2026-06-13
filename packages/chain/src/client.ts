import { fromBase64 } from "@mysten/sui/utils";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { chainConfig } from "./config.js";

export type ChainClient = SuiGrpcClient;
export type ChainGraphQLClient = SuiGraphQLClient;

export function makeClient(): ChainClient {
  return new SuiGrpcClient({
    network: chainConfig.network,
    baseUrl: chainConfig.grpcUrl,
  });
}

export function makeGraphqlClient(): ChainGraphQLClient {
  return new SuiGraphQLClient({
    network: chainConfig.network,
    url: chainConfig.graphqlUrl,
  });
}

export function txResultStatus(result: {
  $kind: "Transaction" | "FailedTransaction";
  Transaction?: { digest: string; status: { success: boolean; error: unknown } };
  FailedTransaction?: {
    digest: string;
    status: { success: boolean; error: unknown };
  };
}) {
  const tx =
    result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
  const error =
    tx?.status.error && typeof tx.status.error === "object"
      ? "message" in tx.status.error
        ? String(tx.status.error.message)
        : JSON.stringify(tx.status.error)
      : tx?.status.error
        ? String(tx.status.error)
        : undefined;
  return {
    digest: tx?.digest ?? "",
    status: tx?.status.success ? "success" : "failure",
    error,
  };
}

export function decodeTransactionBytes(txBytesB64: string) {
  return fromBase64(txBytesB64);
}
