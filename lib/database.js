import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import pg from "pg";
import { Pool as NeonPool } from "@neondatabase/serverless";
import { schema } from "./schema.js";

export const databasePath = resolve(/* turbopackIgnore: true */ process.env.SAVION_DATA || ".savion/reporting.sqlite3");
export const postgres = Boolean(process.env.DATABASE_URL);
const postgresSchema = schema.replaceAll(/\bBLOB\b/g, "BYTEA")
  .replace("expires INTEGER", "expires DOUBLE PRECISION").replace("days REAL", "days DOUBLE PRECISION")
  .replace("PRIMARY KEY COLLATE NOCASE", "PRIMARY KEY")
  + "CREATE UNIQUE INDEX IF NOT EXISTS reporting_group_name_ci ON reporting_groups (LOWER(name));";
let sqliteAvailable = Promise.resolve();
const Pool = process.env.SAVION_POSTGRES_TRANSPORT === "websocket" ? NeonPool : pg.Pool;
const pool = postgres ? new Pool({connectionString: process.env.DATABASE_URL, max: 8,
  connectionTimeoutMillis: 10000}) : null;

export async function connect() {
  if (pool) {
    const client = await pool.connect();
    return {postgres: true, query: client.query.bind(client), close: () => client.release()};
  }
  const previous = sqliteAvailable;
  let release;
  sqliteAvailable = new Promise(resolve => { release = resolve; });
  await previous;
  try {
    mkdirSync(dirname(databasePath), {recursive: true, mode: 0o700});
    const client = new DatabaseSync(databasePath);
    client.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000;");
    return {postgres: false, prepare: client.prepare.bind(client), exec: client.exec.bind(client), close() {
      try { client.close(); } finally { release(); }
    }};
  } catch (error) {
    release();
    throw error;
  }
}

function parameters(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => "$" + ++index);
}

export async function all(db, sql, ...args) {
  if (db.postgres) return (await db.query(parameters(sql), args)).rows;
  return db.prepare(sql).all(...args);
}
export async function get(db, sql, ...args) {
  if (db.postgres) return (await all(db, sql, ...args))[0];
  return db.prepare(sql).get(...args);
}
export async function run(db, sql, ...args) {
  if (db.postgres) return {changes: (await db.query(parameters(sql), args)).rowCount};
  return db.prepare(sql).run(...args);
}

export async function createSchema(db) {
  if (db.postgres) await db.query(postgresSchema);
  else db.exec(schema);
}

export async function transaction(db, work) {
  if (db.postgres) {
    await db.query("BEGIN");
    try {
      // The SQLite implementation serialized write transactions. Keep that behavior across instances.
      await db.query("SELECT pg_advisory_xact_lock(18446, 3300)");
      const result = await work();
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = await work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function closePool() {
  await pool?.end();
}
