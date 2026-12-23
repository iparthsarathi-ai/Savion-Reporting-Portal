"use strict";

const app = document.querySelector("#app");
const notice = document.querySelector("#notice");
const logout = document.querySelector("#logout");
const nav = document.querySelector("#nav");
const evidence = new URLSearchParams(location.search);
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const escape = value => String(value ?? "").replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const leaveCategories = ["Casual Leave", "Sick Leave", "Privileged Leave"];
let session, selectedDay, selectedMonth, selectedEmployee, selectedTeamMember, adminSearch = "", adminFilter = "all", adminPanel = "overview", noticeTimer, updateId = 0;
const profileLabels = {
  headquarters: "Headquarters", joined: "Date of joining", probation_end: "Probation ends",
  HQ: "HQ full-day D.A. (₹)", "EX Station": "EX Station full-day D.A. (₹)",
  Outstation: "Outstation full-day D.A. (₹)", bike: "Bike T.A. (₹/km)", bus_train: "Bus and train T.A. (₹/km)"
};

// Loader: a bar for every request, plus a button spinner and label while data is being saved.
let requests = 0, settle, pressed;
const saving = document.querySelector("#saving");
document.addEventListener("click", event => { pressed = event.target.closest("button"); }, true);

function savingLabel(path, data) {
  if (path === "/auth/phone-lookup") return "";
  if (path === "/auth/code") return "Signing in…";
  if (path === "/auth/logout") return "Signing out…";
  if (data?.action === "preview") return "Checking your report…";
  return data?.action === "checkout" ? "Submitting your report…" : "Saving…";
}

async function track(label, work) {
  clearTimeout(settle);
  requests++;
  document.body.classList.add("busy");
  if (label) {
    message("");
    saving.textContent = label;
    document.body.classList.add("saving");
    pressed?.classList.add("spin");
  }
  try { return await work(); }
  finally {
    // Saving is followed by a refresh, so wait a moment before clearing the loader.
    if (--requests === 0) settle = setTimeout(() => {
      document.body.classList.remove("busy", "saving");
      saving.textContent = "";
      document.querySelectorAll(".spin").forEach(button => button.classList.remove("spin"));
    }, 60);
  }
}

async function api(path, data) {
  return track(data === undefined ? "" : savingLabel(path, data), () => request(path, data));
}

async function request(path, data) {
  const response = await fetch(path, data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
  });
  // The hosting platform can reject a request before it reaches Savion, with a plain-text body.
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || (response.status === 413 ?
    "The attachments are too large to send together. Use smaller files." : "The request failed. Try again."));
  return result;
}

function message(text, failed = false) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.classList.toggle("failed", failed);
  if (text && !failed) noticeTimer = setTimeout(() => { notice.textContent = ""; }, 7000);
}

function input(name, label, options = "") {
  return `<label>${label}<input name="${name}" ${options}></label>`;
}

function number(name, label, options = "") {
  return input(name, label, `type="number" inputmode="decimal" min="0" step="0.01" ${options}`);
}

function select(name, label, choices) {
  return `<label>${label}<select name="${name}" required>${choices}</select></label>`;
}

function toggle(box, visible) {
  box.hidden = !visible;
  box.querySelectorAll("input,select,textarea").forEach(control => { control.disabled = !visible; });
}

function query(month, employee) {
  return new URLSearchParams({ month, ...(employee ? { employee } : {}) });
}

function links(files) {
  return files.map(file => `<a class="attachment" href="/file/${encodeURIComponent(file.id)}">${file.kind === "ticket" ? "Ticket" : "Bill"} · ${escape(file.name)}</a>`).join("");
}

function leaveTotals(rows, type) {
  return rows.reduce((total, row) => total + (row.day <= session.today && row.leave_record?.type === type ?
    row.leave_record.duration === "full" ? 1 : .5 : 0), 0);
}

function dateLabel(value) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(value + "T00:00:00Z"));
}

function dayOff(day) {
  return session.holidays?.[day] || (new Date(day + "T00:00:00Z").getUTCDay() === 0 ? "Sunday" : null);
}

function availableDays(start, end) {
  const days = [];
  const cursor = new Date(start + "T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) <= end) {
    const day = cursor.toISOString().slice(0, 10);
    if (!dayOff(day)) days.push(day);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function dayOffCard(day, name) {
  return `<section class="day-off stage">
    <p>${dateLabel(day)} · ${escape(name)}</p><h2>Reporting is closed for this date</h2>
    <p>Enjoy the break. You can report again on the next working day.</p></section>`;
}

function reportSummary(report) {
  const lines = [
    ["Work category", report.category], ["Work location", report.town],
    ["Duration", report.duration === "half" ? "Half day" : null],
    ["Doctors visited", report.doctors], ["Chemists visited", report.chemists],
    ["POB products received", report.pob_products ? (report.pob_products.join(", ") || "None received") : null],
    ["Travelling from", report.travel_from], ["Travelling to", report.travel_to],
    ["Distance", report.km == null ? null : report.km + " km"], ["Travel mode", report.mode],
    ["Daily allowance (D.A.)", currency.format(report.da)],
    ["Travel allowance (T.A.)", currency.format(report.travel) + (report.ticket_review ? " · Ticket " + report.ticket_review : "")],
    ["Other expenses", currency.format(report.other_amount || 0)], ["Expense description", report.other_description],
    ["Salary arrears", report.arrears == null ? null : currency.format(report.arrears)],
    ["Mobile recharge", report.mobile == null ? null : currency.format(report.mobile)]
  ];
  return `<dl class="report-summary">${lines.filter(([, value]) => value != null).map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl>
    ${report.summary ? `<h3>${Array.isArray(report.doctor_visits) ? "Doctors visited" : "Previous report notes"}</h3>
      ${report.doctor_visits?.length ? `<ul>${report.doctor_visits.map(doctor =>
        `<li>${escape(doctor.name)} · ${escape(doctor.location)}</li>`).join("")}</ul>` : `<p>${escape(report.summary)}</p>`}` : ""}`;
}

function history(rows, admin = false) {
  return rows.slice().reverse().map(row => {
    const leave = row.leave_record;
    const report = row.claim;
    const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" }).format(new Date(row.day + "T00:00:00Z"));
    const claimed = report ? report.da + report.travel + (report.other_amount || 0) + (report.arrears || 0) + (report.mobile || 0) : 0;
    const title = leave ? (!admin && leave.type === "Leave During Probation" ? "Leave" : (leave.category || leave.type)) :
      report ? report.category + (report.town ? " · " + report.town : "") : "Day started";
    const line = (label, value) => value ? `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>` : "";
    return `<article class="entry record">
      <div class="record-date"><strong>${Number(row.day.slice(8))}</strong><small>${weekday}</small></div>
      <div class="record-body">
        <div class="record-title"><h3>${escape(title)}</h3>${report ? `<strong>${currency.format(claimed)}</strong>` : ""}</div>
        <div class="chips">
          ${leave ? chip(leave.duration === "half" ? "Half day" : "Full day", "badge-leave") : ""}
          ${leave && row.day > session.today ? chip("Scheduled", "badge-pending") : ""}
          ${report?.duration === "half" ? chip("Half day") : ""}
          ${row.started && !row.ended ? chip("Not submitted", "badge-pending") : ""}
          ${row.started && row.started.slice(0, 10) !== row.day ? chip("Recorded later", "badge-neutral") : ""}
          ${report?.ticket_review ? chip("Ticket " + report.ticket_review.toLowerCase(), reviewTone(report.ticket_review)) : ""}
          ${report?.town_review ? chip("Town " + report.town_review.toLowerCase(), reviewTone(report.town_review)) : ""}
          ${row.correction ? chip("Correction " + row.correction.status.toLowerCase(), reviewTone(row.correction.status)) : ""}
        </div>
        <dl>
          ${line("Time", row.started ? !row.ended ? `Started ${row.started.slice(11, 16)} IST` :
            row.ended.slice(0, 10) === row.day ? `${row.started.slice(11, 16)} to ${row.ended.slice(11, 16)} IST` :
              `Started ${row.started.slice(11, 16)}, submitted ${dateLabel(row.ended.slice(0, 10))} at ${row.ended.slice(11, 16)} IST` : "")}
          ${line("Reason", leave?.reason)}
          ${report ? line("Visits", `${plural(report.doctors, "doctor")}, ${plural(report.chemists, "chemist")}`) + line("Doctors", report.summary) +
            line("POB", report.pob_products ? report.pob_products.join(", ") || "None received" : "") +
            line("Allowances", `D.A. ${currency.format(report.da)}, travel ${currency.format(report.travel)}`) +
            line("Route", report.travel_from && report.travel_to ? `${report.travel_from} to ${report.travel_to}` : "") +
            line("Ticket", report.ticket_review ? `${report.one_way} km one way` : "") : ""}
          ${line("Correction", row.correction?.reason)}
        </dl>
        ${row.files.length ? `<div class="actions">${links(row.files)}</div>` : ""}
        ${admin ? `<div class="actions">
          ${row.correction?.status === "Pending" ? `<button class="quiet" data-correction="${escape(row.day)}">Mark correction reviewed</button>` : ""}
          ${report?.town_review === "Pending" ? `<button data-town="Approved" data-day="${escape(row.day)}">Approve town</button>
            <button class="quiet" data-town="Rejected" data-day="${escape(row.day)}">Reject town</button>` : ""}
          ${report?.ticket_review ? `<button data-review="Approved" data-day="${escape(row.day)}">Approve ticket</button>
            <button class="quiet" data-review="Rejected" data-day="${escape(row.day)}">Reject ticket</button>` : ""}</div>` : ""}
      </div></article>`;
  }).join("") || '<p class="empty">No records for this month.</p>';
}

function bindForm(form, work) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.submitter;
    if (button) button.disabled = true;
    message("");
    try {
      await work(new FormData(form), button);
    } catch (error) {
      message(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

async function signedOut() {
  navigation();
  app.innerHTML = `<section class="sign-in stage">
    <div class="sign-in-art">
      <div><h1>Your field day, reported in minutes</h1>
        <p>Attendance, doctor visits, expenses and leave for Savion Life Sciences.</p></div>
      <svg viewBox="0 0 560 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <circle cx="440" cy="84" r="40" fill="#d9f2a4"/>
        <path d="M0 176C90 112 170 120 262 168S450 110 560 138V300H0Z" fill="#1a8490"/>
        <path d="M0 226C120 168 230 196 320 224S480 190 560 204V300H0Z" fill="#418226"/>
        <path d="M0 264C140 226 300 284 560 246V300H0Z" fill="#6bb100"/>
        <path d="M104 254C160 206 196 262 276 224S398 168 470 200" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 14"/>
        <g><path d="M236 222V166h80v56Z" fill="#fff"/><path d="M290 222V166h26v56Z" fill="#d3ecee"/><path d="M226 168l50-30 50 30Z" fill="#012b30"/>
          <path d="M268 178h14v10h10v14h-10v10h-14v-10h-10v-14h10Z" fill="#03737e"/></g>
        <g fill="#1bb8e5"><path d="M104 250c-20-26-26-34-26-46a26 26 0 0 1 52 0c0 12-6 20-26 46Z"/><circle cx="104" cy="204" r="10" fill="#fff"/></g>
        <g fill="#d9f2a4"><path d="M470 198c-16-20-21-27-21-37a21 21 0 0 1 42 0c0 10-5 17-21 37Z"/><circle cx="470" cy="161" r="8" fill="#023f46"/></g>
      </svg>
    </div>
    <div class="sign-in-form">
      <img class="logo" src="/savion-logo.png" alt="Savion Lifesciences" width="398" height="398">
      <h2>Sign in</h2>
      <p class="muted">Use the mobile number registered with Savion.</p>
      ${session?.holiday ? `<p class="note">Reporting is closed today (${escape(session.holiday)}). You can still sign in to view your records.</p>` : ""}
      <form id="code-login" class="form-grid">
        ${input("phone", "Mobile number", 'required type="tel" maxlength="20" autocomplete="tel" placeholder="10-digit number"')}
        <p id="phone-name" role="status"></p>
        <div id="phone-code" class="form-grid" hidden>
          ${input("dob", "Date of birth (DDMMYYYY)", 'required disabled type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="current-password"')}
          <button>Sign in</button>
        </div>
      </form></div></section>`;
  const form = document.querySelector("#code-login");
  const phone = form.elements.phone;
  const dob = form.elements.dob;
  const name = document.querySelector("#phone-name");
  const codeFields = document.querySelector("#phone-code");
  let timer;
  let lookup = 0;
  phone.addEventListener("input", () => {
    clearTimeout(timer);
    const request = ++lookup;
    const number = phone.value.replace(/[\s()-]/g, "").replace(/^\+91/, "");
    name.textContent = "";
    dob.value = "";
    toggle(codeFields, false);
    if (!/^[0-9]{10}$/.test(number)) return;
    name.textContent = "Checking…";
    timer = setTimeout(async () => {
      try {
        const result = await api("/auth/phone-lookup", { phone: number });
        if (request !== lookup) return;
        name.textContent = result.name || "This mobile number is unavailable for sign-in.";
        toggle(codeFields, Boolean(result.name));
        if (result.name) dob.focus();
      } catch (error) {
        if (request === lookup) name.textContent = error.message;
      }
    }, 250);
  });
  bindForm(form, async data => {
    if (codeFields.hidden) return;
    await api("/auth/code", Object.fromEntries(data));
    await boot();
  });
}

function profileDifferences(differences) {
  return Object.entries(differences).map(([key, value]) =>
    `<li>${escape(profileLabels[key])} · Entered ${escape(value.submitted)} · On file ${escape(value.official)}</li>`).join("");
}

notice.onclick = () => message("");

function confirmProfile(step = 0, draft = {}) {
  const employee = session.employee;
  const rates = Object.entries(employee.rates).filter(([, value]) => value !== null);
  const identity = { headquarters: employee.headquarters, joined: employee.joined, probation_end: employee.probation_end };
  const remaining = Math.max(0, (Date.parse(employee.probation_end) - Date.parse(session.today)) / 86400000);
  const mileage = employee.bike === null ? {} : { bike: employee.bike, bus_train: session.bus_train_rate };
  const values = { ...identity, ...Object.fromEntries(rates), ...mileage, ...draft };
  const stages = ["Your employee details", "Your work locations", "Your D.A. and T.A.", "Add a profile photo"];
  const fields = (keys, extra = "") => `<div class="grid">${keys.map(key => {
    const attrs = `value="${escape(values[key])}" required readonly`;
    if (key === "headquarters") return input(key, profileLabels[key], attrs + ' maxlength="120"');
    if (key === "joined" || key === "probation_end") {
      const label = key === "probation_end" && remaining ? `Probation ends (${remaining} ${remaining === 1 ? "day" : "days"} left)` :
        profileLabels[key];
      return input(key, label, attrs + ' type="date"');
    }
    return number(key, profileLabels[key], attrs);
  }).join("")}</div>${extra}`;
  const locations = category => {
    if (employee.rates[category] === null) return '<p class="muted">Not applicable to your profile.</p>';
    const assigned = session.territories[category] || [];
    if (!assigned.length) return '<p class="muted">Savion has yet to provide the locations for this category.</p>';
    return `<ul class="locations">${assigned.map(place => `<li>${escape(place)}</li>`).join("")}</ul>`;
  };
  const screens = [
    `<dl class="identity"><div><dt>Name</dt><dd>${escape(employee.name)}</dd></div>
      <div><dt>Employee code</dt><dd>${escape(employee.id)}</dd></div>
      <div><dt>Designation</dt><dd>${escape(employee.designation)}</dd></div>
      <div><dt>Registered email</dt><dd>${escape(employee.email)}</dd></div></dl>${fields(Object.keys(identity))}`,
    `<div class="grid locations-grid">
      <section><h2>Headquarters</h2><p>${escape(values.headquarters)}</p></section>
      <section><h2>EX Station</h2>${locations("EX Station")}</section>
      <section><h2>Outstation</h2>${locations("Outstation")}</section></div>`,
    rates.length ? fields([...rates.map(([key]) => key), ...Object.keys(mileage)],
      `<p class="muted">EX Station uses actual round-trip distance. Outstation uses the distance travelled each day.
      Eligible ticket fares require more than ${session.ticket_min_km} km one way and an attached ticket.</p>`)
      : '<p class="muted">Office profile. Expense claims become available when Savion adds your allowance rates.</p>',
    `<p>Take a selfie or choose an existing photo. This is optional.</p>
      ${input("photo", "Profile photo", 'type="file" accept="image/jpeg,image/png" capture="user"')}`
  ];
  const canEdit = step === 0 || (step === 2 && rates.length);
  app.innerHTML = `<section class="stage setup">
    <div class="setup-progress" aria-label="Step ${step + 1} of ${stages.length}">
      ${stages.map((_, index) => `<span class="${index <= step ? "filled" : ""}"></span>`).join("")}</div>
    <section class="card"><p class="muted">Profile setup · Step ${step + 1} of ${stages.length}</p>
    <h1 tabindex="-1">${stages[step]}</h1>
    <form id="confirm-profile" class="form-grid">
      ${screens[step]}
      <div class="actions">
        ${step > 0 ? '<button type="button" class="quiet" id="profile-back">Back</button>' : ""}
        ${canEdit ? '<button type="button" class="quiet" id="profile-edit">Edit</button>' : ""}
        <button>${step === 3 ? "Finish setup" : "Confirm and continue"}</button>
      </div>
    </form></section></section>`;
  const form = document.querySelector("#confirm-profile");
  app.querySelector("h1").focus({ preventScroll: true });
  const capture = () => Object.fromEntries([...new FormData(form)].filter(([, value]) => typeof value === "string"));
  document.querySelector("#profile-back")?.addEventListener("click", () => confirmProfile(step - 1, { ...draft, ...capture() }));
  document.querySelector("#profile-edit")?.addEventListener("click", event => {
    const editable = form.querySelectorAll("input[readonly]");
    editable.forEach(control => { control.readOnly = false; });
    editable[0]?.focus();
    event.target.hidden = true;
    message("Any changes you submit go to Savion admin for review.");
  });
  bindForm(form, async data => {
    const next = { ...draft, ...capture() };
    if (step < 3) return confirmProfile(step + 1, next);
    const photo = data.get("photo");
    session.onboarding = await api("/api/onboarding", { ...values, ...(photo.size ? { photo: await attachment(photo) } : {}) });
    session.photo = session.onboarding.photo || session.photo;
    const differences = profileDifferences(session.onboarding.differences);
    app.innerHTML = `<section class="card stage"><h1>Profile setup is complete</h1>
      <p>You’re ready to use Savion’s daily reporting portal.</p>
      ${differences ? `<h2>Details sent for admin review</h2><ul>${differences}</ul>` : ""}
      <button id="go-home">Open dashboard</button></section>`;
    document.querySelector("#go-home").onclick = async () => {
      try { await dashboard(); } catch (error) { message(error.message, true); }
    };
  });
}

function workSummarySection(rows, calendar = "") {
  const work = { HQ: 0, "EX Station": 0, Outstation: 0 };
  let doctors = 0, chemists = 0;
  for (const { claim } of rows) {
    if (!claim) continue;
    if (Object.hasOwn(work, claim.category)) work[claim.category] += claim.duration === "half" ? .5 : 1;
    doctors += claim.doctors || 0;
    chemists += claim.chemists || 0;
  }
  const worked = Object.values(work).reduce((sum, days) => sum + days, 0);
  const groups = [["Headquarters", work.HQ, "hq"], ["EX Station", work["EX Station"], "ex"], ["Outstation", work.Outstation, "out"]];
  return `<section class="card work" aria-labelledby="work-heading">
    <div><h2 id="work-heading">Days worked</h2>
      <p class="figure">${worked}</p>
      <div class="split" aria-hidden="true">${groups.filter(([, days]) => days).map(([, days, tone]) =>
        `<span class="${tone}" style="flex:${days}"></span>`).join("")}</div>
      <dl class="lines">${groups.map(([label, days, tone]) =>
        `<div><dt><i class="${tone}"></i>${label}</dt><dd>${days}</dd></div>`).join("")}
        <div><dt>Doctors visited</dt><dd>${doctors}</dd></div><div><dt>Chemists visited</dt><dd>${chemists}</dd></div></dl></div>
    ${calendar}</section>`;
}

async function teamView() {
  const request = ++updateId;
  const team = session.team || [];
  if (!team.length) return dashboard();
  if (!team.some(member => member.id === selectedTeamMember)) selectedTeamMember = team[0].id;
  selectedMonth ||= session.today.slice(0, 7);
  const member = team.find(item => item.id === selectedTeamMember);
  const params = query(selectedMonth, member.id);
  const [rows, leave] = await Promise.all([api("/api/month?" + params), api("/api/leave-summary?" + params)]);
  if (request !== updateId) return;
  navigation("team");
  app.innerHTML = `<header class="page-head stage"><div><h1>Team reporting</h1>
      <p class="muted">Attendance, field reports and leave for the people who report to you.</p></div></header>
    <section class="card"><div class="grid">
      <label>Team member<select id="team-member">${team.map(emp =>
        `<option value="${escape(emp.id)}"${emp.id === member.id ? " selected" : ""}>${escape(emp.name)} · ${escape(emp.designation)} (${escape(emp.id)})${emp.status === "Blocked" ? " · Blocked" : ""}</option>`
      ).join("")}</select></label>
      ${input("month", "Reporting month", `id="team-month" type="month" value="${escape(selectedMonth)}"`)}
    </div>
    <p class="muted team-meta">${escape(member.designation)} · ${escape(member.headquarters)}${member.manager_name ? ` · Reports to ${escape(member.manager_name)}` : ""} · Access: ${escape(member.status)}</p>
    </section>
    ${workSummarySection(rows, monthCalendar(rows, selectedMonth))}
    <section class="card"><h2>Leave</h2>
      <dl class="lines"><div><dt>Leave taken in ${escape(leave.year)}</dt><dd>${days(leave.total)}</dd></div>
      <div><dt>Regular leave this month</dt><dd>${days(leaveTotals(rows, "Regular Leave"))}</dd></div>
      <div><dt>Loss-of-pay days this month</dt><dd>${leave.loss_of_pay ?? "Pending"}</dd></div></dl>
    </section>
    <section class="card"><h2>Monthly records</h2>${history(rows, false)}</section>`;
  document.querySelector("#team-member").onchange = async event => {
    selectedTeamMember = event.target.value;
    try { message(""); await teamView(); } catch (error) { message(error.message, true); }
  };
  document.querySelector("#team-month").onchange = async event => {
    if (!event.target.value) return;
    selectedMonth = event.target.value;
    try { message(""); await teamView(); } catch (error) { message(error.message, true); }
  };
}

async function dashboard() {
  const request = ++updateId;
  session = await api("/api/session");
  if (!session.employee) return boot();
  const today = session.today;
  const month = today.slice(0, 7);
  const earliest = session.employee.joined > session.first_work_day ? session.employee.joined : session.first_work_day;
  const reportDays = availableDays(earliest, today);
  const leaveDay = availableDays(today, session.last_leave_day)[0];
  const period = query(month);
  const [rows, leave] = await Promise.all([api("/api/month?" + period), api("/api/leave-summary?" + period)]);
  if (request !== updateId) return;
  navigation("home");
  const records = new Map(rows.map(row => [row.day, row]));
  const unfinished = reportDays.filter(day => day.startsWith(month) && !records.get(day)?.claim && !records.get(day)?.leave_record);
  const reportDay = unfinished.at(-1) || reportDays.at(-1);
  const current = records.get(today) || {};
  const status = session.holiday ? `It’s ${escape(session.holiday)}, so reporting is closed today.` :
    current.leave_record ? "You’re on leave today." : current.claim ? "Today’s report is submitted." :
      current.started ? `You started at ${escape(current.started.slice(11, 16))}. Submit your report when you finish.` : "You haven’t started today’s report.";
  const action = !unfinished.length ? "View latest report" : reportDay !== today ? `Report for ${dateLabel(reportDay).replace(/ \d{4}$/, "")}` :
    current.started ? "Finish today’s report" : "Start today’s report";
  const review = session.profile_review;
  const differences = Object.fromEntries(Object.entries(session.onboarding?.differences || {})
    .filter(([key]) => key !== "probation_end"));
  const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(today + "T00:00:00Z"));
  const firstName = session.employee.name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, "").trim().split(/\s+/)[0];
  app.innerHTML = `<section class="hero stage">
      ${session.photo ? '<img class="avatar" src="/api/profile-photo" alt="">' : ""}
      <div class="hero-text"><p>${dateLabel(today)}</p><h1>Hi ${escape(firstName)}</h1><p class="hero-status">${status}</p>
      <div class="actions">${reportDay ? `<button id="report-today">${action}</button>` : ""}
      ${leaveDay ? '<button id="record-leave-today" class="quiet">Apply for leave</button>' : ""}</div></div></section>
    ${session.alternate_approved ? '<p class="card">Alternate email approved.</p>' : ""}
    <h2 class="section-title">${monthName}</h2>
    ${workSummarySection(rows, monthCalendar(rows, month, { joined: session.employee.joined, open: reportDays }))}
    ${Object.keys(differences).length ? `<section class="card">
      <div class="record-title"><h2>Profile review</h2>${chip(review?.status || "Pending", reviewTone(review?.status))}</div>
      ${review?.note ? `<p>${escape(review.note)}</p>` : ""}
      <ul>${profileDifferences(differences)}</ul>
      ${review?.status === "Approved" ? "<small>Official values remain in effect until Savion updates your employee record.</small>" : ""}</section>` : ""}
    <h2 class="section-title" id="leave-heading">Leave in ${leave.year}</h2>
    <section class="balances" aria-labelledby="leave-heading">
      ${leaveCategories.map(key => {
        const { used, allowance, remaining } = leave.categories[key];
        return `<article class="card"><h3>${key}</h3>
          ${allowance === null ? `<p class="figure pending">Pending</p><small>${days(used)} used. Savion has yet to set your allowance.</small>` :
            `<p class="figure">${remaining}<small> of ${allowance} days left</small></p>
            ${allowance > 0 ? `<progress aria-label="${key} remaining" value="${remaining}" max="${allowance}"></progress>` : ""}`}</article>`;
      }).join("")}</section>
    <section class="card"><dl class="lines">
        <div><dt>Leave taken this year</dt><dd>${days(leave.total)}</dd></div>
        ${leave.probation ? `<div><dt>Other recorded leave</dt><dd>${days(leave.probation)}</dd></div>` : ""}
        ${leave.uncategorized ? `<div><dt>Earlier leave without a category</dt><dd>${days(leave.uncategorized)}</dd></div>` : ""}
        <div><dt>Loss-of-pay days, ${monthName}</dt><dd>${leave.loss_of_pay ?? "Awaiting payroll"}</dd></div>
        ${leave.payroll_confirmed_at ? `<div><dt>Payroll last confirmed</dt><dd>${dateLabel(leave.payroll_confirmed_at.slice(0, 10))}</dd></div>` : ""}
        ${session.manager_name ? `<div><dt>You report to</dt><dd>${escape(session.manager_name)}</dd></div>` : ""}</dl>
      <details><summary>Leave history</summary>
        ${leave.history.length ? `<dl class="lines">${leave.history.map(entry => `<div><dt>${dateLabel(entry.day)}</dt>
          <dd>${escape(entry.category === "Leave During Probation" ? "Leave" : entry.category)}${entry.duration === "half" ? ", half day" : ""}${entry.status === "Scheduled" ? ", scheduled" : ""}</dd></div>`).join("")}</dl>`
          : '<p class="empty">No recorded leave this year.</p>'}</details></section>`;
  const open = async (day, path) => {
    selectedDay = day;
    try { await employeeView(path); scrollTo(0, 0); } catch (error) { message(error.message, true); }
  };
  document.querySelector("#report-today")?.addEventListener("click", () => open(reportDay));
  document.querySelector("#record-leave-today")?.addEventListener("click", () => open(leaveDay, "leave"));
  app.querySelectorAll("[data-day-open]").forEach(button => { button.onclick = () => open(button.dataset.dayOpen); });
}

async function attachment(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error("Each attachment must be up to 5 MB.");
  const content = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("An attachment could not be read."));
    reader.readAsDataURL(file);
  });
  return { name: file.name, content };
}

function checkout(employee, day) {
  const actions = `<div class="submit-bar">
    <p>${employee.rates.HQ === null ? "" : '<small>Total claim</small><output id="claim-total" aria-label="Total claim"></output>'}
      <small id="draft-status" role="status"></small></p>
    <div class="actions"><button type="submit" class="quiet" data-intent="save" formnovalidate>Save draft</button>
      <button type="submit" data-intent="preview">Review</button></div></div>`;
  const doctorFields = `<fieldset class="form-grid"><legend>Doctors visited</legend>
    ${input("doctor-name", "Doctor name", 'maxlength="120" autocomplete="off"')}
    <ul id="doctor-matches" class="picker-list" aria-label="Assigned doctors" hidden></ul>
    <div class="actions">
      <span>Doctor location · <strong id="doctor-default-location"></strong></span>
      <button type="button" class="quiet" id="edit-doctor-location" aria-expanded="false"
        aria-controls="doctor-location-editor">Edit location</button>
    </div>
    <div id="doctor-location-editor" hidden>
      ${input("doctor-location", "Doctor location", 'maxlength="120" list="doctor-location-suggestions" autocomplete="off" disabled')}
      <datalist id="doctor-location-suggestions"></datalist>
    </div>
    <div><button type="button" id="add-doctor">Add doctor</button></div>
    <p id="doctor-entry-status" class="muted" role="status"></p>
    <ul id="visited-doctors" class="picker-list" aria-label="Selected doctors"></ul>
    <div class="grid">
      ${input("doctors", "Doctor count", 'type="number" min="0" step="1" required')}
      ${input("chemists", "Chemist count", 'type="number" min="0" step="1" required')}</div>
    </fieldset>
    <fieldset class="form-grid"><legend>POB</legend>
      ${select("pob", "Did you receive any products today?",
        '<option value="">Choose Yes or No</option><option value="yes">Yes</option><option value="no">No</option>')}
      <div id="pob-products" hidden>
        <label>Products received, one per line<textarea name="pob_products" maxlength="4000" required disabled></textarea></label>
      </div>
    </fieldset>`;
  if (employee.rates.HQ === null) return `<form id="checkout" class="form-grid" data-office>
    <p class="muted">Office checkout · ${escape(employee.headquarters)}. Expense claims become available when Savion adds your allowance rates.</p>
    ${doctorFields}
    ${actions}</form>`;
  const categories = Object.entries(employee.rates).filter(([, rate]) => rate !== null)
    .map(([category]) => `<option>${escape(category)}</option>`).join("");
  const tomorrow = new Date(day + "T00:00:00Z");
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const finalDay = tomorrow.toISOString().slice(0, 7) !== day.slice(0, 7);
  return `<form id="checkout" class="form-grid">
    <fieldset class="form-grid"><legend>Where you worked</legend>
    <div class="grid">${select("category", "Work category", '<option value="">Choose a category</option>' + categories)}
      <div class="amount"><span>Full-day D.A.</span><p class="metric"><output id="da" aria-label="Full-day D.A. amount"></output></p></div>
    </div>
    <div id="hq-location" hidden><strong>Work location</strong><p>${escape(employee.headquarters)}</p></div>
    <div id="location-picker" class="form-grid" hidden>
      <label>Work location<input type="search" id="location-query" maxlength="100" autocomplete="off"></label>
      <input type="hidden" name="town">
      <p class="muted" id="location-status" aria-live="polite"></p>
      <ul class="picker-list" id="location-results" aria-label="Matching locations" hidden></ul>
      <div><button type="button" class="quiet" id="manual-location">Add a location manually</button></div>
      <div id="missing-town" hidden>${input("missing_town", "Location to send for review", 'maxlength="100" required disabled')}</div>
    </div></fieldset>
    ${doctorFields}
    <fieldset class="form-grid"><legend>Travel</legend>
      ${select("mode", "Travel mode (optional)", '<option value="None">No travel claim</option>' +
        ["Bike", "Car", "Bus", "Train", "Other"].map(mode => "<option>" + mode + "</option>").join(""))}
      <div id="travel-route" class="grid" hidden>
        ${input("travel_from", "Travelling from", 'maxlength="100" required disabled')}
        ${input("travel_to", "Travelling to", 'maxlength="100" required disabled')}
      </div>
      <div id="distance"><label><span id="distance-label"></span><input name="km" type="number" min="0.01" step="0.01" required></label></div>
      <div id="car">${number("car_rate", "Car mileage rate (₹/km)", "required")}</div>
      <div id="bus">${select("basis", "Reimbursement basis", '<option value="distance">₹2.50/km</option>' +
        (employee.ticket ? '<option value="ticket">Eligible ticket fare</option>' : ""))}</div>
      <div id="fare" class="form-grid">
        ${number("one_way", "One-way journey distance (km)", "required")}
        <small>Ticket fare is available above 200 km one way and requires admin review.</small>
        ${number("fare", "Ticket fare (₹)", "required")}
        ${input("ticket", "Attach ticket", 'type="file" accept=".pdf,.jpg,.jpeg,.png"')}
        <p id="saved-ticket" class="muted" hidden></p>
      </div>
      <div id="other-mode"><label>Travel description<textarea name="travel_description" maxlength="4000" required></textarea></label></div>
      <div class="amount"><span>Travel allowance</span><p class="metric"><output id="travel" aria-label="Travel allowance"></output></p></div>
    </fieldset>
    ${finalDay ? `<fieldset class="grid"><legend>Month-end adjustments</legend>
      ${number("arrears", "Salary arrears (₹), optional")}${number("mobile", "Mobile recharge (₹), optional")}</fieldset>` : ""}
    <fieldset class="form-grid"><legend>Other expenses</legend>
      ${select("other", "Do you have any other expenses to be charged to the company?",
        '<option value="">Choose Yes or No</option><option value="no">No</option><option value="yes">Yes</option>')}
      <div id="extras" class="form-grid">${number("other_amount", "Amount (₹)", "required")}
        <label>Description, up to 100 words<textarea name="other_description" maxlength="4000" required></textarea></label>
        ${input("bills", "Attach bills, optional (up to five)", 'type="file" accept=".pdf,.jpg,.jpeg,.png" multiple')}
        <p id="saved-bills" class="muted" hidden></p>
      </div>
    </fieldset>
    ${actions}</form>`;
}

function doctorPicker(form, employee, saved) {
  const visits = [...saved];
  const fields = form.elements;
  const name = fields.namedItem("doctor-name");
  const location = fields.namedItem("doctor-location");
  const editor = form.querySelector("#doctor-location-editor");
  const edit = form.querySelector("#edit-doctor-location");
  const selected = form.querySelector("#visited-doctors");
  const status = form.querySelector("#doctor-entry-status");
  const defaultLabel = form.querySelector("#doctor-default-location");
  const suggestions = new Set([employee.headquarters, ...(session.territories?.["EX Station"] || []),
    ...(session.territories?.Outstation || [])]);
  form.querySelector("#doctor-location-suggestions").replaceChildren(
    ...[...suggestions].filter(Boolean).map(town => new Option(town, town)));
  const matches = form.querySelector("#doctor-matches");
  let lookup = 0, timer;
  function clearMatches() {
    lookup++;
    clearTimeout(timer);
    matches.replaceChildren();
    matches.hidden = true;
  }
  name.addEventListener("input", () => {
    clearMatches();
    status.textContent = "";
    const query = name.value.trim();
    if (!query) return;
    const current = lookup;
    timer = setTimeout(async () => {
      try {
        const results = await api("/api/doctors?" + new URLSearchParams({q: query}));
        if (lookup !== current || !form.isConnected) return;
        for (const doctor of results) {
          const item = document.createElement("li");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "quiet";
          button.textContent = doctor.name + " · " + doctor.location + " · #" + doctor.client_id;
          button.onclick = () => {
            name.value = doctor.name;
            clearMatches();
            form.querySelector("#add-doctor").focus();
          };
          item.append(button);
          matches.append(item);
        }
        matches.hidden = !results.length;
        if (!results.length) status.textContent = "No assigned match. You can enter this visit manually.";
      } catch {
        if (lookup === current) status.textContent = "Doctor suggestions are unavailable. You can enter this visit manually.";
      }
    }, 180);
  });
  function workLocation() {
    if (form.hasAttribute("data-office") || fields.category.value === "HQ") return employee.headquarters;
    const town = fields.town.value;
    return town === "__missing__" ? fields.missing_town.value.trim() : town;
  }
  function refreshLocation() {
    defaultLabel.textContent = workLocation() || "Select a work location";
  }
  function showEditor(visible) {
    toggle(editor, visible);
    edit.setAttribute("aria-expanded", String(visible));
    edit.textContent = visible ? "Use work location" : "Edit location";
    if (visible) {
      location.value = "";
      location.focus();
    }
  }
  edit.onclick = () => showEditor(editor.hidden);
  function render() {
    selected.innerHTML = visits.map((doctor, index) => `<li><span>${escape(doctor.name)} · ${escape(doctor.location)}</span>
      <button type="button" class="quiet" data-remove-doctor="${index}" aria-label="Remove ${escape(doctor.name)}">Remove</button></li>`).join("");
  }
  function updateCount(previous) {
    if (fields.doctors.value === "" || Number(fields.doctors.value) === previous) fields.doctors.value = visits.length;
  }
  function add() {
    const doctor = { name: name.value.trim(), location: editor.hidden ? workLocation() : location.value.trim() };
    if (!doctor.name) {
      message("Enter the doctor’s name.");
      name.focus();
      return;
    }
    if (!doctor.location) return message("Select a work location or enter the doctor’s location.");
    if (visits.length >= 100) return message("Enter up to 100 visited doctors.");
    if (visits.some(item => item.name.toLowerCase() === doctor.name.toLowerCase() &&
        item.location.toLowerCase() === doctor.location.toLowerCase())) {
      return message("This doctor is already on your visit list.");
    }
    const previous = visits.length;
    clearMatches();
    visits.push(doctor);
    updateCount(previous);
    name.value = location.value = "";
    showEditor(false);
    message("");
    status.textContent = doctor.name + " added.";
    render();
    name.focus();
  }
  selected.onclick = event => {
    const button = event.target.closest("[data-remove-doctor]");
    if (!button) return;
    const previous = visits.length;
    visits.splice(Number(button.dataset.removeDoctor), 1);
    updateCount(previous);
    render();
    name.focus();
  };
  form.querySelector("#add-doctor").onclick = add;
  for (const input of [name, location]) input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      add();
    }
  });
  form.addEventListener("input", refreshLocation);
  form.addEventListener("work-location-change", refreshLocation);
  updateCount(visits.length);
  refreshLocation();
  render();
  return visits;
}

function locationPicker(form, saved) {
  const wrapper = document.querySelector("#location-picker");
  const input = document.querySelector("#location-query");
  const list = document.querySelector("#location-results");
  const status = document.querySelector("#location-status");
  const manual = document.querySelector("#missing-town");
  const town = form.elements.namedItem("town");
  const manualName = form.elements.namedItem("missing_town");
  let activeCategory;
  let assigned = [];
  function showMatches() {
    const query = input.value.trim().toLowerCase();
    const matches = query ? assigned.filter(name => name.toLowerCase().includes(query))
      .sort((a, b) => Number(b.toLowerCase().startsWith(query)) - Number(a.toLowerCase().startsWith(query)))
      .slice(0, 10) : [];
    list.replaceChildren();
    for (const name of matches) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quiet";
      button.textContent = name;
      button.onclick = () => {
        town.value = input.value = name;
        toggle(manual, false);
        list.hidden = true;
        status.textContent = name + " selected.";
        form.dispatchEvent(new Event("work-location-change"));
        input.focus();
      };
      item.append(button);
      list.append(item);
    }
    list.hidden = matches.length === 0;
    status.textContent = matches.length ? "Choose a matching location." :
      query ? "No match. You can add the location manually." : "Start typing a town or city.";
  }
  input.addEventListener("input", () => {
    town.value = "";
    toggle(manual, false);
    showMatches();
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      list.querySelector("button")?.focus();
    }
  });
  document.querySelector("#manual-location").onclick = () => {
    town.value = "__missing__";
    list.hidden = true;
    if (input.value.trim()) manualName.value = input.value.trim();
    toggle(manual, true);
    status.textContent = "Savion will review this location.";
    form.dispatchEvent(new Event("work-location-change"));
    manualName.focus();
  };
  return category => {
    if (activeCategory === category) return;
    activeCategory = category;
    const visible = category === "EX Station" || category === "Outstation";
    wrapper.hidden = !visible;
    town.disabled = !visible;
    assigned = session.territories?.[category] || [];
    town.value = visible && saved.category === category ? saved.town || "" : "";
    manualName.value = town.value === "__missing__" ? saved.missing_town || "" : "";
    input.value = town.value === "__missing__" ? manualName.value : town.value;
    list.hidden = true;
    toggle(manual, visible && town.value === "__missing__");
    status.textContent = town.value === "__missing__" ? "Savion will review this location." :
      town.value ? town.value + " selected." : assigned.length ? "Start typing a town or city." :
        "There are no saved locations for this category yet. You can add one manually.";
  };
}

function wireCheckout(employee, day, draft) {
  const form = document.querySelector("#checkout");
  if (!form) return;
  const office = form.hasAttribute("data-office");
  const fields = form.elements;
  let retained = draft.content || {};
  const refreshLocation = office ? null : locationPicker(form, retained);
  for (const [key, value] of Object.entries(retained)) {
    const control = fields.namedItem(key);
    if (control && typeof value === "string" && key !== "town") control.value = value;
  }
  if (draft.saved_at) document.querySelector("#draft-status").textContent = "Saved draft restored";
  if (retained.summary) {
    const notes = document.createElement("p");
    notes.className = "muted";
    notes.textContent = "Previous draft notes: " + retained.summary;
    form.prepend(notes);
  }
  function refresh() {
    const category = fields.category.value;
    const mode = fields.mode.value;
    const bus = ["Bus", "Train"].includes(mode);
    const fare = bus && fields.basis.value === "ticket";
    toggle(document.querySelector("#travel-route"), bus && fields.basis.value === "distance");
    toggle(document.querySelector("#distance"), mode !== "None");
    toggle(document.querySelector("#car"), mode === "Car");
    toggle(document.querySelector("#bus"), bus);
    toggle(document.querySelector("#fare"), fare);
    toggle(document.querySelector("#other-mode"), mode === "Other");
    toggle(document.querySelector("#extras"), fields.other.value === "yes");
    document.querySelector("#hq-location").hidden = category !== "HQ";
    refreshLocation(category);
    for (const kind of ["ticket", "bills"]) {
      const saved = document.querySelector("#saved-" + kind);
      const names = retained[kind]?.map(file => file.name) || [];
      saved.hidden = !names.length || Boolean(fields[kind].files.length);
      saved.textContent = names.length ? "Saved in draft: " + names.join(", ") + ". Select files to replace them." : "";
    }
    document.querySelector("#distance-label").textContent = category === "EX Station" ? "Actual round-trip distance (km)" :
      category === "Outstation" ? "Actual distance travelled on this date (km)" : "Actual distance (km)";
    document.querySelector("#da").value = category ? currency.format(employee.rates[category]) : "—";
    const rate = mode === "Bike" ? employee.bike : mode === "Car" ? Number(fields.car_rate.value) : bus && !fare ? 2.5 : 0;
    const travel = fare ? Number(fields.fare.value) : Number(fields.km.value) * rate;
    document.querySelector("#travel").value = mode === "Other" ? "Manual review, no automatic reimbursement" : currency.format(travel);
    const extras = (fields.other.value === "yes" ? Number(fields.other_amount.value) : 0) +
      Number(fields.arrears?.value || 0) + Number(fields.mobile?.value || 0);
    document.querySelector("#claim-total").value = category ?
      currency.format(employee.rates[category] + (["None", "Other"].includes(mode) ? 0 : travel) + extras) : "—";
  }
  const refreshPob = () => toggle(form.querySelector("#pob-products"), fields.pob.value === "yes");
  fields.pob.addEventListener("change", refreshPob);
  refreshPob();
  if (!office) {
    form.addEventListener("input", refresh);
    refresh();
  }
  const visits = doctorPicker(form, employee, retained.doctor_visits || []);
  bindForm(form, async (data, button) => {
    const payload = Object.fromEntries([...data].filter(([key, value]) => typeof value === "string" && !key.startsWith("doctor-")));
    payload.doctor_visits = visits.slice();
    if (office) Object.assign(payload, { category: "HQ", mode: "None", other: "no" });
    for (const key of ["ticket", "bills"]) {
      const files = data.getAll(key).filter(file => file.size);
      if (files.length > 5) throw new Error("Attach at most five bills.");
      payload[key] = !data.has(key) ? [] : files.length ? await Promise.all(files.map(attachment)) : retained[key] || [];
    }
    if (button?.dataset.intent === "save") {
      await api("/api/report-draft", { ...payload, day, action: "save" });
      retained = payload;
      document.querySelector("#draft-status").textContent = "Draft saved. You can return to it later.";
      return;
    }
    const preview = await api("/api/report-draft", { ...payload, day, action: "preview" });
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "preview-title");
    dialog.innerHTML = `<h2 id="preview-title">Check your report</h2><p>${dateLabel(day)}</p>
      ${reportSummary(preview.report)}
      <h3>Attachments</h3>
      ${preview.attachments.length ? `<ul>${preview.attachments.map(file =>
        `<li>${file.kind === "ticket" ? "Ticket" : "Bill"} · ${escape(file.name)}</li>`).join("")}</ul>` : '<p>No attachments</p>'}
      <p id="checkout-error" role="alert"></p>
      <div class="actions"><button type="button" id="edit-checkout" class="quiet">Back to edit</button>
      <button type="button" id="submit-checkout">Submit report</button></div>`;
    document.body.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.querySelector("#edit-checkout").onclick = () => dialog.close();
    const submit = dialog.querySelector("#submit-checkout");
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await api("/api/day", { ...payload, day, action: "checkout" });
        dialog.close();
        await employeeView();
        scrollTo(0, 0);
        message("Report submitted.");
      } catch (error) {
        if (dialog.open) dialog.querySelector("#checkout-error").textContent = error.message;
        else message(error.message, true);
      } finally { submit.disabled = false; }
    };
    dialog.showModal();
  });
}

function submittedReceipt(row) {
  const correction = row.correction;
  return `<section class="receipt"><h3>Report submitted</h3>
    <p>${dateLabel(row.ended.slice(0, 10))} at ${escape(row.ended.slice(11, 16))} IST</p>
    ${reportSummary(row.claim)}
    ${row.claim.town_review ? `<p>Town review · ${escape(row.claim.town_review)}</p>` : ""}
    <div class="actions">${links(row.files)}</div>
    ${correction ? `<p>Correction · ${escape(correction.status)} · ${escape(correction.reason)}</p>` :
      `<details><summary>Request correction</summary><form id="correction-request" class="form-grid">
        <label>What needs correcting?<textarea name="reason" maxlength="4000" required></textarea></label>
        <div><button>Send correction request</button></div></form></details>`}</section>`;
}

async function employeeView(path = "") {
  const request = ++updateId;
  const employee = session.employee;
  const isLeave = path === "leave";
  const first = isLeave ? session.today : session.first_work_day;
  const start = employee.joined > first ? employee.joined : first;
  const dates = availableDays(start, isLeave ? session.last_leave_day : session.today);
  if (!dates.includes(selectedDay)) selectedDay = isLeave ? dates[0] : dates.at(-1);
  const day = selectedDay;
  if (!day) {
    message("No dates are available.");
    return;
  }
  const future = day > session.today;
  const rows = await api("/api/month?" + query(day.slice(0, 7)));
  const row = rows.find(item => item.day === day) || {};
  const holiday = dayOff(day);
  const draft = !isLeave && !future && !holiday && row.started && !row.ended ? await api("/api/report-draft?" + new URLSearchParams({ day })) : {};
  if (request !== updateId) return;
  const probation = day < employee.probation_end;
  const canChoose = !holiday && !row.started && !row.leave_record && !row.claim;
  const canWork = !isLeave && canChoose && !future;
  const canApply = isLeave && canChoose;
  navigation(isLeave ? "leave" : "report");
  app.innerHTML = `<header class="page-head"><div><h1>${isLeave ? "Apply for leave" : "Daily report"}</h1>
    <p class="muted">${escape(employee.name)} · ${escape(employee.designation)} · ${escape(employee.headquarters)}</p></div></header>
    <section class="card report-card">
    <label>${isLeave ? "Leave date" : "Reporting date"}<select id="day" required>
      ${dates.map(value => `<option value="${value}"${value === day ? " selected" : ""}>${escape(dateLabel(value))}</option>`).join("")}
    </select></label>
    ${row.started && !row.ended ? `<p class="note">Started at ${escape(row.started.slice(11, 16))} IST. Fill in the report below when your day is done.</p>` : ""}
    ${row.leave_record ? `<p>${escape(row.leave_record.type === "Leave During Probation" ? "Leave" :
      (row.leave_record.category || row.leave_record.type))} · ${escape(row.leave_record.duration)} day</p>` : ""}
    ${holiday ? dayOffCard(day, holiday) : ""}
    ${canWork ? '<form id="start"><p class="muted">Start the day first, then fill in your visits and expenses.</p><button>Start day</button></form>' : ""}
    ${!isLeave && !future && !holiday && row.started && !row.ended && !row.leave_record ? checkout(employee, day) : ""}
    ${row.claim && row.ended ? submittedReceipt(row) : ""}
    ${canApply ? `<section class="leave-record">
      ${probation ? "<p>Leave is unavailable for this date.</p>" :
        `<form id="leave" class="form-grid">
          ${select("leave_category", "Leave category", '<option value="">Choose a category</option>' +
            leaveCategories.map(key => `<option>${key}</option>`).join(""))}
          <label>Reason<textarea name="reason" maxlength="4000" required></textarea></label>
          <div><button>Save leave</button></div></form>`}</section>` : ""}
    </section><section class="card"><h2>This month’s records</h2>
      ${history(rows)}</section>`;
  document.querySelector("#day").onchange = async event => {
    if (!event.target.checkValidity()) {
      event.target.reportValidity();
      return;
    }
    selectedDay = event.target.value;
    try { message(""); await employeeView(path); } catch (error) { message(error.message, true); }
  };
  for (const [id, action, success] of [["start", "start", "Day started."], ["leave", "leave", future ? "Leave scheduled." : "Leave saved."]]) {
    const form = document.querySelector("#" + id);
    if (form) bindForm(form, async data => {
      await api("/api/day", { ...Object.fromEntries(data), day, action });
      await employeeView(path);
      message(success);
    });
  }
  const correction = document.querySelector("#correction-request");
  if (correction) bindForm(correction, async data => {
    await api("/api/report-correction", { ...Object.fromEntries(data), day });
    await employeeView();
    message("Correction request sent to Savion admin.");
  });
  wireCheckout(employee, day, draft);
}

function employeeProfileForm(employee, employees) {
  const editing = Boolean(employee);
  const values = employee || {};
  const rate = (key, label, value) => number(key, label, `value="${escape(value ?? "")}"`);
  return `<form id="employee-profile" class="form-grid">
    <h3>${editing ? "Edit employee" : "Add employee"}</h3>
    <div class="grid">
      ${input("id", "Employee number", `required maxlength="64" value="${escape(values.id || "")}" ${editing ? "readonly" : ""}`)}
      ${input("name", "Employee name", `required value="${escape(values.name || "")}"`)}
      ${input("email", "Email address", `required type="email" value="${escape(values.email || "")}"`)}
      ${input("phone", "Mobile number", `required type="tel" maxlength="20" value="${escape(values.phone || "")}"`)}
      ${input("dob", editing ? "Update date of birth (DDMMYYYY)" : "Date of birth (DDMMYYYY)",
        `type="password" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" ${editing ? "" : "required"}`)}
      ${input("joined", "Date of joining", `required type="date" value="${escape(values.joined || "")}"`)}
      ${input("designation", "Designation", `required value="${escape(values.designation || "")}"`)}
      ${input("headquarters", "Headquarters", `required value="${escape(values.headquarters || "")}"`)}
      ${rate("hq_da", "HQ full-day D.A. (₹)", values.rates?.HQ)}
      ${rate("ex_da", "EX Station full-day D.A. (₹)", values.rates?.["EX Station"])}
      ${rate("out_da", "Outstation full-day D.A. (₹)", values.rates?.Outstation)}
      ${rate("bike", "Mileage rate (₹/km)", values.bike)}
      <label>Reporting manager<select name="manager_id">
        <option value="">No reporting manager</option>
        ${employees.filter(emp => emp.id !== values.id && emp.rank > 0).map(emp =>
          `<option value="${escape(emp.id)}" ${emp.id === values.manager_id ? "selected" : ""}>${escape(emp.name)} · ${escape(emp.designation)}</option>`).join("")}
      </select></label>
      ${input("pan", editing ? "New PAN (optional)" : "PAN (optional)", 'maxlength="10" autocomplete="off"')}
      <label><input type="checkbox" name="ticket" ${values.ticket ? "checked" : ""}> Eligible for ticket reimbursement</label>
    </div>
    <p class="muted">Business Executive EX Station allowance uses the HQ rate. Outstation allowance applies to managerial designations.</p>
    <div class="actions"><button type="submit">${editing ? "Save changes" : "Add employee"}</button>
      <button type="button" class="quiet" id="cancel-profile">Cancel</button></div>
  </form>`;
}

async function adminView() {
  const request = ++updateId;
  selectedMonth ||= session.today.slice(0, 7);
  const overview = await api("/api/admin-overview?" + query(selectedMonth));
  const employees = overview.employees;
  if (!employees.some(emp => emp.id === selectedEmployee)) selectedEmployee = employees[0]?.id;
  const employee = selectedEmployee;
  const currentEmp = employees.find(emp => emp.id === employee);
  const managerChoices = [...overview.officeManagers, ...employees.filter(emp => emp.rank > (currentEmp?.rank || 0))];
  const params = query(selectedMonth, employee);
  const [rows, leave] = employee
    ? await Promise.all([api("/api/month?" + params), api("/api/leave-summary?" + params)])
    : [[], { year: selectedMonth.slice(0, 4), month: selectedMonth, categories: {}, loss_of_pay: null }];
  if (request !== updateId) return;
  const adminName = session.admin?.name || "Parth";
  const adminFirst = adminName.replace(/^(mr|mrs|ms|dr)\.?\s+/i, "").trim().split(/\s+/)[0];
  const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(selectedMonth + "-01T00:00:00Z"));
  const { summary, pending, groups } = overview;
  const hasPending = summary.pending_count > 0;
  app.innerHTML = `<header class="page-head"><div><h1>Welcome, ${escape(adminFirst)}</h1>
      <p class="muted">Admin console · ${escape(monthLabel)}</p></div>
      ${input("month", "Reporting month", `id="month" type="month" value="${escape(selectedMonth)}"`)}</header>
    <section data-panel="overview">
      <div class="kpi-grid">
        <article class=""><h3>Active staff</h3><p class="figure">${summary.active} <small>/ ${summary.total}</small></p><small>${summary.inactive} inactive · ${summary.blocked} blocked</small></article>
        <article class=""><h3>Worked days</h3><p class="figure">${summary.worked_days}</p><small>${summary.open_checkins} open check-in${summary.open_checkins === 1 ? "" : "s"}</small></article>
        <article class="kpi-main"><h3>Pending reviews</h3><p class="figure">${summary.pending_count}</p><small>${hasPending ? "Needs admin action" : "All caught up"}</small></article>
      </div>
    </section>
    <section class="card" data-panel="overview"><h2>Pending approvals</h2>
      ${!hasPending ? '<p class="empty">All caught up. New tickets, towns, corrections and profile changes will appear here.</p>' : `
        ${pending.tickets.map(item => `<article class="entry"><h3>${escape(item.name)} · Ticket fare</h3>
          <p>${dateLabel(item.day)} · ${currency.format(item.fare || 0)} · ${escape(item.one_way)} km one way</p>
          <div class="actions">
            <button data-review="Approved" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Approve ticket</button>
            <button class="quiet" data-review="Rejected" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Reject ticket</button>
            <button type="button" class="quiet" data-open-emp="${escape(item.employee)}">Inspect</button>
          </div></article>`).join("")}
        ${pending.towns.map(item => `<article class="entry"><h3>${escape(item.name)} · Unlisted town</h3>
          <p>${dateLabel(item.day)} · ${escape(item.category)} · ${escape(item.town)}</p>
          <div class="actions">
            <button data-town="Approved" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Approve town</button>
            <button class="quiet" data-town="Rejected" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Reject town</button>
            <button type="button" class="quiet" data-open-emp="${escape(item.employee)}">Inspect</button>
          </div></article>`).join("")}
        ${pending.corrections.map(item => `<article class="entry"><h3>${escape(item.name)} · Report correction</h3>
          <p>${dateLabel(item.day)} · ${escape(item.reason)}</p>
          <div class="actions">
            <button data-correction="${escape(item.day)}" data-emp="${escape(item.employee)}">Mark correction reviewed</button>
            <button type="button" class="quiet" data-open-emp="${escape(item.employee)}">Inspect</button>
          </div></article>`).join("")}
        ${pending.aliases.map(row => `<article class="entry"><h3>${escape(row.name)} (${escape(row.employee)}) · Alternate email</h3>
          <p>${escape(row.email)} · ${escape(row.status)}</p><p>Verify the employee through a known contact before approving.</p>
          <form class="form-grid" data-email-review="${escape(row.email)}">
            <label>Note if more information is needed<textarea name="note" maxlength="4000">${escape(row.note || "")}</textarea></label>
            <div class="actions"><button value="Approved">Approve email</button>
              <button value="Needs information" class="quiet">Request more information</button>
              <button value="Rejected" class="quiet">Reject email</button></div>
          </form></article>`).join("")}
        ${pending.profiles.map(row => `<article class="entry"><h3>${escape(row.name)} (${escape(row.employee)}) · Profile discrepancy</h3>
          <p>${escape(row.status)}</p><ul>${profileDifferences(row.differences)}</ul>
          <form class="form-grid" data-profile-review="${escape(row.employee)}">
            <label>Note if more information is needed<textarea name="note" maxlength="4000">${escape(row.note || "")}</textarea></label>
            <div class="actions"><button value="Approved">Approve profile review</button>
              <button value="Needs information" class="quiet">Request more information</button></div>
          </form></article>`).join("")}
      `}
    </section>
    <section class="card" data-panel="staff"><div class="record-title"><h2>Employee directory</h2>
      <button type="button" id="add-employee">Add employee</button></div>
      <div id="profile-editor" hidden></div>
      <div class="filter-row">
        ${input("emp-search", "Search staff", `id="emp-search" type="search" placeholder="Name, ID, HQ, or designation" value="${escape(adminSearch)}"`)}
        <label>Filter<select id="emp-filter">
          <option value="all">All (${employees.length})</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
          <option value="Blocked">Blocked access</option>
          <option value="confirmed">Profile confirmed</option>
          <option value="unconfirmed">Profile pending</option>
          <option value="Business Executive">Business Executive</option>
          <option value="Area Business Manager">Area Business Manager</option>
          <option value="Zonal Business Manager">Zonal Business Manager</option>
          <option value="General Manager">General Manager</option>
        </select></label>
      </div>
      <div class="table-wrap"><table class="emp-table">
        <thead><tr><th>Employee</th><th>Role &amp; HQ</th><th>Reports to</th><th>Month</th><th>Status</th><th>Last reported</th><th></th></tr></thead>
        <tbody id="emp-rows"></tbody>
      </table></div>
    </section>
    <section id="emp-detail" class="card" data-panel="record"><div class="grid">
      <label>Employee<select id="employee">${employees.map(emp => `<option value="${escape(emp.id)}"${emp.id === selectedEmployee ? " selected" : ""}>${escape(emp.name)} · ${escape(emp.id)}${emp.status === "Blocked" ? " (Blocked)" : ""}</option>`).join("")}</select></label>
      ${employee ? `<a class="button" href="/api/export?${escape(params)}">Download this employee’s Excel</a>` : ""}</div></section>
    <section class="card" data-panel="export"><h2>Download monthly Excel · ${escape(monthLabel)}</h2>
        <form id="monthly-export" class="form-grid">
          <div class="actions">
            <a class="button" href="/api/export-month?scope=all&amp;month=${escape(selectedMonth)}">All employees</a>
            ${groups.length ? `<label>Saved group<select id="export-group"><option value="">Choose a group</option>
              ${groups.map(group => `<option value="${escape(group.name)}">${escape(group.name)}</option>`).join("")}</select></label>` : ""}
          </div>
          <fieldset class="grid checks"><legend>Select employees</legend>
            ${employees.map(emp => `<label><input type="checkbox" name="employee" value="${escape(emp.id)}"> ${escape(emp.name)}</label>`).join("")}
          </fieldset>
          <div class="actions"><button>Download selected</button></div>
          <details><summary>Save selection as a group</summary>
            ${input("group-name", "Group name", 'maxlength="80"')}
            <button type="button" id="save-export-group">Save group</button>
          </details>
        </form>
    </section>
    ${currentEmp ? `<div data-panel="record">${workSummarySection(rows, monthCalendar(rows, selectedMonth))}</div>
    <section class="card" data-panel="record"><h2>Access and reporting line</h2>
      <p>${escape(currentEmp.designation)} · ${escape(currentEmp.headquarters)} · ${escape(currentEmp.email)} · Access: <strong>${escape(currentEmp.status)}</strong></p>
      <div class="grid">
        <form id="hierarchy-form" class="actions">
          <label class="hierarchy-select">Reports to<select name="manager_id">
            <option value="">No reporting manager</option>
            ${managerChoices.map(mgr => `<option value="${escape(mgr.id)}"${mgr.id === currentEmp.manager_id ? " selected" : ""}>${escape(mgr.name)} · ${escape(mgr.designation)}</option>`).join("")}
          </select></label>
          <button>Save reporting line</button>
        </form>
        <div class="actions">
          <button type="button" id="edit-employee" class="quiet">Edit employee</button>

          <button type="button" id="toggle-access" class="${currentEmp.status === "Blocked" ? "" : "quiet"}">${currentEmp.status === "Blocked" ? "Reactivate employee" : "Deactivate employee"}</button>
        </div>
      </div>
      <small class="muted">Deactivating an employee signs them out and preserves their historical records.</small>
    </section>
    <section class="card" data-panel="record"><details><summary>Leave allowances and loss of pay</summary>
      <form id="leave-setup" class="form-grid">
        <fieldset class="grid"><legend>Annual allowances for ${leave.year}</legend>
          ${leaveCategories.map(key => input(key, key, `type="number" min="0" max="366" step="0.5" value="${leave.categories[key]?.allowance ?? ""}"`)).join("")}
        </fieldset>
        ${input("loss_of_pay", "Confirmed loss-of-pay days for " + escape(leave.month),
          `type="number" min="0" max="31" step="0.5" value="${leave.loss_of_pay ?? ""}"`)}
        <p class="muted">Leave a value blank to show it as pending. Enter zero to confirm none.</p>
        <div><button>Save leave figures</button></div>
      </form></details></section>
    <section class="card" data-panel="record"><h2>Monthly records · ${escape(currentEmp.name)}</h2><p class="muted">Regular leave this month: ${days(leaveTotals(rows, "Regular Leave"))}. Probation leave: ${days(leaveTotals(rows, "Leave During Probation"))}.</p>
    ${history(rows, true)}</section>` : ""}`;
  showAdminPanel(adminPanel);
  const exportForm = document.querySelector("#monthly-export");
  const exportGroup = document.querySelector("#export-group");
  exportGroup?.addEventListener("change", () => {
    const group = groups.find(item => item.name === exportGroup.value);
    for (const checkbox of exportForm.querySelectorAll('[name="employee"]')) {
      checkbox.checked = Boolean(group?.employees.includes(checkbox.value));
    }
  });
  exportForm.addEventListener("submit", event => {
    event.preventDefault();
    const selected = new FormData(exportForm).getAll("employee");
    if (!selected.length) return message("Select at least one employee.");
    const params = new URLSearchParams({ month: selectedMonth });
    for (const account of selected) params.append("employee", account);
    location.assign("/api/export-month?" + params);
  });
  document.querySelector("#save-export-group").onclick = async () => {
    const data = new FormData(exportForm);
    try {
      await api("/api/reporting-group", { name: data.get("group-name"), employees: data.getAll("employee") });
      await adminView();
      message("Reporting group saved.");
    } catch (error) { message(error.message, true); }
  };
  const editor = document.querySelector("#profile-editor");
  function openProfileEditor(profile) {
    editor.innerHTML = employeeProfileForm(profile, [...overview.officeManagers.map(emp => ({...emp, rank: Infinity})), ...employees]);
    editor.hidden = false;
    editor.querySelector("input:not([readonly])").focus();
    editor.querySelector("#cancel-profile").onclick = () => {
      editor.hidden = true;
      editor.replaceChildren();
    };
    bindForm(editor.querySelector("form"), async data => {
      const result = await api("/api/employee-profile", {
        ...Object.fromEntries(data), action: profile ? "edit" : "add", ticket: data.has("ticket")
      });
      selectedEmployee = result.id;
      adminPanel = "record";
      await adminView();
      scrollTo(0, 0);
      message(profile ? "Employee updated." : "Employee added.");
    });
  }
  document.querySelector("#add-employee").onclick = () => openProfileEditor(null);
  document.querySelector("#edit-employee")?.addEventListener("click", async () => {
    try {
      const profile = await api("/api/employee-profile?" + new URLSearchParams({ employee }));
      if (request !== updateId) return;
      showAdminPanel("staff");
      openProfileEditor(profile);
      editor.scrollIntoView({ block: "center" });
    } catch (error) { message(error.message, true); }
  });
  const empBody = document.querySelector("#emp-rows");
  const filterSelect = document.querySelector("#emp-filter");
  filterSelect.value = adminFilter;
  function bindOpenButtons(scope = app) {
    scope.querySelectorAll("[data-open-emp]").forEach(button => button.onclick = async () => {
      selectedEmployee = button.dataset.openEmp;
      adminPanel = "record";
      try {
        message("");
        await adminView();
        scrollTo(0, 0);
      } catch (error) { message(error.message, true); }
    });
  }
  const reportedDate = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
  });
  function renderDirectory() {
    const term = adminSearch.trim().toLowerCase();
    const visible = employees.filter(emp => {
      if (adminFilter === "Active" || adminFilter === "Inactive") {
        if (emp.activity !== adminFilter) return false;
      } else if (adminFilter === "Blocked") {
        if (emp.status !== "Blocked") return false;
      } else if (adminFilter === "confirmed" || adminFilter === "unconfirmed") {
        if (emp.profile_confirmed !== (adminFilter === "confirmed")) return false;
      } else if (adminFilter !== "all" && emp.designation !== adminFilter) {
        return false;
      }
      if (!term) return true;
      return `${emp.name} ${emp.id} ${emp.designation} ${emp.headquarters}`.toLowerCase().includes(term);
    });
    empBody.innerHTML = visible.map(emp => `<tr class="${emp.id === selectedEmployee ? "row-selected" : ""}">
      <td><strong>${escape(emp.name)}</strong><br><small>${escape(emp.id)}</small></td>
      <td data-l="Role">${escape(emp.designation)}<br><small>${escape(emp.headquarters)}</small></td>
      <td data-l="Reports to">${escape(emp.manager_name || "Not set")}</td>
      <td data-l="Month">${emp.days_worked} worked · ${emp.leave_days} leave${emp.pending_items ? `<br><span class="badge badge-pending">${emp.pending_items} pending</span>` : ""}</td>
      <td data-l="Status"><span class="badge ${emp.status === "Blocked" ? "badge-blocked" : emp.activity === "Inactive" ? "badge-neutral" : ""}">${escape(emp.activity)}</span><br>
        <small>${emp.profile_confirmed ? "Profile confirmed" : "Profile pending"}${emp.status === "Blocked" ? " · Access blocked" : ""}</small></td>
      <td data-l="Last report">${emp.last_reported_at ? escape(reportedDate.format(new Date(emp.last_reported_at))) + " IST" :
        emp.historical_leave_day ? escape(dateLabel(emp.historical_leave_day)) + " leave · Time unavailable" : "No reports"}</td>
      <td><button type="button" class="quiet" data-open-emp="${escape(emp.id)}">Manage</button></td>
    </tr>`).join("") || '<tr><td colspan="7" class="muted">No matching employees.</td></tr>';
    bindOpenButtons(empBody);
  }
  renderDirectory();
  bindOpenButtons(app);
  document.querySelector("#emp-search").oninput = event => { adminSearch = event.target.value; renderDirectory(); };
  filterSelect.onchange = event => { adminFilter = event.target.value; renderDirectory(); };
  const leaveSetup = document.querySelector("#leave-setup");
  if (leaveSetup) bindForm(leaveSetup, async data => {
    await api("/api/leave-summary", { ...Object.fromEntries(data), employee, month: leave.month });
    message("Leave figures saved.");
  });
  const hierarchyForm = document.querySelector("#hierarchy-form");
  if (hierarchyForm) bindForm(hierarchyForm, async data => {
    await api("/api/employee-hierarchy", { employee, manager_id: data.get("manager_id") });
    await adminView();
    message("Reporting line saved.");
  });
  document.querySelector("#toggle-access")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    const nextStatus = currentEmp?.status === "Blocked" ? "Active" : "Blocked";
    try {
      await api("/api/employee-access", { employee, status: nextStatus });
      await adminView();
      message(nextStatus === "Blocked" ? "Employee deactivated." : "Employee reactivated.");
    } catch (error) { message(error.message, true); } finally { button.disabled = false; }
  });
  for (const [id, update] of [["employee", value => { selectedEmployee = value; }], ["month", value => { selectedMonth = value; }]]) {
    document.querySelector("#" + id).onchange = async event => {
      if (!event.target.value) return;
      update(event.target.value);
      try { message(""); await adminView(); } catch (error) { message(error.message, true); }
    };
  }
  app.querySelectorAll("[data-review]").forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      await api("/api/review", { employee: button.dataset.emp || employee, day: button.dataset.day, decision: button.dataset.review });
      await adminView();
      message("Ticket review saved.");
    } catch (error) { message(error.message, true); } finally { button.disabled = false; }
  });
  for (const [selector, path, payload, success] of [
    ["[data-town]", "/api/town-review", button => ({ employee: button.dataset.emp || employee, day: button.dataset.day, decision: button.dataset.town }), "Town review saved."],
    ["[data-correction]", "/api/report-correction", button => ({ employee: button.dataset.emp || employee, day: button.dataset.correction }), "Correction marked reviewed."]
  ]) {
    app.querySelectorAll(selector).forEach(button => button.onclick = async () => {
      button.disabled = true;
      try {
        await api(path, payload(button));
        await adminView();
        message(success);
      } catch (error) { message(error.message, true); } finally { button.disabled = false; }
    });
  }
  for (const [selector, path, key, field] of [
    ["[data-email-review]", "/api/email-review", "email", "emailReview"],
    ["[data-profile-review]", "/api/profile-review", "employee", "profileReview"]
  ]) {
    app.querySelectorAll(selector).forEach(form => bindForm(form, async (data, button) => {
      await api(path, { [key]: form.dataset[field], decision: button?.value, note: data.get("note") });
      await adminView();
      message("Review saved.");
    }));
  }
}

function navigation(active) {
  const admin = session?.role === "admin";
  const items = !active ? [] : admin ?
    [["overview", "Overview"], ["staff", "Staff"], ["record", "Employee record"], ["export", "Excel export"]] :
    [["home", "Home"], ["report", "Daily report"], ["leave", "Leave"], ...(session.team?.length ? [["team", "Team"]] : [])];
  nav.hidden = !items.length;
  nav.innerHTML = items.map(([id, label]) =>
    `<button type="button" data-nav="${id}"${id === active ? ' aria-current="page"' : ""}>${label}</button>`).join("");
  document.querySelector("#who").textContent = (admin ? session.admin?.name : session?.employee?.name) || "";
  nav.onclick = async event => {
    const target = event.target.closest("[data-nav]")?.dataset.nav;
    if (!target) return;
    message("");
    if (admin) return showAdminPanel(target);
    try {
      await ({ home: dashboard, report: () => employeeView(), leave: () => employeeView("leave"), team: teamView })[target]();
      scrollTo(0, 0);
    } catch (error) { message(error.message, true); }
  };
}

function showAdminPanel(panel) {
  adminPanel = panel;
  app.querySelectorAll("[data-panel]").forEach(section => { section.hidden = section.dataset.panel !== panel; });
  navigation(panel);
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function days(count) {
  return plural(count, "day");
}

function chip(text, tone = "") {
  return `<span class="badge ${tone}">${escape(text)}</span>`;
}

function reviewTone(status) {
  return status === "Approved" || status === "Reviewed" ? "" : status === "Rejected" ? "badge-blocked" : "badge-pending";
}

function monthCalendar(rows, month, { joined = null, open = [] } = {}) {
  const records = new Map(rows.map(row => [row.day, row]));
  const first = new Date(month + "-01T00:00:00Z");
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const used = new Set();
  const cells = Array.from({ length: count }, (_, index) => {
    const day = `${month}-${String(index + 1).padStart(2, "0")}`;
    const row = records.get(day) || {};
    const off = dayOff(day);
    const [state, label] = row.leave_record ? ["leave", "Leave"] : row.claim ? ["worked", "Worked"] :
      row.started ? ["open", "Not submitted"] : off ? ["off", off] : joined && day >= joined && day < session.today ?
        ["missed", "No report"] : ["", ""];
    if (state) used.add(state);
    const detail = `${dateLabel(day)}${label ? ", " + label : ""}`;
    const attributes = `class="day ${state}${day === session.today ? " today" : ""}" title="${escape(detail)}"`;
    const number = `<span aria-hidden="true">${index + 1}</span><span class="sr-only">${escape(detail)}</span>`;
    return open.includes(day) ? `<li><button type="button" data-day-open="${day}" ${attributes}>${number}</button></li>` :
      `<li><span ${attributes}>${number}</span></li>`;
  });
  const legend = [["worked", "Worked"], ["leave", "Leave"], ["open", "Not submitted"], ["missed", "No report"], ["off", "Closed"]];
  return `<div class="calendar">
    <div class="weekdays" aria-hidden="true">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(day => `<span>${day}</span>`).join("")}</div>
    <ol style="--lead:${(first.getUTCDay() + 6) % 7 + 1}">${cells.join("")}</ol>
    <p class="legend">${legend.filter(([state]) => used.has(state)).map(([state, label]) =>
      `<span><i class="day ${state}"></i>${label}</span>`).join("")}</p></div>`;
}

async function boot() {
  app.setAttribute("aria-busy", "true");
  try {
    session = await api("/api/session");
    logout.hidden = !session.role;
    navigation();
    if (!session.role) return await signedOut();
    const pendingEvidence = sessionStorage.getItem("evidence");
    if (pendingEvidence && location.pathname === "/") {
      sessionStorage.removeItem("evidence");
      location.replace("/evidence" + pendingEvidence);
      return;
    }
    if (location.pathname === "/evidence") {
      const day = evidence.get("day") || "";
      const target = evidence.get("employee");
      const allowedTeam = (session.team || []).some(member => member.id === target);
      if (session.role === "employee" && target !== session.employee.id && !allowedTeam) {
        throw new Error("Attachment unavailable.");
      }
      const rows = await api("/api/month?" + query(day.slice(0, 7), evidence.get("employee")));
      const row = rows.find(item => item.day === day);
      app.innerHTML = `<section class="card"><h1>Claim attachments</h1><p>${escape(day)}</p><div class="actions">${row?.files.length ? links(row.files) : "No attachments available."}</div></section>`;
      return;
    }
    if (session.role === "admin") await adminView();
    else if (session.onboarding) await dashboard();
    else confirmProfile();
  } catch (error) { message(error.message, true); } finally { app.setAttribute("aria-busy", "false"); }
}

logout.onclick = async () => {
  try {
    const response = await track(savingLabel("/auth/logout"), () => fetch("/auth/logout", { method: "POST" }));
    if (!response.ok) throw new Error("Sign-out failed.");
    location.assign("/");
  } catch (error) { message(error.message, true); }
};

boot();
