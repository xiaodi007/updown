import { config } from "./config.js";
import { prisma, snapshotVault, syncOracles, syncSvi } from "./sync.js";
import { auditPass, syncPrices } from "./audit.js";

let stopping = false;

async function fastLoop() {
  while (!stopping) {
    const t0 = Date.now();
    try {
      const svi = await syncSvi();
      const px = await syncPrices();
      await snapshotVault();
      console.log(`[fast] svi=${svi} px=${px} vault=ok in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error("[fast] cycle failed:", (err as Error).message);
    }
    await sleep(config.fastIntervalMs);
  }
}

async function auditLoop() {
  while (!stopping) {
    const t0 = Date.now();
    try {
      const n = await auditPass();
      console.log(`[audit] rows=${n} in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error("[audit] cycle failed:", (err as Error).message);
    }
    await sleep(config.auditIntervalMs);
  }
}

async function slowLoop() {
  while (!stopping) {
    const t0 = Date.now();
    try {
      const n = await syncOracles();
      console.log(`[slow] oracles=${n} in ${Date.now() - t0}ms`);
    } catch (err) {
      console.error("[slow] cycle failed:", (err as Error).message);
    }
    await sleep(config.slowIntervalMs);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log(`updown indexer → ${config.predictServer}`);
  // initial oracle sync before fast loop relies on it
  const n = await syncOracles();
  console.log(`[init] oracles=${n}`);
  await Promise.all([fastLoop(), slowLoop(), auditLoop()]);
}

process.on("SIGINT", async () => {
  stopping = true;
  await prisma.$disconnect();
  process.exit(0);
});

main().catch(async (err) => {
  console.error("fatal:", err);
  await prisma.$disconnect();
  process.exit(1);
});
