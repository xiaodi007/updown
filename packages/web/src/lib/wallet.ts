import { Transaction } from "@mysten/sui/transactions";
import {
  DUSDC_TYPE,
  PREDICT_PACKAGE,
  suiscanAddressUrl,
} from "./chain";
import {
  post,
  sponsorSignSubmit,
  type ChainReader,
  type ConfirmFn,
  type SignFn,
} from "./sponsor";

export interface WalletAsset {
  coinType: string;
  symbol: string;
  name: string;
  decimals: number;
  balance: string;
  iconUrl: string | null;
}

export interface WalletReader extends ChainReader {
  listBalances(args: {
    owner: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<{
    balances: Array<{ coinType: string; balance: string }>;
    cursor: string | null;
    hasNextPage: boolean;
  }>;
  getCoinMetadata(args: { coinType: string }): Promise<{
    coinMetadata: {
      decimals: number;
      symbol: string;
      name: string;
      iconUrl: string | null;
    } | null;
  }>;
}

const ADDRESS_RE = /^0x[0-9a-f]{64}$/i;
const SUI_COIN = "0x2::sui::SUI";

export function validAddress(address: string) {
  return ADDRESS_RE.test(address);
}

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function displayCoinType(coinType: string) {
  const parts = coinType.split("::");
  return parts.length >= 3 ? parts.slice(-2).join("::") : coinType;
}

export function formatUnits(base: string | bigint, decimals: number, dp = 4) {
  const value = typeof base === "bigint" ? base : BigInt(base || "0");
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const frac = value % scale;
  if (decimals === 0) return whole.toString();
  const trimmed = frac
    .toString()
    .padStart(decimals, "0")
    .slice(0, dp)
    .replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole.toString();
}

export function parseUnits(input: string, decimals: number): bigint {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) throw new Error("bad amount");
  const [whole, frac = ""] = value.split(".");
  if (frac.length > decimals) throw new Error(`max ${decimals} decimals`);
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(frac.padEnd(decimals, "0") || "0");
}

export async function loadWalletAssets(
  client: WalletReader,
  owner: string,
): Promise<WalletAsset[]> {
  const balances: Array<{ coinType: string; balance: string }> = [];
  let cursor: string | null = null;
  do {
    const page = await client.listBalances({ owner, cursor, limit: 50 });
    balances.push(...page.balances);
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);

  const assets = await Promise.all(
    balances
      .filter((b) => BigInt(b.balance) > 0n)
      .map(async (b) => {
        const meta = await client
          .getCoinMetadata({ coinType: b.coinType })
          .then((r) => r.coinMetadata)
          .catch(() => null);
        const fallback = displayCoinType(b.coinType);
        return {
          coinType: b.coinType,
          symbol: meta?.symbol ?? fallback,
          name: meta?.name ?? fallback,
          decimals: meta?.decimals ?? 0,
          balance: b.balance,
          iconUrl: meta?.iconUrl ?? null,
        };
      }),
  );

  return assets.sort((a, b) => {
    const rank = (x: WalletAsset) =>
      x.coinType === SUI_COIN || x.symbol === "SUI"
        ? 0
        : x.coinType === DUSDC_TYPE
          ? 1
          : 2;
    return rank(a) - rank(b) || a.symbol.localeCompare(b.symbol);
  });
}

async function coinPlan(
  client: ChainReader,
  owner: string,
  coinType: string,
  needed: bigint,
) {
  const usable: Array<{ objectId: string; balance: string }> = [];
  let total = 0n;
  let cursor: string | null = null;
  do {
    const page = await client.listCoins({ owner, coinType, cursor, limit: 50 });
    for (const coin of page.objects) {
      if (BigInt(coin.balance) <= 0n) continue;
      usable.push({ objectId: coin.objectId, balance: coin.balance });
      total += BigInt(coin.balance);
      if (total >= needed) break;
    }
    cursor = total >= needed ? null : page.hasNextPage ? page.cursor : null;
  } while (cursor);
  if (total < needed || usable.length === 0) {
    throw new Error("not enough balance");
  }
  return { usable, total };
}

function transferExactCoin({
  tx,
  usable,
  amount,
  total,
  recipient,
}: {
  tx: Transaction;
  usable: Array<{ objectId: string; balance: string }>;
  amount: bigint;
  total: bigint;
  recipient: string;
}) {
  const primary = tx.object(usable[0]!.objectId);
  if (usable.length > 1) {
    tx.mergeCoins(
      primary,
      usable.slice(1).map((coin) => tx.object(coin.objectId)),
    );
  }
  const coin =
    amount === total
      ? primary
      : tx.splitCoins(primary, [tx.pure.u64(amount)])[0]!;
  tx.transferObjects([coin], tx.pure.address(recipient));
}

export async function transferCoin(opts: {
  client: ChainReader;
  sender: string;
  recipient: string;
  asset: WalletAsset;
  amount: bigint;
  sign: SignFn;
  confirm: ConfirmFn;
}) {
  if (!validAddress(opts.recipient)) throw new Error("bad recipient");
  if (opts.amount <= 0n) throw new Error("amount must be positive");
  const { usable, total } = await coinPlan(
    opts.client,
    opts.sender,
    opts.asset.coinType,
    opts.amount,
  );
  const tx = new Transaction();
  transferExactCoin({
    tx,
    usable,
    amount: opts.amount,
    total,
    recipient: opts.recipient,
  });
  return sponsorSignSubmit({
    kind: tx,
    sender: opts.sender,
    sign: opts.sign,
    client: opts.client,
    confirm: opts.confirm,
    confirmDetails: {
      title: "Confirm transfer",
      action: "Send this asset from your Google login wallet.",
      rows: [
        {
          label: "Amount",
          value: `${formatUnits(opts.amount, opts.asset.decimals)} ${opts.asset.symbol}`,
        },
        { label: "To", value: shortAddress(opts.recipient) },
        { label: "Gas", value: "sponsored" },
      ],
      warning: `Recipient: ${opts.recipient}`,
    },
  });
}

export async function withdrawManagerDusdc(opts: {
  client: ChainReader;
  sender: string;
  managerId: string;
  amount: bigint;
  sign: SignFn;
  confirm: ConfirmFn;
}) {
  if (opts.amount <= 0n) throw new Error("amount must be positive");
  const tx = new Transaction();
  const coin = tx.moveCall({
    target: `${PREDICT_PACKAGE}::predict_manager::withdraw`,
    typeArguments: [DUSDC_TYPE],
    arguments: [tx.object(opts.managerId), tx.pure.u64(opts.amount)],
  });
  tx.transferObjects([coin], tx.pure.address(opts.sender));
  return sponsorSignSubmit({
    kind: tx,
    sender: opts.sender,
    sign: opts.sign,
    client: opts.client,
    confirm: opts.confirm,
    confirmDetails: {
      title: "Confirm PnL withdraw",
      action: "Move dUSDC from app balance to your wallet.",
      rows: [
        { label: "Amount", value: `${formatUnits(opts.amount, 6)} dUSDC` },
        { label: "From", value: "PredictManager" },
        { label: "To", value: shortAddress(opts.sender) },
        { label: "Gas", value: "sponsored" },
      ],
    },
  });
}

export async function requestFaucet(address: string, confirm: ConfirmFn) {
  const ok = await confirm({
    title: "Confirm faucet",
    action: "Request demo dUSDC for this wallet.",
    rows: [
      { label: "Wallet", value: shortAddress(address) },
      { label: "Amount", value: "20 dUSDC" },
      { label: "Limit", value: "1 hour cooldown" },
    ],
  });
  if (!ok) throw new Error("transaction cancelled");
  return post<{ digest: string }>("/faucet", { address });
}

export const walletExplorerUrl = suiscanAddressUrl;
