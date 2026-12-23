import { all, asJSON, get, managers, revokeAdmin, rosterAdmin, run, serialize, setManager, staffList, transaction } from "./store.js";
import { emailAddress, monthPattern, requireValid, roleRank, reportingDay, timestamp, today, words } from "./rules.js";

export function reviewRecord(value) {
  const review = asJSON(value);
  if (!review) return null;
  for (const discrepancy of Object.values(review.differences ?? {})) {
    if (Object.hasOwn(discrepancy, "roster")) {
      discrepancy.official = discrepancy.roster;
      delete discrepancy.roster;
    }
  }
  return review;
}

export async function accessMap(db) {
  return new Map((await all(db, "SELECT employee,status FROM employee_access")).map(row => [row.employee, row.status]));
}

export async function employeeDirectory(db, roster) {
  const access = await accessMap(db);
  const relationships = await managers(db, roster);
  return staffList(roster).sort((a, b) => a.name.localeCompare(b.name)).map(employee => ({
    id: employee.id, name: employee.name, designation: employee.designation, headquarters: employee.headquarters,
    status: access.get(employee.id) ?? "Active", manager_id: relationships.get(employee.id), rank: roleRank(employee.designation),
  }));
}

export async function onboardingReviews(db, staff) {
  const aliases = (await all(db, `SELECT a.*, n.note FROM alternate_email a LEFT JOIN access_review_notes n ON a.email=n.email
    WHERE a.status IN ('Pending','Needs information')`)).filter(row => staff.has(row.employee));
  const reviews = (await all(db, `SELECT o.*, s.status, s.note FROM onboarding o
    LEFT JOIN profile_review_status s ON o.employee=s.employee`)).filter(row => staff.has(row.employee))
    .map(row => ({employee: row.employee, differences: reviewRecord(row.review).differences,
      status: row.status || "Pending", note: row.note})).filter(row => Object.keys(row.differences).length);
  return {aliases, reviews};
}

export async function overview(db, roster, month = today().slice(0, 7)) {
  requireValid(monthPattern.test(month), "Choose a valid month.");
  const staff = new Map(staffList(roster).map(employee => [employee.id, employee]));
  const directory = await employeeDirectory(db, roster);
  const groups = (await all(db, "SELECT * FROM reporting_groups ORDER BY name"))
    .map(row => ({name: row.name, employees: asJSON(row.employees)}));
  const admins = new Set((await all(db, "SELECT employee FROM named_admin_codes")).map(row => row.employee));
  const confirmed = new Set((await all(db, "SELECT employee FROM onboarding")).map(row => row.employee));
  const leaveStamp = db.postgres ? "CAST(leave_record AS jsonb)->>'submitted_at'" : "json_extract(leave_record,'$.submitted_at')";
  const latest = new Map((await all(db, `SELECT employee,
    MAX(CASE WHEN claim IS NOT NULL THEN ended
             WHEN leave_record IS NOT NULL THEN ${leaveStamp} END) AS submitted_at,
    MAX(CASE WHEN leave_record IS NOT NULL AND (${leaveStamp}) IS NULL
             THEN day END) AS historical_leave_day
    FROM days WHERE claim IS NOT NULL OR leave_record IS NOT NULL GROUP BY employee`)).map(row => [row.employee, row]));
  const metrics = new Map(directory.map(({id}) => [id, {days_worked: 0, open_checkins: 0, leave_days: 0, pending_items: 0}]));
  const pending = {tickets: [], towns: [], corrections: [], aliases: [], profiles: []};
  for (const row of await all(db, "SELECT employee,day,started,ended,claim,leave_record FROM days WHERE day LIKE ?", month + "-%")) {
    if (!staff.has(row.employee)) continue;
    const stats = metrics.get(row.employee);
    if (row.started && !row.ended) stats.open_checkins++;
    if (row.leave_record) stats.leave_days += asJSON(row.leave_record).duration === "half" ? 0.5 : 1;
    const report = asJSON(row.claim);
    if (!report) continue;
    stats.days_worked += report.duration === "half" ? 0.5 : 1;
    const detail = {employee: row.employee, name: staff.get(row.employee).name, day: row.day};
    if (report.ticket_review === "Pending") {
      stats.pending_items++;
      pending.tickets.push({...detail, fare: report.fare, one_way: report.one_way});
    }
    if (report.town_review === "Pending") {
      stats.pending_items++;
      pending.towns.push({...detail, category: report.category, town: report.town});
    }
  }
  pending.corrections = (await all(db, `SELECT employee,day,reason,requested_at FROM report_corrections
    WHERE status='Pending' ORDER BY requested_at DESC`)).filter(row => staff.has(row.employee))
    .map(row => ({...row, name: staff.get(row.employee).name}));
  for (const row of pending.corrections) metrics.get(row.employee).pending_items++;
  const reviews = await onboardingReviews(db, staff);
  pending.aliases = reviews.aliases.map(row => ({...row, name: staff.get(row.employee).name}));
  pending.profiles = reviews.reviews.filter(row => row.status !== "Approved").map(row => ({...row, name: staff.get(row.employee).name}));
  const employees = directory.map(item => ({
    ...item, email: staff.get(item.id).email, named_admin: admins.has(item.id), profile_confirmed: confirmed.has(item.id),
    activity: confirmed.has(item.id) && item.status !== "Blocked" ? "Active" : "Inactive",
    last_reported_at: latest.get(item.id)?.submitted_at ?? null,
    historical_leave_day: latest.get(item.id)?.historical_leave_day ?? null,
    manager_name: roster.get(item.manager_id)?.name ?? null, ...metrics.get(item.id),
  }));
  const active = employees.filter(item => item.activity === "Active").length;
  const officeManagers = [...roster.values()].filter(rosterAdmin).map(({id, name, designation}) => ({id, name, designation}));
  return {month, employees, officeManagers, groups, pending, summary: {total: employees.length, active, inactive: employees.length - active,
    blocked: employees.filter(item => item.status === "Blocked").length,
    worked_days: employees.reduce((sum, item) => sum + item.days_worked, 0),
    open_checkins: employees.reduce((sum, item) => sum + item.open_checkins, 0),
    pending_count: Object.values(pending).reduce((sum, list) => sum + list.length, 0)}};
}

export async function updateAdmin(db, roster, path, data) {
  const employee = roster.get(data.employee);
  const decision = data.decision;
  switch (path) {
    case "/api/email-review": {
      const email = emailAddress(data.email);
      requireValid(["Approved", "Rejected", "Needs information"].includes(decision), "Choose an approval decision.");
      const note = decision === "Needs information" ? words(data.note, "a review note", 100) : "";
      await transaction(db, async () => {
        const result = await run(db, "UPDATE alternate_email SET status=? WHERE email=? AND status IN ('Pending','Needs information')", decision, email);
        requireValid(result.changes, "This request has already been reviewed.");
        await run(db, "INSERT INTO access_review_notes VALUES(?,?) ON CONFLICT(email) DO UPDATE SET note=excluded.note", email, note);
      });
      break;
    }
    case "/api/profile-review": {
      requireValid(employee && ["Approved", "Needs information"].includes(decision), "Choose an employee and review decision.");
      const note = decision === "Needs information" ? words(data.note, "a review note", 100) : "";
      await transaction(db, async () => {
        const review = await get(db, "SELECT review FROM onboarding WHERE employee=?", employee.id);
        requireValid(review && Object.keys(reviewRecord(review.review).differences).length, "There is no profile discrepancy to review.");
        await run(db, "INSERT INTO profile_review_status VALUES(?,?,?) ON CONFLICT(employee) DO UPDATE SET status=excluded.status,note=excluded.note", employee.id, decision, note);
      });
      break;
    }
    case "/api/reporting-group": {
      const name = words(data.name, "a group name", 10);
      const selected = data.employees;
      requireValid(name.length <= 80 && Array.isArray(selected) && selected.length &&
        selected.every(id => typeof id === "string" && roster.has(id) && !rosterAdmin(roster.get(id))), "Enter a group name and select employees.");
      await transaction(db, async () => {
        const existing = await get(db, "SELECT name FROM reporting_groups WHERE LOWER(name)=LOWER(?)", name);
        await run(db, "INSERT INTO reporting_groups VALUES(?,?) ON CONFLICT(name) DO UPDATE SET employees=excluded.employees",
          existing?.name ?? name, serialize([...new Set(selected)]));
      });
      break;
    }
    case "/api/employee-access": {
      requireValid(employee && !rosterAdmin(employee) && ["Active", "Blocked"].includes(data.status),
        "Choose an employee and valid access status.");
      await transaction(db, async () => {
        await run(db, "INSERT INTO employee_access VALUES(?,?,?) ON CONFLICT(employee) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at", employee.id, data.status, timestamp());
        if (data.status === "Blocked") {
          await revokeAdmin(db, employee.id);
          await run(db, "DELETE FROM sign_in_codes WHERE account=?", employee.id);
        }
      });
      return {saved: true, status: data.status};
    }
    case "/api/employee-hierarchy": {
      requireValid(employee && !rosterAdmin(employee), "Choose an employee.");
      const manager_id = String(data.manager_id || "").trim() || null;
      await transaction(db, async () => await setManager(db, roster, employee.id, manager_id));
      return {saved: true, manager_id};
    }
    case "/api/town-review":
    case "/api/review": {
      const town = path === "/api/town-review";
      requireValid(employee && ["Approved", "Rejected"].includes(decision),
        town ? "Choose an employee and town review decision." : "Choose an employee and review decision.");
      const day = town ? reportingDay(data.day, employee) : data.day ?? null;
      await transaction(db, async () => {
        const record = asJSON((await get(db, "SELECT claim FROM days WHERE employee=? AND day=?", employee.id, day))?.claim, {});
        if (town) {
          requireValid(record.town_review === "Pending", "There is no pending town to review.");
          record.town_review = decision;
        } else {
          requireValid(record.ticket_review, "There is no ticket to review.");
          Object.assign(record, {ticket_review: decision, reviewed_at: timestamp()});
        }
        await run(db, "UPDATE days SET claim=? WHERE employee=? AND day=?", serialize(record), employee.id, day);
      });
      break;
    }
    default: return null;
  }
  return {saved: true};
}

export async function correctReport(db, roster, actor, data) {
  const employee = roster.get(actor === "@admin" ? data.employee : actor);
  requireValid(employee, "Choose an employee.");
  const day = reportingDay(data.day, employee);
  await transaction(db, async () => {
    const row = await get(db, "SELECT claim,ended FROM days WHERE employee=? AND day=?", employee.id, day);
    requireValid(row?.claim && row.ended, "A submitted report is required.");
    if (actor === "@admin") {
      const result = await run(db, "UPDATE report_corrections SET status='Reviewed' WHERE employee=? AND day=? AND status='Pending'",
        employee.id, day);
      requireValid(result.changes, "There is no pending correction request.");
    } else {
      const reason = words(data.reason, "a correction reason", 100);
      const result = await run(db, "INSERT INTO report_corrections VALUES(?,?,?,'Pending',?) ON CONFLICT(employee,day) DO NOTHING",
        employee.id, day, reason, timestamp());
      requireValid(result.changes, "A correction request already exists for this report.");
    }
  });
  return {saved: true};
}
