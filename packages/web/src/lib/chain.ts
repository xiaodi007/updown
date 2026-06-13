export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
export const PREDICT_PACKAGE = process.env.NEXT_PUBLIC_PREDICT_PACKAGE!;
export const PREDICT_OBJECT = process.env.NEXT_PUBLIC_PREDICT_OBJECT!;
export const DUSDC_TYPE = process.env.NEXT_PUBLIC_DUSDC_TYPE!;
export const CLOCK = "0x6";
export const DUSDC_DECIMALS = 6;
export const SUI_NETWORK = (process.env.NEXT_PUBLIC_SUI_NETWORK ?? "testnet") as
  | "testnet"
  | "mainnet"
  | "devnet";
export const SUI_GRPC_URL =
  process.env.NEXT_PUBLIC_SUI_GRPC_URL ?? "https://fullnode.testnet.sui.io:443";
export const SUI_GRAPHQL_URL =
  process.env.NEXT_PUBLIC_SUI_GRAPHQL_URL ??
  "https://graphql.testnet.sui.io/graphql";

const explorerNetwork = SUI_NETWORK === "mainnet" ? "" : `${SUI_NETWORK}/`;
export const suivisionTxUrl = (digest: string) =>
  `https://${SUI_NETWORK === "mainnet" ? "" : `${SUI_NETWORK}.`}suivision.xyz/txblock/${digest}`;
export const suiscanTxUrl = (digest: string) =>
  `https://suiscan.xyz/${explorerNetwork}tx/${digest}`;
export const suiscanAddressUrl = (address: string) =>
  `https://suiscan.xyz/${explorerNetwork}account/${address}`;
export const suiscanObjectUrl = (objectId: string) =>
  `https://suiscan.xyz/${explorerNetwork}object/${objectId}`;
