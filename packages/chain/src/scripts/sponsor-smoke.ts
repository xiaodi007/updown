import { toBase64 } from "@mysten/sui/utils";
import { Transaction } from "@mysten/sui/transactions";
import { chainConfig } from "../config.js";

// Smoke-test the api sponsor endpoint validation: an allowed kind must be
// sponsored (200 + bytes), a forbidden kind must be rejected (403).
const API = process.env.API_URL ?? "http://localhost:8787";
const SENDER = process.env.SENDER ?? "0xada10433928da72cbb1054f586885be19ff19dbad986255fe6e1625bc2325734";

async function post(path: string, body: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function main() {
  // allowed: create_manager
  const ok = new Transaction();
  ok.moveCall({ target: `${chainConfig.predictPackage}::predict::create_manager` });
  const okKind = toBase64(await ok.build({ onlyTransactionKind: true }));
  const a = await post("/tx/sponsor", { sender: SENDER, txKindB64: okKind });
  console.log(
    `ALLOWED  → ${a.status} ${a.status === 200 ? `bytes=${String(a.body.txBytesB64).length}b sig=ok` : JSON.stringify(a.body)}`,
  );

  // forbidden: same package but a function NOT on the allowlist (tightest boundary),
  // pure args only so the kind builds without a client
  const bad = new Transaction();
  bad.moveCall({
    target: `${chainConfig.predictPackage}::market_key::up`,
    arguments: [
      bad.pure.id("0x44be023791926195bbc1d26fb102073149bee3f147d436f64b22b4a650c5c393"),
      bad.pure.u64(1781243100000n),
      bad.pure.u64(63400_000_000_000n),
    ],
  });
  const badKind = toBase64(await bad.build({ onlyTransactionKind: true }));
  const b = await post("/tx/sponsor", { sender: SENDER, txKindB64: badKind });
  console.log(`FORBIDDEN→ ${b.status} ${JSON.stringify(b.body)}`);

  if (a.status === 200 && b.status === 403) console.log("SPONSOR SMOKE: PASS");
  else {
    console.log("SPONSOR SMOKE: FAIL");
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
