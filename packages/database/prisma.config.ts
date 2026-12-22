import { defineConfig } from "prisma/config";

// DATABASE_URL is read here for the CLI (migrations). At runtime the connection
// string is passed to createDatabase() instead, so nothing reads it implicitly.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
