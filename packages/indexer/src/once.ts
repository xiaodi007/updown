// One-shot sync pass for verification (D1).
import { prisma, snapshotVault, syncOracles, syncSvi } from "./sync.js";

async function main() {
  const o = await syncOracles();
  const s = await syncSvi();
  await snapshotVault();
  const counts = {
    oracles: await prisma.oracle.count(),
    active: await prisma.oracle.count({ where: { status: "active" } }),
    svi: await prisma.sviUpdate.count(),
    vaultSnaps: await prisma.vaultSnapshot.count(),
  };
  console.log(`synced: oracles=${o} sviFetched=${s}`);
  console.log(`db: ${JSON.stringify(counts)}`);
  const latest = await prisma.vaultSnapshot.findFirst({ orderBy: { id: "desc" } });
  console.log(
    `vault: balance=${latest?.vaultBalance} value=${latest?.vaultValue} mtm=${latest?.totalMtm}`,
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
