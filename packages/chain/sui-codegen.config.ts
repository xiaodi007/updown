import type { SuiCodegenConfig } from "@mysten/codegen";

// Generates typed bindings from the vendored predict-testnet-4-16 sources.
// Refresh flow when testnet redeploys: re-clone vendor branch → pnpm codegen.
const config: SuiCodegenConfig = {
  output: "./src/generated",
  packages: [
    {
      package: "@local-pkg/deepbook_predict",
      path: "../../vendor/deepbookv3/packages/predict",
    },
  ],
};

export default config;
