import { DatabaseSync } from "node:sqlite";
if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
const { closePool, connect, createSchema, databasePath, get, postgres, run, transaction } =
  await import("../lib/database.js");

const tables = [
  "roster_state", "roster_profiles", "named_admin_codes", "sign_in_codes", "birth_date_logins",
  "reporting_groups", "alternate_email", "access_review_notes", "onboarding", "profile_photos",
  "days", "annual_leave", "monthly_loss_of_pay", "payroll_confirmation", "report_drafts",
  "report_corrections", "profile_review_status", "employee_access", "employee_hierarchy", "doctor_assignments", "files",
];

async function main() {
  if (!postgres) throw new Error("Set DATABASE_URL for the destination PostgreSQL database.");
  const source = new DatabaseSync(databasePath, {readOnly: true});
  let destination;
  try {
    source.exec("BEGIN");
    destination = await connect();
    const counts = await transaction(destination, async () => {
      await createSchema(destination);
      for (const table of [...tables, "sessions", "admin_sessions", "sign_in_attempts"]) {
        const row = await get(destination, `SELECT count(*) AS total FROM ${table}`);
        if (Number(row.total)) throw new Error("The destination already contains Savion data. Use an empty database.");
      }
      const verified = [];
      for (const table of tables) {
        if (table === "doctor_assignments" && !source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue;
        const statement = source.prepare(`SELECT * FROM ${table}`);
        let count = 0;
        for (const row of statement.iterate()) {
          const columns = Object.keys(row);
          const values = Object.values(row).map(value => value instanceof Uint8Array ? Buffer.from(value) : value);
          const placeholders = values.map(() => "?").join(",");
          await run(destination, `INSERT INTO ${table} (${columns.join(",")}) VALUES (${placeholders})`, ...values);
          count++;
        }
        if (Number((await get(destination, `SELECT count(*) AS total FROM ${table}`)).total) !== count) {
          throw new Error(`Migration count mismatch for ${table}.`);
        }
        verified.push([table, count]);
      }
      return verified;
    });
    console.log("Migration committed. Users will sign in again.");
    for (const [table, count] of counts) console.log(`${table}: ${count}`);
  } finally {
    destination?.close();
    source.close();
    await closePool();
  }
}

try { await main(); }
catch (error) {
  // Connection failures can include provider metadata. Avoid logging connection strings.
  console.error(error.message.startsWith("Set DATABASE_URL") || error.message.startsWith("The destination") ||
    error.message.startsWith("Migration count mismatch") ? error.message :
    `Migration failed${error.code ? ` (${error.code})` : ""}. Check database access and the SQLite source.`);
  process.exitCode = 1;
}
