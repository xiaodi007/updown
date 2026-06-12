import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import {
  API,
  CLOCK,
  DUSDC_TYPE,
  PREDICT_OBJECT,
  PREDICT_PACKAGE,
} from "./chain";

// structural subset of the dapp-kit client we actually use
export interface ChainReader {
  getCoins(args: { owner: string; coinType: string }): Promise<{
    data: Array<{
      coinObjectId: string;
      balance: string;
      version: string;
      digest: string;
    }>;
  }>;
  getTransactionBlock(args: {
    digest: string;
    options: { showObjectChanges?: boolean; showEvents?: boolean };
  }): Promise<{
    objectChanges?: Array<{
      type: string;
      objectType: string;
      objectId: string;
    }> | null;
    events?: Array<{ type: string; parsedJson?: unknown }> | null;
  }>;
}

export interface MarketSide {
  oracleId: string;
  expiryMs: number;
  strikeUsd: number;
  isUp: boolean;
  askPrice: number;
}

export interface BetRecord {
  digest: string;
  address: string;
  oracleId: string;
  expiryMs: number;
  strikeUsd: number;
  isUp: boolean;
  quantity: string; // payout base units
  cost: string; // base units actually charged
  placedAt: number;
  managerId?: string;
  fills?: number;
  digests?: string[];
  status?: string;
  payout?: string;
}

type SignFn = (args: { transaction: Transaction }) => Promise<{
  bytes: string;
  signature: string;
}>;

interface UserContext {
  managerId: string | null;
  managerBalance: string;
}

const ADDRESS_RE = /^0x[0-9a-f]{64}$/;
const KEY = "updown:bets:v1";
const MANAGER_KEY = "updown:managers:v1";
const managerLocks = new Map<string, Promise<string>>();

function normalizeAddress(address: string) {
  return address.toLowerCase();
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
}

function cachedManager(address: string): string | null {
  const all = readJson<Record<string, string>>(MANAGER_KEY, {});
  const id = all[normalizeAddress(address)];
  return id && ADDRESS_RE.test(id) ? id : null;
}

function rememberManager(address: string, managerId: string) {
  if (typeof localStorage === "undefined") return;
  const all = readJson<Record<string, string>>(MANAGER_KEY, {});
  all[normalizeAddress(address)] = managerId;
  localStorage.setItem(MANAGER_KEY, JSON.stringify(all));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function asBaseUnit(value: unknown): string | null {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isFinite(value))
    return Math.trunc(value).toString();
  return null;
}

function bigintString(value: string) {
  try {
    return BigInt(value).toString();
  } catch {
    return "0";
  }
}

async function fetchUserContext(
  sender: string,
  fresh = false,
): Promise<UserContext> {
  const res = await fetch(
    `${API}/user/${sender}/context${fresh ? "?fresh=1" : ""}`,
  );
  const json = (await res.json()) as UserContext & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `api ${res.status}`);
  return json;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `api ${res.status}`);
  return json;
}

async function sponsorSignSubmit(
  kind: Transaction,
  sender: string,
  sign: SignFn,
  client: ChainReader,
): Promise<string> {
  // object inputs (coins/manager/oracle) need metadata resolution even for
  // kind-only builds — thread the dapp-kit client through
  const txKindB64 = toBase64(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await kind.build({ client: client as any, onlyTransactionKind: true }),
  );
  const { txBytesB64, sponsorSignatureB64 } = await post<{
    txBytesB64: string;
    sponsorSignatureB64: string;
  }>("/tx/sponsor", { sender, txKindB64 });

  const signed = await sign({
    transaction: Transaction.from(fromBase64(txBytesB64)),
  });
  if (signed.bytes !== txBytesB64) {
    throw new Error(
      "wallet altered sponsored transaction — aborting for safety",
    );
  }
  const result = await post<{ digest: string; status: string; error?: string }>(
    "/tx/submit",
    {
      txBytesB64,
      signatures: [signed.signature, sponsorSignatureB64],
    },
  );
  if (result.status !== "success") {
    throw new Error(result.error ?? "transaction failed on-chain");
  }
  return result.digest;
}

async function ensureManager(
  client: ChainReader,
  sender: string,
  sign: SignFn,
  onStage: (s: string) => void,
): Promise<string> {
  const key = normalizeAddress(sender);
  const pending = managerLocks.get(key);
  if (pending) return pending;

  const work = resolveManager(client, sender, sign, onStage).finally(() => {
    managerLocks.delete(key);
  });
  managerLocks.set(key, work);
  return work;
}

async function resolveManager(
  client: ChainReader,
  sender: string,
  sign: SignFn,
  onStage: (s: string) => void,
): Promise<string> {
  const ctx = await fetchUserContext(sender, true);
  if (ctx.managerId) {
    rememberManager(sender, ctx.managerId);
    return ctx.managerId;
  }

  const cached = cachedManager(sender);
  if (cached) return cached;

  onStage("Setting up your account…");
  const kind = new Transaction();
  kind.moveCall({ target: `${PREDICT_PACKAGE}::predict::create_manager` });
  const digest = await sponsorSignSubmit(kind, sender, sign, client);

  // read the created manager straight from the tx (api cache is 30s behind)
  const tx = await client.getTransactionBlock({
    digest,
    options: { showObjectChanges: true },
  });
  const created = (tx.objectChanges ?? []).find(
    (c) =>
      c.type === "created" &&
      c.objectType.endsWith("::predict_manager::PredictManager"),
  );
  if (!created || created.type !== "created")
    throw new Error("manager not found after create");
  rememberManager(sender, created.objectId);
  return created.objectId;
}

async function readMintedEvent(
  client: ChainReader,
  digest: string,
  sender: string,
): Promise<{ cost?: string; quantity?: string } | null> {
  const tx = await client.getTransactionBlock({
    digest,
    options: { showEvents: true },
  });
  const minted = (tx.events ?? []).find((event) => {
    const parsed = asRecord(event.parsedJson);
    return (
      event.type.endsWith("::predict::PositionMinted") &&
      String(parsed?.trader ?? "").toLowerCase() === normalizeAddress(sender)
    );
  });
  const parsed = asRecord(minted?.parsedJson);
  if (!parsed) return null;
  return {
    cost: asBaseUnit(parsed.cost) ?? undefined,
    quantity: asBaseUnit(parsed.quantity) ?? undefined,
  };
}

export async function placeBet(opts: {
  client: ChainReader;
  sender: string;
  side: MarketSide;
  quantity: bigint; // payout base units
  managerBalance: bigint;
  sign: SignFn;
  onStage: (stage: string) => void;
}): Promise<BetRecord> {
  const { client, sender, side, quantity, sign, onStage } = opts;

  const managerId = await ensureManager(client, sender, sign, onStage);

  // deposit only the shortfall (3% buffer for quote drift between render and execution)
  const estCost = BigInt(Math.ceil(side.askPrice * Number(quantity) * 1.03));
  const shortfall =
    estCost > opts.managerBalance ? estCost - opts.managerBalance : 0n;

  onStage("Preparing bet…");
  const kind = new Transaction();
  if (shortfall > 0n) {
    const coins = await client.getCoins({
      owner: sender,
      coinType: DUSDC_TYPE,
    });
    const usable = coins.data.filter((c) => BigInt(c.balance) > 0n);
    const total = usable.reduce((s, c) => s + BigInt(c.balance), 0n);
    if (total < shortfall) {
      throw new Error(
        `Not enough dUSDC: need ${Number(shortfall) / 1e6}, wallet has ${Number(total) / 1e6}`,
      );
    }
    const primary = usable[0]!;
    if (usable.length > 1) {
      kind.mergeCoins(
        kind.object(primary.coinObjectId),
        usable.slice(1).map((c) => kind.object(c.coinObjectId)),
      );
    }
    const [depositCoin] = kind.splitCoins(kind.object(primary.coinObjectId), [
      kind.pure.u64(shortfall),
    ]);
    kind.moveCall({
      target: `${PREDICT_PACKAGE}::predict_manager::deposit`,
      typeArguments: [DUSDC_TYPE],
      arguments: [kind.object(managerId), depositCoin!],
    });
  }
  const key = kind.moveCall({
    target: `${PREDICT_PACKAGE}::market_key::new`,
    arguments: [
      kind.pure.id(side.oracleId),
      kind.pure.u64(BigInt(side.expiryMs)),
      kind.pure.u64(BigInt(side.strikeUsd) * 1_000_000_000n),
      kind.pure.bool(side.isUp),
    ],
  });
  kind.moveCall({
    target: `${PREDICT_PACKAGE}::predict::mint`,
    typeArguments: [DUSDC_TYPE],
    arguments: [
      kind.object(PREDICT_OBJECT),
      kind.object(managerId),
      kind.object(side.oracleId),
      key,
      kind.pure.u64(quantity),
      kind.object(CLOCK),
    ],
  });

  onStage("Waiting for your signature…");
  const digest = await sponsorSignSubmit(kind, sender, sign, client);
  const minted = await readMintedEvent(client, digest, sender).catch(
    () => null,
  );

  return {
    digest,
    address: sender,
    oracleId: side.oracleId,
    expiryMs: side.expiryMs,
    strikeUsd: side.strikeUsd,
    isUp: side.isUp,
    quantity: minted?.quantity ?? quantity.toString(),
    cost: minted?.cost ?? estCost.toString(),
    placedAt: Date.now(),
    managerId,
  };
}

function readStoredBets(): BetRecord[] {
  return readJson<BetRecord[]>(KEY, []);
}

function dedupeTransactions(records: BetRecord[]): BetRecord[] {
  const byDigest = new Map<string, BetRecord>();
  for (const record of records) {
    if (!record?.digest) continue;
    const key = record.digest.toLowerCase();
    const prev = byDigest.get(key);
    if (!prev || record.placedAt >= prev.placedAt) {
      byDigest.set(key, {
        ...record,
        cost: bigintString(record.cost),
        quantity: bigintString(record.quantity),
      });
    }
  }
  return [...byDigest.values()];
}

function positionKey(b: BetRecord) {
  return [
    normalizeAddress(b.address),
    b.oracleId,
    b.expiryMs,
    b.strikeUsd,
    b.isUp ? "up" : "down",
  ].join(":");
}

function aggregatePositions(records: BetRecord[]): BetRecord[] {
  const positions = new Map<string, BetRecord>();
  for (const record of records) {
    const key = positionKey(record);
    const prev = positions.get(key);
    if (!prev) {
      positions.set(key, { ...record, fills: 1, digests: [record.digest] });
      continue;
    }
    const newer = record.placedAt >= prev.placedAt ? record : prev;
    positions.set(key, {
      ...prev,
      digest: newer.digest,
      placedAt: Math.max(prev.placedAt, record.placedAt),
      quantity: (BigInt(prev.quantity) + BigInt(record.quantity)).toString(),
      cost: (BigInt(prev.cost) + BigInt(record.cost)).toString(),
      fills: (prev.fills ?? 1) + 1,
      digests: [...(prev.digests ?? [prev.digest]), record.digest],
    });
  }
  return [...positions.values()].sort((a, b) => b.placedAt - a.placedAt);
}

export function loadBets(address: string): BetRecord[] {
  try {
    const normalized = normalizeAddress(address);
    const mine = dedupeTransactions(readStoredBets()).filter(
      (b) => normalizeAddress(b.address) === normalized,
    );
    return aggregatePositions(mine);
  } catch {
    return [];
  }
}

export function saveBet(record: BetRecord) {
  const all = dedupeTransactions([...readStoredBets(), record])
    .sort((a, b) => a.placedAt - b.placedAt)
    .slice(-50);
  localStorage.setItem(KEY, JSON.stringify(all));
}
