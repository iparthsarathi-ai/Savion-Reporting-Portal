import ExcelJS from "exceljs";
import { all, asJSON, get, run, serialize, token, transaction } from "./store.js";
import { amount, claim, entryDay, LEAVE_CATEGORIES, leaveEntry, monthDays, requireValid, timestamp, today, visitedDoctors } from "./rules.js";

const draftFields = ["category", "doctors", "chemists", "pob", "pob_products", "mode", "km", "car_rate",
  "basis", "one_way", "fare", "travel_description", "travel_from", "travel_to", "arrears", "mobile", "other",
  "other_amount", "other_description", "town", "missing_town"];
const formats = [[Buffer.from("%PDF-"), "application/pdf"], [Buffer.from([255, 216, 255]), "image/jpeg"],
  [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), "image/png"]];

export function filesFrom(data) {
  return ["ticket", "bills"].flatMap(kind => {
    const items = data[kind] ?? [];
    requireValid(Array.isArray(items) && items.length <= (kind === "ticket" ? 1 : 5),
      "Attach at most one ticket and five bills.");
    return items.map(item => {
      requireValid(typeof item?.name === "string" && typeof item.content === "string" &&
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.content),
      "An attachment could not be read.");
      const name = item.name.split(/[/\\]/).at(-1).slice(0, 120);
      const contents = Buffer.from(item.content, "base64");
      const type = formats.find(([signature]) => contents.subarray(0, signature.length).equals(signature))?.[1];
      requireValid(name && type && contents.length <= 5 * 1024 * 1024,
        "Each attachment must be a PDF, JPG, or PNG of up to 5 MB.");
      return {id: token(18), kind, name, type, contents};
    });
  });
}

function checkReport(store, employee, day, row, data, uploads) {
  requireValid(row?.started && !row.ended, "An open start check-in is required.");
  requireValid(!row.leave_record, "This date already has recorded leave.");
  return claim(data, employee, day, uploads, store.territories[employee.id] ?? {});
}

export async function draftReport(store, employee, data, post) {
  const {db, holidays} = store;
  const day = entryDay(data.day, employee, "work", holidays);
  const key = [employee.id, day];
  const uploads = post ? filesFrom(data) : [];
  const work = async () => {
    const row = await get(db, "SELECT * FROM days WHERE employee=? AND day=?", ...key);
    if (post && data.action === "preview") {
      return {report: checkReport(store, employee, day, row, data, uploads),
        attachments: uploads.map(({kind, name}) => ({kind, name}))};
    }
    requireValid(row?.started && !row.ended, "An open start check-in is required.");
    const prior = await get(db, "SELECT content,saved_at FROM report_drafts WHERE employee=? AND day=?", ...key);
    if (!post) return prior ? {content: asJSON(prior.content), saved_at: prior.saved_at} : {};
    requireValid(data.action === "save", "Choose a draft action.");
    const payload = Object.fromEntries(draftFields.filter(field => typeof data[field] === "string" && data[field].length <= 4000)
      .map(field => [field, data[field]]));
    payload.doctor_visits = visitedDoctors(data.doctor_visits);
    const notes = asJSON(prior?.content)?.summary;
    if (notes) payload.summary = notes;
    for (const kind of ["ticket", "bills"]) {
      payload[kind] = uploads.filter(file => file.kind === kind)
        .map(({name, contents}) => ({name, content: contents.toString("base64")}));
    }
    const saved_at = timestamp();
    await run(db, "INSERT INTO report_drafts VALUES(?,?,?,?) ON CONFLICT(employee,day) DO UPDATE SET content=excluded.content,saved_at=excluded.saved_at", ...key, serialize(payload), saved_at);
    return {saved_at};
  };
  return post && data.action === "save" ? await transaction(db, work) : work();
}

export async function saveDay(store, employee, data) {
  const {db, holidays} = store;
  const action = data.action;
  const day = entryDay(data.day, employee, action, holidays);
  const key = [employee.id, day];
  const uploads = action === "checkout" ? filesFrom(data) : [];
  await transaction(db, async () => {
    await run(db, "INSERT INTO days(employee,day) VALUES(?,?) ON CONFLICT(employee,day) DO NOTHING", ...key);
    const row = await get(db, "SELECT * FROM days WHERE employee=? AND day=?", ...key);
    if (action === "leave") {
      requireValid(!row.leave_record, "Leave has already been recorded for this date.");
      const absence = leaveEntry(data, employee, day);
      requireValid(!row.started && !row.claim, "This leave overlaps recorded work.");
      await run(db, "UPDATE days SET leave_record=? WHERE employee=? AND day=?", serialize(absence), ...key);
    } else if (action === "start") {
      requireValid(!row.started && !row.leave_record, "Start check-in is unavailable for this date.");
      await run(db, "UPDATE days SET started=? WHERE employee=? AND day=?", timestamp(), ...key);
    } else if (action === "checkout") {
      const report = checkReport(store, employee, day, row, data, uploads);
      await run(db, "UPDATE days SET ended=?,claim=? WHERE employee=? AND day=?", timestamp(), serialize(report), ...key);
      for (const file of uploads) await run(db, "INSERT INTO files VALUES(?,?,?,?,?,?,?)",
        file.id, ...key, file.kind, file.name, file.type, file.contents);
      await run(db, "DELETE FROM report_drafts WHERE employee=? AND day=?", ...key);
    } else requireValid(false, "Unknown reporting action.");
  });
}

export async function records(db, employee, period) {
  return (await recordsForEmployees(db, [employee], period)).get(employee);
}

export async function recordsForEmployees(db, employees, period) {
  const result = new Map(employees.map(id => [id, []]));
  if (!employees.length) return result;
  const placeholders = employees.map(() => "?").join(",");
  const filter = `WHERE employee IN (${placeholders}) AND day LIKE ?`;
  const scope = [...employees, period + "-%"];
  const days = await all(db, `SELECT * FROM days ${filter} ORDER BY employee,day`, ...scope);
  const key = row => JSON.stringify([row.employee, row.day]);
  const files = new Map();
  for (const row of await all(db, `SELECT employee,day,id,kind,name FROM files ${filter} ORDER BY day,kind,id`, ...scope)) {
    const id = key(row);
    if (!files.has(id)) files.set(id, []);
    files.get(id).push({id: row.id, kind: row.kind, name: row.name});
  }
  const corrections = new Map((await all(db,
    `SELECT employee,day,reason,status,requested_at FROM report_corrections ${filter}`, ...scope))
    .map(row => [key(row), {reason: row.reason, status: row.status, requested_at: row.requested_at}]));
  for (const row of days) {
    const report = asJSON(row.claim);
    if (report?.category === "X Station") report.category = "EX Station";
    const id = key(row);
    result.get(row.employee).push({...row, claim: report, leave_record: asJSON(row.leave_record),
      files: files.get(id) ?? [], correction: corrections.get(id) ?? null});
  }
  return result;
}

export async function leaveSummary(db, employee, month, submitted) {
  const year = month.slice(0, 4);
  if (submitted) {
    const allowance = (value, name, max) => {
      const days = amount(value, name, {optional: true});
      requireValid(days == null || (days <= max && Number.isInteger(days * 2)),
        `Enter ${name.toLowerCase()} in whole or half days, up to ${max}.`);
      return days;
    };
    const payroll = allowance(submitted.loss_of_pay, "Loss-of-pay days", monthDays(month));
    const allowances = Object.fromEntries(LEAVE_CATEGORIES.map(key => [key, allowance(submitted[key], key + " allowance", 366)]));
    await transaction(db, async () => {
      await run(db, "INSERT INTO annual_leave VALUES(?,?,?) ON CONFLICT(employee,year) DO UPDATE SET allowances=excluded.allowances", employee, year, serialize(allowances));
      await run(db, "INSERT INTO monthly_loss_of_pay VALUES(?,?,?) ON CONFLICT(employee,month) DO UPDATE SET days=excluded.days", employee, month, payroll);
      if (payroll == null) await run(db, "DELETE FROM payroll_confirmation WHERE employee=? AND month=?", employee, month);
      else await run(db, "INSERT INTO payroll_confirmation VALUES(?,?,?) ON CONFLICT(employee,month) DO UPDATE SET confirmed_at=excluded.confirmed_at", employee, month, timestamp());
    });
  }
  const used = Object.fromEntries(LEAVE_CATEGORIES.map(key => [key, 0]));
  let probation = 0, uncategorized = 0;
  const current = today();
  const history = (await all(db, "SELECT day,leave_record FROM days WHERE employee=? AND day LIKE ? AND leave_record IS NOT NULL ORDER BY day DESC",
    employee, year + "-%")).map(({day, leave_record}) => {
    const leave = asJSON(leave_record);
    const days = leave.duration === "half" ? 0.5 : 1;
    const scheduled = day > current;
    if (!scheduled) {
      if (leave.type === "Leave During Probation") probation += days;
      else if (Object.hasOwn(used, leave.category)) used[leave.category] += days;
      else uncategorized += days;
    }
    return {day, category: leave.category ?? leave.type, duration: leave.duration, status: scheduled ? "Scheduled" : "Recorded"};
  });
  const allowances = asJSON((await get(db, "SELECT allowances FROM annual_leave WHERE employee=? AND year=?", employee, year))?.allowances, {});
  return {year, month, probation, uncategorized, history,
    total: Object.values(used).reduce((sum, days) => sum + days, probation + uncategorized),
    loss_of_pay: (await get(db, "SELECT days FROM monthly_loss_of_pay WHERE employee=? AND month=?", employee, month))?.days ?? null,
    payroll_confirmed_at: (await get(db, "SELECT confirmed_at FROM payroll_confirmation WHERE employee=? AND month=?", employee, month))?.confirmed_at ?? null,
    categories: Object.fromEntries(Object.entries(used).map(([key, count]) => [key, {used: count,
      allowance: allowances[key] ?? null, remaining: allowances[key] == null ? null : Math.max(0, allowances[key] - count)}]))};
}

const expenseHeaders = ["Employee ID", "Employee Name", "Designation", "Headquarters", "Date", "Work Category",
  "Duration", "Doctors Visited / Previous Work Summary", "Doctor Count", "Chemist Count", "Full-Day D.A.", "D.A. Claimed",
  "Travel Mode", "Travel Description", "Actual KM", "One-Way KM", "Mileage Rate", "Ticket Fare", "Travel Allowance Claimed",
  "Ticket Review", "Travel Allowance Payable", "Salary Arrears", "Mobile Recharge", "Other Expenses", "Expense Description",
  "Total Payable", "Remark", "Travelling from", "Travelling to", "POB products received"];
const expenseKeys = ["category", "duration", "summary", "doctors", "chemists", "full_da", "da", "mode",
  "travel_description", "km", "one_way", "travel_rate", "fare", "travel", "ticket_review"];

export async function exportReports(reports, includeRoster, origin) {
  const workbook = new ExcelJS.Workbook();
  const expense = workbook.addWorksheet("Field Travel Expense Statement");
  const attendance = workbook.addWorksheet("Attendance");
  const leaves = workbook.addWorksheet("Leave");
  const attachments = workbook.addWorksheet("Attachments");
  const roster = includeRoster && workbook.addWorksheet("Employees");
  const employeeName = includeRoster ? ["Employee Name"] : [];
  expense.addRow(expenseHeaders);
  attendance.addRow(["Employee ID", "Date", "Start Check-in (IST)", "End Check-in (IST)", "Work Duration", ...employeeName]);
  leaves.addRow(["Employee ID", "Date", "Leave Type", "Duration", "Reason", "Probation End", ...employeeName]);
  attachments.addRow(["Employee ID", "Date", "Attachment Type", "File", ...employeeName]);
  if (roster) roster.addRow(["Employee ID", "Employee Name", "Designation", "Headquarters"]);
  for (const [employee, entries] of reports) {
    const {id, name, designation, headquarters, probation_end} = employee;
    const nameColumn = includeRoster ? [name] : [];
    if (roster) roster.addRow([id, name, designation, headquarters]);
    for (const row of entries) {
      const {day, claim: report, leave_record: absence} = row;
      if (row.started) attendance.addRow([id, day, row.started, row.ended, report?.duration, ...nameColumn]);
      if (absence) leaves.addRow([id, day, absence.category ?? absence.type, absence.duration, absence.reason, probation_end, ...nameColumn]);
      if (!report) continue;
      const payable = [null, undefined, "Approved"].includes(report.ticket_review) ? report.travel : 0;
      const total = payable + ["da", "arrears", "mobile", "other_amount"].reduce((sum, key) => sum + (report[key] || 0), 0);
      const evidence = row.files.length ? {text: "Open ticket / bills",
        hyperlink: origin + "/evidence?" + new URLSearchParams({employee: id, day})} : null;
      expense.addRow([id, name, designation, headquarters, day, ...expenseKeys.map(key => report[key]), payable,
        report.arrears, report.mobile, report.other_amount, report.other_description, Math.round(total * 100) / 100, evidence,
        report.travel_from, report.travel_to, report.pob_products ? report.pob_products.join("\n") || "None received" : null]);
      for (const file of row.files) attachments.addRow([id, day, file.kind === "ticket" ? "Ticket" : "Bill",
        {text: file.name, hyperlink: origin + "/file/" + encodeURIComponent(file.id)}, ...nameColumn]);
    }
  }
  for (const sheet of workbook.worksheets) {
    sheet.views = [{state: "frozen", xSplit: 2, ySplit: 1}];
    sheet.autoFilter = {from: {row: 1, column: 1}, to: {row: sheet.rowCount, column: sheet.columnCount}};
    sheet.getRow(1).eachCell((cell, column) => {
      cell.fill = {type: "pattern", pattern: "solid", fgColor: {argb: "FF174D49"}};
      cell.font = {color: {argb: "FFFFFFFF"}, bold: true};
      sheet.getColumn(column).width = Math.min(38, Math.max(16, cell.text.length + 3));
    });
  }
  return workbook.xlsx.writeBuffer();
}
