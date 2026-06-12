import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Local dev: api reads the indexer's sqlite file directly. On fly.io both point
// at the same postgres DATABASE_URL instead.
const here = dirname(fileURLToPath(import.meta.url));
const defaultSqlite = `file:${resolve(here, "../../indexer/prisma/dev.db")}`;

export const prisma = new PrismaClient({
  datasourceUrl: process.env.DATABASE_URL ?? defaultSqlite,
});

/**
 * Register an address as "our user" (keeper redeem-scan scope). Best-effort:
 * must never fail or slow the user-facing path it piggybacks on.
 */
export async function touchAppUser(address: string): Promise<void> {
  const addr = address.toLowerCase();
  try {
    await prisma.appUser.upsert({
      where: { address: addr },
      create: { address: addr },
      update: { lastSeenAt: new Date() },
    });
  } catch {
    // registry write lost — next touchpoint retries
  }
}
