import { closePool } from "../lib/database.js";
import { randomBytes } from "node:crypto";
import { blocked, employees, get, hash, openStore, revokeAdmin, run, token, transaction } from "../lib/store.js";
import { requireValid } from "../lib/rules.js";

const ids = [...new Set(process.argv.slice(2))];
requireValid(ids.length, "Supply at least one exact employee number.");
const {db} = await openStore();
try {
  const roster = await employees(db);
  await transaction(db, async () => {
    for (const id of ids) {
      const employee = roster.get(id);
      const pan = (await get(db, "SELECT pan FROM roster_profiles WHERE id=?", id))?.pan;
      requireValid(employee?.phone && pan && !await blocked(db, id) &&
        await get(db, "SELECT 1 FROM birth_date_logins WHERE employee=?", id),
      "Each administrator must have an active roster entry with a phone, PAN and date of birth.");
      if (await get(db, "SELECT 1 FROM named_admin_codes WHERE employee=?", id)) continue;
      const salt = randomBytes(16);
      await revokeAdmin(db, id);
      await run(db, "INSERT INTO named_admin_codes VALUES(?,?,?,?)", id, pan, salt, hash(token(), salt));
    }
  });
  console.log(`Administrator roles verified for ${ids.length} roster entries.`);
} finally {
  db.close();
  await closePool();
}
