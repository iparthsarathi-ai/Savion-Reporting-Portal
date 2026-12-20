import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ExcelJS from "exceljs";
import { all, connect, createSchema, get, run, transaction } from "./database.js";
export { all, get, run, transaction } from "./database.js";
import { amount, birthPassword, dateValid, emailAddress, makeProfile, panPattern, phoneNumber,
  requireValid, roleRank, visitedDoctors, words } from "./rules.js";

const input = resolve(/* turbopackIgnore: true */ process.env.SAVION_INPUT || "Input");
const workbookPath = resolve(/* turbopackIgnore: true */ process.env.SAVION_ROSTER || `${input}/Savion EMPLOYEE Data.xlsx`);
const territoryPath = resolve(/* turbopackIgnore: true */ process.env.SAVION_TERRITORY_ROSTER || workbookPath);
const adminEmail = (process.env.SAVION_ADMIN_EMAIL || "").trim().toLowerCase();
const testEmail = (process.env.SAVION_TEST_EMPLOYEE_EMAIL || "").trim().toLowerCase();
const allEnabled = (process.env.SAVION_ENABLE_ALL_EMPLOYEES ?? process.env.SAVION_ENABLE_ROSTER ?? "1") === "1";
export const asJSON = (value, fallback = null) => value ? JSON.parse(value) : fallback;
export const serialize = JSON.stringify;
export const token = (length = 32) => randomBytes(length).toString("base64url");
export const hash = (value, salt) => scryptSync(value, salt, 64, {N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024});
export const digestMatches = (a, b) => Boolean(a && b && a.length === b.length && timingSafeEqual(a, b));

let ready;
let config;

async function workbookRows(path) {
  if (!existsSync(path)) return null;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  const sheet = workbook.getWorksheet("Sheet1");
  requireValid(sheet, "The roster workbook needs a Sheet1 worksheet.");
  const headers = sheet.getRow(1).values;
  const rows = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    rows.push(Object.fromEntries(headers.flatMap((header, column) => {
      if (!header) return [];
      const value = row.getCell(column).value;
      return [[String(header).trim(), value && typeof value === "object" && !(value instanceof Date)
        ? value.result ?? value.text ?? null : value]];
    })));
  });
  return {headers: headers.filter(Boolean).map(String), rows};
}

function readConfig(file, fallback) {
  const path = resolve(input, file);
  return existsSync(/* turbopackIgnore: true */ path) ? JSON.parse(readFileSync(/* turbopackIgnore: true */ path, "utf8")) : fallback;
}

function importProfile(row, ticketIds) {
  const id = String(row["Employee Number"] ?? "").trim();
  const joined = row["Date of Joining"] instanceof Date ? row["Date of Joining"].toISOString().slice(0, 10) : "";
  requireValid(id && dateValid(joined), "Invalid employee number or joining date in the roster.");
  const rates = ["HQ Full-Day D.A. (₹)", "Ex- Station Full-Day D.A. (₹)", "Outstation Full-Day D.A. (₹)", "Mileage Rate (₹/km)"]
    .map(field => amount(row[field], field, {optional: true}));
  const [hq, ex, out, bike] = rates;
  requireValid(!rates.some(rate => rate != null) || [hq, ex, bike].every(rate => rate != null),
    "A required employee allowance rate is missing.");
  return makeProfile(id, {name: words(row["Employee Name"], "the employee name", 20),
    email: emailAddress(row["Personal Google Email"]), designation: words(row.Designation, "the designation", 20),
    headquarters: words(row.Headquarters, "the headquarters", 20), joined, hq, ex, out, bike,
    ticket: ticketIds.has(id), manager_id: String(row["Reports To"] || row["Manager Employee Number"] ||
      row["Manager ID"] || "").trim() || null, phone: phoneNumber(row["Mobile Number"])});
}

function territoryConfig(source, staff) {
  const result = readConfig("territories.json", {});
  requireValid(result && typeof result === "object" && !Array.isArray(result), "Invalid territory assignments.");
  const columns = {};
  for (const header of source?.headers ?? []) {
    const key = header.toLowerCase().replace(/[^a-z]/g, "");
    if (["exstation", "extation", "exstationtowns", "exstationlocations"].includes(key)) columns["EX Station"] = header;
    if (["outstation", "outstationtowns", "outstationlocations"].includes(key)) columns.Outstation = header;
  }
  for (const row of source?.rows ?? []) {
    const id = String(row["Employee Number"] ?? "").trim();
    if (!staff.has(id) || !Object.keys(columns).length) continue;
    result[id] = {...result[id]};
    for (const [category, header] of Object.entries(columns)) {
      const unique = new Map();
      for (const value of String(row[header] ?? "").split(/[,;|\r\n]+/)) {
        const town = value.trim();
        if (town && !unique.has(town.toLowerCase())) unique.set(town.toLowerCase(), town);
      }
      result[id][category] = [...unique.values()];
    }
  }
  for (const [id, groups] of Object.entries(result)) {
    requireValid(staff.has(id) && groups && !Array.isArray(groups) && typeof groups === "object" &&
      Object.entries(groups).every(([kind, towns]) => ["EX Station", "Outstation"].includes(kind) &&
        Array.isArray(towns) && towns.every(town => typeof town === "string" && town.trim() && town.length <= 100)),
    "Invalid territory assignments.");
  }
  return result;
}

// Towns live in the database so every server has them. The workbook only fills an empty table.
async function importTowns(db, assignments) {
  if (await get(db, "SELECT 1 FROM employee_towns LIMIT 1")) return;
  const rows = Object.entries(assignments).flatMap(([id, groups]) => Object.entries(groups)
    .flatMap(([category, towns]) => [...new Set(towns)].map(town => [id, category, town])));
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    await run(db, `INSERT INTO employee_towns VALUES ${batch.map(() => "(?,?,?)").join(",")}`, ...batch.flat());
  }
}

let towns;
async function loadTowns(db) {
  if (towns && Date.now() - towns.read < 60_000) return towns.assignments;
  const assignments = {};
  for (const {employee, category, town} of await all(db, "SELECT employee,category,town FROM employee_towns")) {
    ((assignments[employee] ??= {})[category] ??= []).push(town);
  }
  for (const groups of Object.values(assignments)) {
    for (const list of Object.values(groups)) list.sort((a, b) => a.localeCompare(b));
  }
  towns = {assignments, read: Date.now()};
  return assignments;
}

async function initialize() {
  const workbook = await workbookRows(workbookPath);
  const territories = territoryPath === workbookPath ? workbook : await workbookRows(territoryPath);
  const db = await connect();
  try {
    await transaction(db, async () => {
      await createSchema(db);
      const existingKey = await get(db, "SELECT pan_key FROM roster_state WHERE id=1");
      const panKey = existingKey?.pan_key ?? randomBytes(32);
      await run(db, "INSERT INTO roster_state VALUES(1,?) ON CONFLICT(id) DO NOTHING", panKey);
      if (workbook && !await get(db, "SELECT 1 FROM roster_profiles LIMIT 1")) {
        const ids = new Set(), emails = new Set(), phones = new Set();
        const ticketIds = new Set((process.env.SAVION_TICKET_IDS || "").split(",").map(item => item.trim()).filter(Boolean));
        for (const row of workbook.rows) {
          if (!row["Employee Number"] && !row["Employee Name"] && !row["Personal Google Email"]) continue;
          const employee = importProfile(row, ticketIds);
          requireValid(!ids.has(employee.id) && !emails.has(employee.email), "Duplicate employee identity in the roster.");
          ids.add(employee.id);
          emails.add(employee.email);
          if (employee.phone) {
            requireValid(!phones.has(employee.phone), "The roster contains duplicate mobile numbers.");
            phones.add(employee.phone);
          }
          const pan = String(row["PAN Number"] ?? "").trim().toUpperCase();
          const fingerprint = panPattern.test(pan) ? createHmac("sha256", panKey).update(pan).digest() : null;
          await run(db, "INSERT INTO roster_profiles VALUES(?,?,?)", employee.id, serialize(employee), fingerprint);
        }
        requireValid(ids.size && [...ticketIds].every(id => ids.has(id)), "The roster is empty or a ticket employee is unknown.");
      }
      const staff = await employees(db);
      const numbers = new Set([...staff.values()].map(employee => employee.phone).filter(Boolean));
      for (const row of workbook?.rows ?? []) {
        const employee = staff.get(String(row["Employee Number"] ?? "").trim());
        const phone = phoneNumber(row["Mobile Number"]);
        if (employee && !Object.hasOwn(employee, "phone") && phone) {
          requireValid(!numbers.has(phone), "The roster contains duplicate mobile numbers.");
          numbers.add(phone);
          employee.phone = phone;
          await run(db, "UPDATE roster_profiles SET profile=? WHERE id=?", serialize(employee), employee.id);
        }
      }
      const existingBirthPasswords = new Set((await all(db, "SELECT employee FROM birth_date_logins"))
        .map(row => row.employee));
      for (const row of territories?.rows ?? []) {
        const id = String(row["Employee Number"] ?? "").trim();
        if (!staff.has(id) || existingBirthPasswords.has(id)) continue;
        const password = birthPassword(row["Date of birth"]);
        if (password) {
          await saveBirthPassword(db, id, password);
          existingBirthPasswords.add(id);
        }
      }
      if (!db.postgres && (await get(db, "PRAGMA user_version")).user_version < 3) {
        await run(db, "DELETE FROM sessions");
        db.exec("PRAGMA user_version=3");
      }
      const holidays = readConfig("holidays.json", {});
      requireValid(holidays && typeof holidays === "object" && !Array.isArray(holidays) &&
        Object.entries(holidays).every(([day, name]) => dateValid(day) && typeof name === "string" &&
          name.trim() && name.length <= 100), "Invalid holiday calendar.");
      const doctors = readConfig("doctors.json", []);
      requireValid(Array.isArray(doctors), "The doctor directory must contain a list of names and locations.");
      if (testEmail) requireValid([...staff.values()].some(employee => employee.email === testEmail),
        "The test email must already be registered to an employee.");
      await importTowns(db, territoryConfig(territories, staff));
      config = {holidays, doctors: doctors.flatMap((_, i) => i % 100 ? [] : visitedDoctors(doctors.slice(i, i + 100)))};
    });
  } finally {
    db.close();
  }
}

export async function openStore() {
  ready ??= initialize().catch(error => { ready = undefined; throw error; });
  await ready;
  const db = await connect();
  try { return {db, ...config, territories: await loadTowns(db)}; }
  catch (error) { db.close(); throw error; }
}

export async function employees(db) {
  return new Map((await all(db, "SELECT id,profile FROM roster_profiles")).map(row => [row.id, asJSON(row.profile)]));
}

export const rosterAdmin = employee => Boolean(employee &&
  (employee.designation.toLowerCase() === "admin head" || (adminEmail && employee.email === adminEmail)));
export const enabled = employee => Boolean(employee && !rosterAdmin(employee) && (allEnabled || employee.email === testEmail));
export const staffList = roster => [...roster.values()].filter(employee => !rosterAdmin(employee));
export const blocked = async (db, id) => (await get(db, "SELECT status FROM employee_access WHERE employee=?", id))?.status === "Blocked";
export function adminProfile(roster) {
  const employee = [...roster.values()].find(rosterAdmin);
  const name = process.env.SAVION_ADMIN_NAME;
  if (employee) return {id: employee.id, name: name || employee.name, email: employee.email, designation: employee.designation};
  return adminEmail ? {id: "@admin", name: name || "Parth", email: adminEmail, designation: "Admin"} : null;
}

export async function managers(db, roster) {
  const result = new Map([...roster].map(([id, employee]) => [id, employee.manager_id ?? null]));
  for (const row of await all(db, "SELECT * FROM employee_hierarchy")) {
    if (roster.has(row.employee)) result.set(row.employee, row.manager_id || null);
  }
  return result;
}

export function subordinates(roster, managerMap, id) {
  const rank = roleRank(roster.get(id)?.designation);
  if (rank < 2) return [];
  const children = manager => [...managerMap].filter(([, reportsTo]) => manager === reportsTo).map(([employee]) => employee);
  const seen = new Set([id]);
  const queue = children(id);
  const visible = [];
  while (queue.length) {
    const employee = queue.shift();
    if (seen.has(employee)) continue;
    seen.add(employee);
    const profile = roster.get(employee);
    if (!profile || roleRank(profile.designation) >= rank) continue;
    visible.push(profile);
    queue.push(...children(employee));
  }
  return visible.sort((a, b) => roleRank(b.designation) - roleRank(a.designation) || a.name.localeCompare(b.name));
}

export async function canView(db, roster, actor, id) {
  return roster.has(id) && !rosterAdmin(roster.get(id)) && (actor === "@admin" || actor === id ||
    subordinates(roster, await managers(db, roster), actor).some(employee => employee.id === id));
}

export async function setManager(db, roster, employee, managerId, designation = roster.get(employee)?.designation) {
  if (managerId) {
    const manager = roster.get(managerId);
    requireValid(manager && !rosterAdmin(manager) && managerId !== employee, "Choose a valid reporting manager.");
    requireValid(roleRank(manager.designation) > roleRank(designation), "A reporting manager must hold a higher designation.");
    const map = await managers(db, roster);
    const seen = new Set([employee]);
    for (let id = managerId; id; id = map.get(id)) {
      requireValid(!seen.has(id), "This reporting assignment creates a loop.");
      seen.add(id);
    }
  }
  await run(db, "INSERT INTO employee_hierarchy VALUES(?,?) ON CONFLICT(employee) DO UPDATE SET manager_id=excluded.manager_id", employee, managerId);
}

export async function endSessions(db, employee) {
  await run(db, "DELETE FROM sessions WHERE actor=? OR token IN (SELECT token FROM admin_sessions WHERE employee=?)", employee, employee);
}

export async function revokeAdmin(db, employee) {
  await endSessions(db, employee);
  await run(db, "DELETE FROM named_admin_codes WHERE employee=?", employee);
}

export async function saveBirthPassword(db, id, password) {
  const salt = randomBytes(16);
  await run(db, "INSERT INTO birth_date_logins VALUES(?,?,?) ON CONFLICT(employee) DO UPDATE SET salt=excluded.salt,digest=excluded.digest",
    id, salt, hash(password, salt));
  await endSessions(db, id);
  await run(db, "DELETE FROM sign_in_attempts WHERE source=?", `account:${id}`);
}

export async function saveEmployee(db, data) {
  return transaction(db, async () => {
    const roster = await employees(db);
    const id = String(data.id ?? "").trim();
    const existing = roster.get(id);
    requireValid(id && id.length <= 64 && !id.startsWith("@"), "Enter a valid employee number.");
    requireValid(data.action !== "add" || !existing, "That employee number already exists.");
    requireValid(data.action === "add" || (data.action === "edit" && existing && !rosterAdmin(existing)), "Choose an employee and a valid action.");
    const name = words(data.name, "employee name", 20);
    const email = emailAddress(data.email);
    const phone = Object.hasOwn(data, "phone") ? phoneNumber(data.phone) : existing?.phone;
    if (Object.hasOwn(data, "phone")) requireValid(phone, "Enter a valid ten-digit mobile number.");
    const password = data.dob ? birthPassword(data.dob) : null;
    requireValid(!data.dob || password, "Enter a valid date of birth in DDMMYYYY format.");
    const designation = words(data.designation, "designation", 20);
    requireValid(!rosterAdmin({designation, email}), "Use a field employee designation and email.");
    for (const [key, employee] of roster) {
      if (key === id) continue;
      requireValid(employee.email !== email, "That email belongs to another employee.");
      requireValid(!phone || employee.phone !== phone, "That mobile number belongs to another employee.");
    }
    const headquarters = words(data.headquarters, "headquarters", 20);
    const joined = data.joined;
    requireValid(dateValid(joined), "Enter a valid joining date.");
    const hq = amount(data.hq_da, "HQ allowance", {optional: true});
    const ex = roleRank(designation) === 1 ? hq : amount(data.ex_da, "EX Station allowance", {optional: true});
    const out = amount(data.out_da, "outstation allowance", {optional: true});
    const bike = amount(data.bike, "mileage rate", {optional: true});
    requireValid(![hq, ex, out, bike].some(rate => rate != null) || [hq, ex, bike].every(rate => rate != null),
      "Enter HQ allowance, EX Station allowance and mileage together.");
    requireValid(out == null || roleRank(designation) >= 2, "This designation cannot have an outstation allowance.");
    const manager_id = String(data.manager_id ?? "").trim() || null;
    const pan = String(data.pan ?? "").trim().toUpperCase();
    requireValid(!pan || panPattern.test(pan), "Enter a valid PAN.");
    const employee = makeProfile(id, {name, email, designation, headquarters, joined, hq, ex, out, bike,
      ticket: data.ticket === true, manager_id, phone});
    const previousPan = (await get(db, "SELECT pan FROM roster_profiles WHERE id=?", id))?.pan;
    const panKey = (await get(db, "SELECT pan_key FROM roster_state WHERE id=1")).pan_key;
    const fingerprint = pan ? createHmac("sha256", panKey).update(pan).digest() : previousPan ?? null;
    const managerMap = await managers(db, roster);
    if (existing && roleRank(designation) !== roleRank(existing.designation)) {
      requireValid(![...managerMap].some(([sub, manager]) => manager === id &&
        roleRank(roster.get(sub)?.designation) >= roleRank(designation)),
      "Reassign affected direct reports before changing this designation.");
    }
    await setManager(db, roster, id, manager_id, designation);
    const alias = await get(db, "SELECT employee FROM alternate_email WHERE email=?", email);
    requireValid(!alias || alias.employee === id, "That email is linked to another employee.");
    await run(db, "INSERT INTO roster_profiles VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET profile=excluded.profile,pan=excluded.pan",
      id, serialize(employee), fingerprint);
    if (password) await saveBirthPassword(db, id, password);
    if (existing && ((pan && !digestMatches(previousPan, fingerprint)) || existing.email !== email)) {
      await revokeAdmin(db, id);
      await run(db, "DELETE FROM sign_in_codes WHERE account=?", id);
    }
    if (existing && existing.phone !== phone) await endSessions(db, id);
    if (existing && existing.email !== email) {
      await run(db, "DELETE FROM access_review_notes WHERE email IN (SELECT email FROM alternate_email WHERE employee=?)", id);
      await run(db, "DELETE FROM alternate_email WHERE employee=?", id);
    }
    return id;
  });
}
