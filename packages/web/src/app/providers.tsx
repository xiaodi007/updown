"use client";

import { useEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  SuiClientProvider,
  WalletProvider,
  useSuiClientContext,
} from "@mysten/dapp-kit";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { isEnokiNetwork, registerEnokiWallets } from "@mysten/enoki";
import "@mysten/dapp-kit/dist/index.css";
import { SUI_GRPC_URL, SUI_NETWORK } from "@/lib/chain";
import { TxConfirmationProvider } from "./tx-confirmation";

const networkConfig = {
  [SUI_NETWORK]: { network: SUI_NETWORK, baseUrl: SUI_GRPC_URL },
};

const queryClient = new QueryClient();

function RegisterEnokiWallets() {
  const { client, network } = useSuiClientContext();
  useEffect(() => {
    if (!isEnokiNetwork(network)) return;
    const apiKey = process.env.NEXT_PUBLIC_ENOKI_API_KEY;
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    if (!apiKey || !clientId) {
      console.warn("Enoki env missing — zkLogin disabled");
      return;
    }
    const redirectUrl =
      process.env.NEXT_PUBLIC_AUTH_REDIRECT_URL ?? window.location.origin;
    const { unregister } = registerEnokiWallets({
      apiKey,
      // Pin redirect to a stable origin so Vercel aliases do not create OAuth mismatches.
      providers: { google: { clientId, redirectUrl } },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      network,
    });
    return unregister;
  }, [client, network]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SuiClientProvider
        networks={networkConfig as never}
        defaultNetwork={SUI_NETWORK}
        createClient={() =>
          new SuiGrpcClient({
            network: SUI_NETWORK,
            baseUrl: SUI_GRPC_URL,
          }) as never
        }
      >
        <RegisterEnokiWallets />
        <WalletProvider autoConnect>
          <TxConfirmationProvider>{children}</TxConfirmationProvider>
        </WalletProvider>
      </SuiClientProvider>
    </QueryClientProvider>
  );
}
