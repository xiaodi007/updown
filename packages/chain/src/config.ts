import "dotenv/config";

function env(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

// ⚠️ ALL protocol IDs are testnet-provisional (predict-testnet-4-16 branch).
// They WILL change at mainnet — never import literals outside this file.
export const chainConfig = {
  network: env("SUI_NETWORK", "testnet") as "testnet" | "mainnet" | "devnet",
  grpcUrl: env("SUI_GRPC_URL", "https://fullnode.testnet.sui.io:443"),
  jsonRpcUrl: env(
    "SUI_JSON_RPC_URL",
    env("SUI_GRPC_URL", "https://fullnode.testnet.sui.io:443"),
  ),
  graphqlUrl: env(
    "SUI_GRAPHQL_URL",
    "https://graphql.testnet.sui.io/graphql",
  ),
  predictPackage: env(
    "PREDICT_PACKAGE",
    "0xf5ea2b3749c65d6e56507cc35388719aadb28f9cab873696a2f8687f5c785138",
  ),
  predictObject: env(
    "PREDICT_OBJECT",
    "0xc8736204d12f0a7277c86388a68bf8a194b0a14c5538ad13f22cbd8e2a38028a",
  ),
  dusdcType: env(
    "DUSDC_TYPE",
    "0xe95040085976bfd54a1a07225cd46c8a2b4e8e2b6732f140a0fc49850ba73e1a::dusdc::DUSDC",
  ),
  // on-chain CoinMetadata 0xf3000d… says 6 (verified 2026-06-12); env-flippable if any
  // surface disagrees — all display formatting must flow through this single value
  dusdcDecimals: Number(env("DUSDC_DECIMALS", "6")),
  // signing: either SUI_PRIVATE_KEY (suiprivkey1... bech32) or SUI_KEYSTORE_ADDRESS
  // (looked up in ~/.sui/sui_config/sui.keystore — local dev convenience only)
  privateKey: process.env.SUI_PRIVATE_KEY,
  keystoreAddress: process.env.SUI_KEYSTORE_ADDRESS,
};
