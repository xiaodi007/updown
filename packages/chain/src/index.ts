export { chainConfig } from "./config.js";
export { loadKeypair } from "./wallet.js";
export {
  getBinaryQuote,
  type BinaryQuote,
  type BinaryQuoteRequest,
} from "./quote.js";
export {
  findManagerIds,
  managerPositions,
  managerBalance,
  type PositionSummary,
} from "./serverReads.js";

import { SuiJsonRpcClient } from "@mysten/sui/jsonRpc";
import { chainConfig } from "./config.js";

export function makeClient(): SuiJsonRpcClient {
  return new SuiJsonRpcClient({ url: chainConfig.rpcUrl, network: chainConfig.network });
}
export type { SuiJsonRpcClient };
