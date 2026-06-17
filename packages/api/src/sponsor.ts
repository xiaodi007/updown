import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { Transaction } from "@mysten/sui/transactions";
import {
  chainConfig,
  decodeTransactionBytes,
  loadKeypair,
  makeClient,
  txResultStatus,
} from "@updown/chain";

/**
 * Backend gas-owner sponsorship with a strict move-call allowlist.
 * Without the allowlist anyone could burn our gas on arbitrary calls —
 * same threat-shape as a production remote signer, scaled down.
 */
const client = makeClient();
const sponsorKeypair = loadKeypair({
  privateKey:
    process.env.API_SUI_PRIVATE_KEY ??
    process.env.SPONSOR_SUI_PRIVATE_KEY ??
    process.env.SPONSOR_PRIVATE_KEY,
  keystoreAddress:
    process.env.API_SUI_KEYSTORE_ADDRESS ??
    process.env.SPONSOR_SUI_KEYSTORE_ADDRESS ??
    process.env.SPONSOR_KEYSTORE_ADDRESS,
  label: "api sponsor",
});
export const sponsorAddress = sponsorKeypair.getPublicKey().toSuiAddress();

const GAS_BUDGET = 50_000_000n; // 0.05 SUI hard cap per sponsored tx

const PKG = chainConfig.predictPackage;
const ALLOWED_MOVE_CALLS = new Set([
  `${PKG}::predict::create_manager`,
  `${PKG}::predict_manager::deposit`,
  `${PKG}::predict_manager::withdraw`,
  `${PKG}::predict::mint`,
  `${PKG}::predict::mint_range`,
  `${PKG}::predict::redeem`,
  `${PKG}::predict::redeem_range`,
  `${PKG}::predict::redeem_permissionless`,
  `${PKG}::market_key::new`,
  // D5 LP flow — supply/withdraw return a coin that must travel back to sender
  `${PKG}::predict::supply`,
  `${PKG}::predict::withdraw`,
]);
// non-MoveCall commands needed by the bet + LP flows. TransferObjects only
// moves sender-owned outputs (sponsor assets never enter the kind), so the
// threat model stays gas-burning, not theft.
const ALLOWED_KINDS = new Set([
  "SplitCoins",
  "MergeCoins",
  "MoveCall",
  "TransferObjects",
]);

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

export function validateKind(tx: Transaction): ValidationResult {
  const data = tx.getData();
  if (data.commands.length === 0)
    return { ok: false, reason: "empty transaction" };
  if (data.commands.length > 12)
    return { ok: false, reason: "too many commands" };
  for (const cmd of data.commands) {
    const kind = Object.keys(cmd).find(
      (k) => (cmd as Record<string, unknown>)[k] != null,
    );
    if (!kind || !ALLOWED_KINDS.has(kind)) {
      return { ok: false, reason: `command ${kind ?? "?"} not allowed` };
    }
    if (kind === "MoveCall") {
      const mc = (
        cmd as {
          MoveCall: { package: string; module: string; function: string };
        }
      ).MoveCall;
      const target = `${mc.package}::${mc.module}::${mc.function}`;
      if (!ALLOWED_MOVE_CALLS.has(target)) {
        return {
          ok: false,
          reason: `target ${mc.module}::${mc.function} not allowed`,
        };
      }
    }
  }
  return { ok: true };
}

// serialize sponsorships so concurrent requests don't race the same gas coin
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

export interface SponsoredTx {
  txBytesB64: string;
  sponsorSignatureB64: string;
}

export async function sponsorTransaction(
  senderAddress: string,
  txKindB64: string,
): Promise<SponsoredTx> {
  return enqueue(async () => {
    const tx = Transaction.fromKind(fromBase64(txKindB64));
    const verdict = validateKind(tx);
    if (!verdict.ok)
      throw Object.assign(new Error(verdict.reason), { statusCode: 403 });

    tx.setSender(senderAddress);
    tx.setGasOwner(sponsorAddress);
    tx.setGasBudget(GAS_BUDGET);

    const coins = await client.listCoins({
      owner: sponsorAddress,
      coinType: "0x2::sui::SUI",
    });
    const gas = coins.objects
      .filter((c) => BigInt(c.balance) >= GAS_BUDGET)
      .sort((a, b) => Number(BigInt(b.balance) - BigInt(a.balance)))[0];
    if (!gas)
      throw Object.assign(new Error("sponsor out of gas"), { statusCode: 503 });
    tx.setGasPayment([
      { objectId: gas.objectId, version: gas.version, digest: gas.digest },
    ]);

    const bytes = await tx.build({ client });
    const { signature } = await sponsorKeypair.signTransaction(bytes);
    return { txBytesB64: toBase64(bytes), sponsorSignatureB64: signature };
  });
}

export async function submitSponsored(
  txBytesB64: string,
  signatures: string[],
): Promise<{ digest: string; status: string; error?: string }> {
  const res = await client.executeTransaction({
    transaction: decodeTransactionBytes(txBytesB64),
    signatures,
    include: { effects: true },
  });
  return txResultStatus(res);
}

// --- demo faucet: 20 dUSDC per address per hour, only while balance < 50 ---
const lastGrant = new Map<string, number>();
const FAUCET_AMOUNT = 20_000_000n;

export async function faucet(address: string): Promise<{ digest: string }> {
  return enqueue(async () => {
    const last = lastGrant.get(address) ?? 0;
    if (Date.now() - last < 3_600_000) {
      throw Object.assign(new Error("faucet cooldown (1h)"), {
        statusCode: 429,
      });
    }
    const bal = await client.getBalance({
      owner: address,
      coinType: chainConfig.dusdcType,
    });
    if (BigInt(bal.balance.balance) >= 50_000_000n) {
      throw Object.assign(new Error("balance already sufficient"), {
        statusCode: 400,
      });
    }
    const coins = await client.listCoins({
      owner: sponsorAddress,
      coinType: chainConfig.dusdcType,
    });
    const coin = coins.objects[0];
    if (!coin)
      throw Object.assign(new Error("faucet empty"), { statusCode: 503 });

    const tx = new Transaction();
    const [grant] = tx.splitCoins(tx.object(coin.objectId), [
      tx.pure.u64(FAUCET_AMOUNT),
    ]);
    tx.transferObjects([grant!], tx.pure.address(address));
    tx.setSender(sponsorAddress);
    const res = await client.signAndExecuteTransaction({
      signer: sponsorKeypair,
      transaction: tx,
      include: { effects: true },
    });
    const status = txResultStatus(res);
    if (status.status !== "success") {
      throw new Error(`faucet tx failed: ${status.error ?? "unknown"}`);
    }
    lastGrant.set(address, Date.now());
    return { digest: status.digest };
  });
}
