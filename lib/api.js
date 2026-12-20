import { accessMap, correctReport, employeeDirectory, onboardingReviews, overview, reviewRecord, updateAdmin } from "./admin.js";
import { draftReport, exportReports, filesFrom, leaveSummary, records, saveDay } from "./reports.js";
import { adminProfile, asJSON, blocked, canView, digestMatches, employees, enabled, get, hash, managers, openStore,
  rosterAdmin, run, saveEmployee, serialize, staffList, subordinates, token, transaction } from "./store.js";
import { birthPassword, BUS_TRAIN_RATE, dayOff, Invalid, IST, monthPattern, phoneNumber, profileReview,
  requireValid, shift, TICKET_MIN_KM, timestamp, today } from "./rules.js";

const maxBody = 44 * 1024 * 1024;
const excelType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const standardHeaders = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"};
const json = (value, status = 200, headers = {}) => Response.json(value, {status, headers: {...standardHeaders, ...headers}});
const problem = (error, status) => json({error}, status);
const binary = (bytes, type, headers = {}) => new Response(new Uint8Array(bytes), {headers: {
  ...standardHeaders, "Content-Type": type, ...headers}});
const attachment = name => "attachment; filename*=UTF-8''" + encodeURIComponent(name).replaceAll("'", "%27");

function sessionToken(request) {
  return /(?:^|;\s*)session=([A-Za-z0-9_-]+)(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "";
}

function cookie(value, seconds, secure) {
  return `session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
}

function actorFor(db, roster, tokenValue) {
  const row = get(db, `SELECT s.actor, a.employee, c.pan, r.pan AS roster_pan FROM sessions s
    LEFT JOIN admin_sessions a ON a.token=s.token
    LEFT JOIN named_admin_codes c ON c.employee=a.employee
    LEFT JOIN roster_profiles r ON r.id=a.employee
    WHERE s.token=? AND s.expires>?`, tokenValue, Date.now() / 1000);
  if (!row) return {id: null, admin: null};
  if (row.actor !== "@admin") return {id: enabled(roster.get(row.actor)) && !blocked(db, row.actor) ? row.actor : null, admin: null};
  if (!row.employee) {
    const admin = adminProfile(roster);
    return {id: admin ? "@admin" : null, admin};
  }
  const employee = roster.get(row.employee);
  if (!employee || !digestMatches(row.pan, row.roster_pan) || blocked(db, row.employee)) return {id: null, admin: null};
  const {id, name, email, designation} = employee;
  return {id: "@admin", admin: {id, name, email, designation}};
}

function limited(db, source, limit, window) {
  const now = Math.floor(Date.now() / 1000);
  transaction(db, () => {
    run(db, "DELETE FROM sign_in_attempts WHERE timestamp<=?", now - 900);
    const {count} = get(db, "SELECT count(*) AS count FROM sign_in_attempts WHERE source=? AND timestamp>?", source, now - window);
    requireValid(count < limit, "Too many attempts. Try again later.");
    run(db, "INSERT INTO sign_in_attempts VALUES(?,?)", source, now);
  });
}

function signIn(db, roster, data, lookup, request, origin) {
  const url = new URL(origin);
  requireValid(url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Open Savion over HTTPS to sign in.");
  // Next supplies the forwarded chain at the server boundary. Ingress should replace client-supplied forwarding headers.
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  limited(db, `${lookup ? "lookup" : "login"}:${ip}`, 40, 300);
  const phone = phoneNumber(data.phone);
  let employee = phone ? [...roster.values()].find(item => item.phone === phone) : null;
  let admin;
  if (employee && !blocked(db, employee.id)) {
    const row = get(db, `SELECT c.*, r.pan AS roster_pan FROM named_admin_codes c
      JOIN roster_profiles r ON r.id=c.employee WHERE c.employee=?`, employee.id);
    if (row && digestMatches(row.pan, row.roster_pan)) admin = row;
    if (!admin && !enabled(employee)) employee = null;
  } else employee = null;
  if (lookup) return json({name: employee?.name ?? null});
  const password = birthPassword(data.dob);
  const error = "Check your mobile number and date of birth (DDMMYYYY).";
  requireValid(employee && password, error);
  const attempt = `account:${employee.id}`;
  limited(db, attempt, 5, 900);
  const saved = get(db, "SELECT * FROM birth_date_logins WHERE employee=?", employee.id);
  requireValid(saved && digestMatches(hash(password, saved.salt), saved.digest), error);
  const value = token();
  const expires = (Date.parse(shift(today(), 1)) - IST) / 1000;
  transaction(db, () => {
    const current = get(db, "SELECT digest FROM birth_date_logins WHERE employee=?", employee.id);
    requireValid(!blocked(db, employee.id) && digestMatches(current?.digest, saved.digest), error);
    if (admin) requireValid(get(db, "SELECT 1 FROM named_admin_codes WHERE employee=? AND digest=?", employee.id, admin.digest),
      "Administrator access changed. Try again.");
    run(db, "DELETE FROM sign_in_attempts WHERE source=?", attempt);
    run(db, "DELETE FROM sessions WHERE expires<=? OR token=?", Date.now() / 1000, sessionToken(request));
    run(db, "INSERT INTO sessions VALUES(?,?,?)", value, admin ? "@admin" : employee.id, expires);
    if (admin) run(db, "INSERT INTO admin_sessions VALUES(?,?)", value, employee.id);
  });
  return json({signed_in: true}, 200, {"Set-Cookie": cookie(value, Math.max(1, Math.floor(expires - Date.now() / 1000)),
    url.protocol === "https:")});
}

async function parseBody(request) {
  if (Number(request.headers.get("content-length") ?? 0) > maxBody) return null;
  const chunks = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBody) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  let data;
  try { data = size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; }
  catch { throw new Invalid("The request could not be read."); }
  requireValid(data && typeof data === "object" && !Array.isArray(data), "Expected a report object.");
  return data;
}

function sessionData(store, roster, actor, admin, review) {
  const {db, territories, holidays} = store;
  const employee = roster.get(actor) ?? null;
  const current = today();
  const managerMap = managers(db, roster);
  const access = accessMap(db);
  const team = employee ? subordinates(roster, managerMap, actor).map(member => {
    const manager_id = managerMap.get(member.id);
    return {id: member.id, name: member.name, designation: member.designation, headquarters: member.headquarters, manager_id,
      manager_name: roster.get(manager_id)?.name ?? null, status: access.get(member.id) ?? "Active"};
  }) : [];
  return {role: actor === "@admin" ? "admin" : actor ? "employee" : null, admin, employee, today: current,
    first_work_day: shift(current, -3), last_leave_day: shift(current, 7), onboarding: review,
    photo: Boolean(employee && get(db, "SELECT 1 FROM profile_photos WHERE employee=?", actor)),
    holiday: dayOff(current, holidays), holidays: employee ? holidays : {},
    profile_review: get(db, "SELECT status,note FROM profile_review_status WHERE employee=?", actor) ?? null,
    alternate_approved: Boolean(get(db, "SELECT 1 FROM alternate_email WHERE employee=? AND status='Approved'", actor)),
    manager_name: roster.get(managerMap.get(actor))?.name ?? null, team, territories: territories[actor] ?? {},
    bus_train_rate: BUS_TRAIN_RATE, ticket_min_km: TICKET_MIN_KM};
}

function onboard(store, employee, data) {
  const {db} = store;
  const review = {...profileReview(employee, data), territories: store.territories[employee.id] ?? {}};
  const image = data.photo == null ? null : filesFrom({ticket: [data.photo]})[0];
  requireValid(!image || ["image/jpeg", "image/png"].includes(image.type), "Upload a JPG or PNG profile photo.");
  transaction(db, () => {
    run(db, `INSERT INTO onboarding VALUES(?,?,?) ON CONFLICT(employee) DO UPDATE
      SET review=excluded.review,confirmed_at=excluded.confirmed_at`, employee.id, serialize(review), timestamp());
    run(db, "DELETE FROM profile_review_status WHERE employee=?", employee.id);
    if (image) run(db, "INSERT OR REPLACE INTO profile_photos VALUES(?,?,?)", employee.id, image.type, image.contents);
  });
  return {...review, photo: Boolean(image)};
}

async function workbookResponse(reports, includeRoster, origin, name) {
  return binary(await exportReports(reports, includeRoster, origin), excelType, {"Content-Disposition": attachment(name)});
}

async function dispatch(store, request, url, post, data, origin) {
  const {db} = store;
  const path = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  const roster = employees(db);
  if (post && ["/auth/code", "/auth/phone-lookup"].includes(path)) return signIn(db, roster, data, path.endsWith("lookup"), request, origin);
  if (post && path === "/auth/logout") {
    run(db, "DELETE FROM sessions WHERE token=?", sessionToken(request));
    return new Response(null, {status: 303, headers: {...standardHeaders, Location: "/",
      "Set-Cookie": cookie("", 0, origin.startsWith("https:"))}});
  }
  const identity = actorFor(db, roster, sessionToken(request));
  const actor = identity.id;
  const employee = roster.get(actor);
  const review = employee ? reviewRecord(get(db, "SELECT review FROM onboarding WHERE employee=?", actor)?.review) : null;
  if (!post && path === "/api/session") return json(sessionData(store, roster, actor, identity.admin, review));
  if (!actor) return problem("Sign in to continue.", 401);

  if (!post && path === "/api/doctors" && employee) {
    const query = (q.q || "").trim().toLowerCase().slice(0, 120);
    return json(query ? store.doctors.filter(item => (item.name + " " + item.location).toLowerCase().includes(query)).slice(0, 10) : []);
  }
  if (!post && path === "/api/profile-photo" && employee) {
    const photo = get(db, "SELECT type,contents FROM profile_photos WHERE employee=?", actor);
    return photo ? binary(photo.contents, photo.type) : problem("No profile photo.", 404);
  }
  if (post && path === "/api/onboarding" && employee) return json(onboard(store, employee, data));
  if (!post && path.startsWith("/file/")) {
    const file = get(db, "SELECT * FROM files WHERE id=?", path.split("/").at(-1));
    return file && canView(db, roster, actor, file.employee) ? binary(file.contents, file.type,
      {"Content-Disposition": attachment(file.name)}) : problem("Attachment unavailable.", 404);
  }
  if (actor === "@admin") {
    if (!post && path === "/api/employees") return json(employeeDirectory(db, roster));
    if (!post && path === "/api/admin-overview") return json(overview(db, roster, q.month));
    if (!post && path === "/api/onboarding-review") return json(onboardingReviews(db, roster));
    if (path === "/api/employee-profile") {
      if (post) return json({id: saveEmployee(db, roster, data)});
      const target = roster.get(q.employee);
      requireValid(target && !rosterAdmin(target), "Choose an employee.");
      return json({...target, manager_id: managers(db, roster).get(target.id)});
    }
    if (post) {
      const updated = updateAdmin(db, roster, path, data);
      if (updated) return json(updated);
    }
  }
  if (post && path === "/api/day" && employee) {
    requireValid(review, "Confirm your employee profile before reporting.");
    saveDay(store, employee, data);
    return json({saved: true});
  }
  if (employee && path === "/api/report-draft") {
    requireValid(review, "Confirm your employee profile before reporting.");
    return json(draftReport(store, employee, post ? data : q, post));
  }
  if (post && path === "/api/report-correction") return json(correctReport(db, roster, actor, data));
  if (path === "/api/leave-summary" && (!post || actor === "@admin")) {
    const selectors = post ? data : q;
    const id = selectors.employee || (employee ? actor : null);
    requireValid(typeof selectors.month === "string" && monthPattern.test(selectors.month) && roster.has(id),
      "Choose a valid employee and month.");
    if (!canView(db, roster, actor, id)) return problem("You are not authorized to view this employee.", 403);
    return json(leaveSummary(db, id, selectors.month, post ? data : null));
  }
  if (!post && actor === "@admin" && path === "/api/export-month") {
    requireValid(monthPattern.test(q.month || ""), "Choose a valid month.");
    const staff = staffList(roster).sort((a, b) => a.name.localeCompare(b.name));
    const allowed = new Set(staff.map(item => item.id));
    let chosen;
    if (q.scope === "all") chosen = allowed;
    else if (q.scope === "group") {
      const group = get(db, "SELECT employees FROM reporting_groups WHERE name=?", q.group ?? null);
      chosen = new Set(asJSON(group?.employees, []).filter(id => allowed.has(id)));
    } else chosen = new Set(url.searchParams.getAll("employee"));
    requireValid(chosen.size && [...chosen].every(id => allowed.has(id)), "Select employees for this export.");
    const reports = staff.filter(item => chosen.has(item.id)).map(item => [item, records(db, item.id, q.month)]);
    return workbookResponse(reports, true, origin, `Savion-${q.month}-reporting.xlsx`);
  }
  if (!post && ["/api/month", "/api/export"].includes(path)) {
    const id = q.employee || (employee ? actor : null);
    requireValid(monthPattern.test(q.month || "") && roster.has(id), "Choose a valid employee and month.");
    if (!canView(db, roster, actor, id)) return problem("You are not authorized to view this employee.", 403);
    const data = records(db, id, q.month);
    if (path === "/api/month") return json(data);
    if (actor === "@admin") return workbookResponse([[roster.get(id), data]], false, origin, `Savion-${id}-${q.month}.xlsx`);
  }
  return problem("Not found.", 404);
}

export async function handle(request) {
  let store;
  try {
    const url = new URL(request.url);
    const origin = (process.env.SAVION_ORIGIN || url.origin).replace(/\/$/, "");
    const post = request.method === "POST";
    if (post && request.headers.get("origin") !== origin) return problem("Invalid request origin.", 403);
    const data = post ? await parseBody(request) : {};
    if (!data) return problem("Request is too large.", 413);
    store = await openStore();
    return await dispatch(store, request, url, post, data, origin);
  } catch (error) {
    if (error instanceof Invalid) return problem(error.message, 400);
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof RangeError) {
      if (process.env.SAVION_DEBUG === "1") console.error(error);
      return problem("The request could not be read.", 400);
    }
    console.error(process.env.SAVION_DEBUG === "1" ? error : "Savion request failed. Check configuration and database permissions.");
    return problem("The server could not complete the request.", 500);
  } finally {
    store?.db.close();
  }
}
