import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { API } from "./chain";

export interface CoinObject {
  objectId: string;
  balance: string;
  version: string;
  digest: string;
  type?: string;
}

export interface TransactionEvent {
  eventType: string;
  json?: unknown | null;
}

export interface TransactionPayload {
  objectTypes?: Record<string, string>;
  events?: TransactionEvent[];
}

export interface TransactionResult {
  $kind: "Transaction" | "FailedTransaction";
  Transaction?: TransactionPayload;
  FailedTransaction?: TransactionPayload;
}

export interface ChainReader {
  listCoins(args: {
    owner: string;
    coinType?: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<{ objects: CoinObject[]; cursor: string | null; hasNextPage: boolean }>;
  getTransaction(args: {
    digest: string;
    include: { objectTypes?: boolean; events?: boolean };
  }): Promise<TransactionResult>;
}

export type SignFn = (args: { transaction: Transaction }) => Promise<{
  bytes: string;
  signature: string;
}>;

export interface TxConfirmDetails {
  title: string;
  action: string;
  rows: Array<{ label: string; value: string }>;
  warning?: string;
}

export type ConfirmFn = (details: TxConfirmDetails) => Promise<boolean>;

export async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `api ${res.status}`);
  return json;
}

export function transactionPayload(result: TransactionResult): TransactionPayload {
  return result.$kind === "Transaction"
    ? (result.Transaction ?? {})
    : (result.FailedTransaction ?? {});
}

export async function sponsorSignSubmit({
  kind,
  sender,
  sign,
  client,
  confirm,
  confirmDetails,
}: {
  kind: Transaction;
  sender: string;
  sign: SignFn;
  client: ChainReader;
  confirm?: ConfirmFn;
  confirmDetails?: TxConfirmDetails;
}): Promise<string> {
  if (confirm && confirmDetails) {
    const ok = await confirm(confirmDetails);
    if (!ok) throw new Error("transaction cancelled");
  }

  // Owned input objects must be resolved against the user's address even though
  // the backend later rebuilds the full sponsored transaction from the kind.
  kind.setSender(sender);
  const txKindB64 = toBase64(
    await kind.build({
      client: client as never,
      onlyTransactionKind: true,
    }),
  );
  const { txBytesB64, sponsorSignatureB64 } = await post<{
    txBytesB64: string;
    sponsorSignatureB64: string;
  }>("/tx/sponsor", { sender, txKindB64 });

  const signed = await sign({
    transaction: Transaction.from(fromBase64(txBytesB64)),
  });
  if (signed.bytes !== txBytesB64) {
    throw new Error("wallet altered sponsored transaction; aborted");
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
