import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

/** Any number, as long as everybody who migrates this database uses the same one. */
const LOCK = 7_264_177;

/**
 * Runs the migrations that this database doesn't have yet, and returns their names.
 *
 * It does what `prisma migrate deploy` does and keeps the same records, so the two can take
 * turns. Prisma's tool is a separate program that needs seconds and a lot of memory. A small host
 * has neither, and there this has to happen at each start.
 */
export async function migrate(databaseUrl: string, folder: string): Promise<string[]> {
  const names = (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(); // the names begin with a date
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 20_000, // a sleeping database has to wake up first
  });
  await client.connect();
  try {
    if ((await missing(client, names)).length === 0) return [];
    // During an update two versions can start together. The second waits here, then finds nothing.
    await client.query("SELECT pg_advisory_lock($1)", [LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (
      id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
      migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
      started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
    const todo = await missing(client, names);
    for (const name of todo) {
      const sql = await readFile(join(folder, name, "migration.sql"));
      // All of it or nothing: a migration that fails leaves the database as it was.
      await client.query("BEGIN");
      await client.query(sql.toString());
      await client.query(
        `INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
         VALUES ($1, $2, $3, now(), 1)`,
        [randomUUID(), createHash("sha256").update(sql).digest("hex"), name],
      );
      await client.query("COMMIT");
    }
    return todo;
  } finally {
    await client.end(); // also ends an open transaction and gives the lock back
  }
}

async function missing(client: pg.Client, names: string[]): Promise<string[]> {
  const known = await client.query("SELECT to_regclass('_prisma_migrations') IS NOT NULL AS yes");
  if (!known.rows[0].yes) return names;
  const { rows } = await client.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL",
  );
  const done = new Set(rows.map((row) => row.migration_name));
  return names.filter((name) => !done.has(name));
}
