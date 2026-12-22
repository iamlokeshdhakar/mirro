import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.ts";

export * from "./board-log.ts";
export * from "./generated/enums.ts";
export { migrate } from "./migrate.ts";
export { Prisma } from "./generated/client.ts";
export type { AiJob } from "./generated/client.ts";
export type Database = PrismaClient;

export function createDatabase(url: string, poolSize = 10): Database {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      max: poolSize,
      connectionTimeoutMillis: 10_000, // a hosted database that slept needs a moment
    }),
  });
}
