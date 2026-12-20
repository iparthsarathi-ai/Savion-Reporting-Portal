"use strict";

const app = document.querySelector("#app");
const notice = document.querySelector("#notice");
const logout = document.querySelector("#logout");
const evidence = new URLSearchParams(location.search);
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const escape = value => String(value ?? "").replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const leaveCategories = ["Casual Leave", "Sick Leave", "Privileged Leave"];
let session, selectedDay, selectedMonth, selectedEmployee, selectedTeamMember, adminSearch = "", adminFilter = "all", updateId = 0;
const profileLabels = {
  headquarters: "Headquarters", joined: "Date of joining", probation_end: "Probation ends",
  HQ: "HQ full-day D.A. (₹)", "EX Station": "EX Station full-day D.A. (₹)",
  Outstation: "Outstation full-day D.A. (₹)", bike: "Bike T.A. (₹/km)", bus_train: "Bus and train T.A. (₹/km)"
};

async function api(path, data) {
  const response = await fetch(path, data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request failed.");
  return result;
}

function message(text) {
  notice.textContent = text;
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
  return `<section class="card day-off stage">
    <p>${dateLabel(day)}</p><h1>${escape(name)}</h1>
    <h2>Take the day off</h2>
    <p>Rest matters. Take time for yourself, spend it with family or the people you care about, and enjoy the break.</p>
    <small>Reporting is closed for this date.</small></section>`;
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
  return rows.map(row => {
    const leave = row.leave_record;
    const report = row.claim;
    return `<article class="entry"><h3>${escape(row.day)}</h3>
      ${row.started ? `<p>In ${escape(row.started.slice(11, 16))} · ${row.ended ? "Out " + escape(row.ended.slice(11, 16)) : "Checkout pending"} IST${row.started.slice(0, 10) !== row.day ? " · Recorded later" : ""}</p>` : ""}
      ${leave ? `<p>${escape(!admin && leave.type === "Leave During Probation" ? "Leave" : (leave.category || leave.type))} · ${escape(leave.duration)} day ·
        ${row.day > session.today ? "Scheduled · " : ""}${escape(leave.reason)}</p>` : ""}
      ${report ? `<p>${escape(report.category)} · ${escape(report.duration)} day · D.A. ${currency.format(report.da)} · Travel ${currency.format(report.travel)}</p>
      <p>${report.summary ? escape(report.summary) + " · " : ""}${report.doctors} doctors · ${report.chemists} chemists</p>` : ""}
      ${report?.pob_products ? `<p>POB · ${escape(report.pob_products.join(", ") || "None received")}</p>` : ""}
      ${report?.travel_from && report?.travel_to ? `<p>Travel route · ${escape(report.travel_from)} → ${escape(report.travel_to)}</p>` : ""}
      ${report?.town ? `<p>Town · ${escape(report.town)}${report.town_review ? " · " + escape(report.town_review) : ""}</p>` : ""}
      ${row.correction ? `<p>Correction · ${escape(row.correction.status)} · ${escape(row.correction.reason)}</p>
        ${admin && row.correction.status === "Pending" ? `<button class="quiet" data-correction="${escape(row.day)}">Mark correction reviewed</button>` : ""}` : ""}
      ${admin && report?.town_review === "Pending" ? `<div class="actions">
        <button class="quiet" data-town="Approved" data-day="${escape(row.day)}">Approve town</button>
        <button class="quiet" data-town="Rejected" data-day="${escape(row.day)}">Reject town</button></div>` : ""}
      ${report?.ticket_review ? `<p>Ticket ${escape(report.ticket_review)} · ${report.one_way} km one way</p>` : ""}
      <div class="actions">${links(row.files)}</div>
      ${admin && report?.ticket_review ? `<div class="actions">
        <button class="quiet" data-review="Approved" data-day="${escape(row.day)}">Approve ticket</button>
        <button class="quiet" data-review="Rejected" data-day="${escape(row.day)}">Reject ticket</button>
      </div>` : ""}</article>`;
  }).join("") || '<p class="muted">No records for this month.</p>';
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
      message(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

async function signedOut() {
  app.innerHTML = `<section class="card hero stage"><h1>Sign in to Savion</h1>
    <form id="code-login" class="form-grid">
      ${input("phone", "Mobile number", 'required type="tel" maxlength="20" autocomplete="tel"')}
      <p id="phone-name" role="status"></p>
      <div id="phone-code" class="form-grid" hidden>
        ${input("dob", "Date of birth (DDMMYYYY)", 'required disabled type="password" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="current-password"')}
        <div><button>Sign in</button></div>
      </div>
    </form></section>`;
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
    timer = setTimeout(async () => {
      try {
        const result = await api("/auth/phone-lookup", { phone: number });
        if (request !== lookup) return;
        name.textContent = result.name || "This mobile number is unavailable for sign-in.";
        toggle(codeFields, Boolean(result.name));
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
    app.innerHTML = `<section class="card hero stage"><h1>Profile setup is complete</h1>
      <p>You’re ready to use Savion’s daily reporting portal.</p>
      ${differences ? `<h2>Details sent for admin review</h2><ul>${differences}</ul>` : ""}
      <button id="go-home">Go to home screen</button></section>`;
    document.querySelector("#go-home").onclick = welcome;
  });
}

function welcome() {
  const employee = session.role === "employee" ? session.employee : null;
  app.innerHTML = `<section class="card welcome-card stage">
    <button id="enter-reporting" class="welcome-button">
      ${employee && session.photo ? '<img class="avatar" src="/api/profile-photo" alt="">' : ""}
      ${employee ? `<span class="welcome-greeting">Hi ${escape(employee.name)}</span>` : ""}
      <span class="welcome-title">Welcome to the Savion Reporting Portal</span>
      <span class="welcome-action">${employee ? "Open dashboard" : "Get started"} →</span>
    </button></section>`;
  document.querySelector("#enter-reporting").onclick = async () => {
    try { await (employee ? dashboard() : signedOut()); } catch (error) { message(error.message); }
  };
}

function workSummarySection(rows) {
  const work = { HQ: 0, "EX Station": 0, Outstation: 0 };
  for (const row of rows) {
    if (row.claim && Object.hasOwn(work, row.claim.category)) {
      work[row.claim.category] += row.claim.duration === "half" ? .5 : 1;
    }
  }
  const worked = Object.values(work).reduce((sum, days) => sum + days, 0);
  const card = (label, value, detail = "", color = "") => `<article class="stat ${color}">
    <h3>${label}</h3><p class="metric">${value}</p>${detail ? `<small>${detail}</small>` : ""}</article>`;
  return `<section class="card" aria-labelledby="work-heading"><h2 id="work-heading">Work</h2>
    <div class="work-total"><p class="metric">${worked}</p><div><strong>Days worked</strong><br><small>Completed reports</small></div></div>
    <div class="work-breakdown">
      ${card("Headquarters", work.HQ, "Days", "stat-hq")}
      ${card("EX Station", work["EX Station"], "Days", "stat-ex")}
      ${card("Outstation", work.Outstation, "Days", "stat-out")}
    </div></section>`;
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
  app.innerHTML = `<section class="card hero stage">
      <button type="button" class="quiet" id="team-back">← Dashboard</button>
      <h1>Team reporting</h1>
      <p>View attendance, field reports, and leave records for your reporting team.</p>
    </section>
    <section class="card"><div class="grid">
      <label>Team member<select id="team-member">${team.map(emp =>
        `<option value="${escape(emp.id)}"${emp.id === member.id ? " selected" : ""}>${escape(emp.name)} · ${escape(emp.designation)} (${escape(emp.id)})${emp.status === "Blocked" ? " · Blocked" : ""}</option>`
      ).join("")}</select></label>
      ${input("month", "Reporting month", `id="team-month" type="month" value="${escape(selectedMonth)}"`)}
    </div>
    <p class="muted team-meta">${escape(member.designation)} · ${escape(member.headquarters)}${member.manager_name ? ` · Reports to ${escape(member.manager_name)}` : ""} · Access: ${escape(member.status)}</p>
    </section>
    ${workSummarySection(rows)}
    <section class="card"><h2>Leave · ${escape(leave.year)}</h2>
      <p>Total availed ${leave.total} days · Loss-of-pay (${escape(leave.month)}): ${leave.loss_of_pay ?? "Pending"}</p>
    </section>
    <section class="card"><h2>Monthly records</h2>
      <p>Regular leave used ${leaveTotals(rows, "Regular Leave")} days</p>
      ${history(rows, false)}
    </section>`;
  document.querySelector("#team-back").onclick = async () => {
    try { await dashboard(); } catch (error) { message(error.message); }
  };
  document.querySelector("#team-member").onchange = async event => {
    selectedTeamMember = event.target.value;
    try { message(""); await teamView(); } catch (error) { message(error.message); }
  };
  document.querySelector("#team-month").onchange = async event => {
    if (!event.target.value) return;
    selectedMonth = event.target.value;
    try { message(""); await teamView(); } catch (error) { message(error.message); }
  };
}

async function dashboard() {
  session = await api("/api/session");
  const today = session.today;
  const holiday = session.holiday;
  const earliest = session.employee.joined > session.first_work_day ? session.employee.joined : session.first_work_day;
  const reportDay = availableDays(earliest, today).at(-1);
  const leaveDay = availableDays(today, session.last_leave_day)[0];
  const period = query(today.slice(0, 7));
  const [rows, leave] = await Promise.all([api("/api/month?" + period), api("/api/leave-summary?" + period)]);
  const review = session.profile_review;
  const differences = Object.fromEntries(Object.entries(session.onboarding?.differences || {})
    .filter(([key]) => key !== "probation_end"));
  const card = (label, value, detail = "", color = "") => `<article class="stat ${color}">
    <h3>${label}</h3><p class="metric">${value}</p>${detail ? `<small>${detail}</small>` : ""}</article>`;
  const month = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(today + "T00:00:00Z"));
  const name = session.employee.name;
  const firstName = name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, "").trim().split(/\s+/)[0];
  app.innerHTML = `<section class="card hero stage"><h1>Savion Reporting Portal - ${escape(name)}</h1>
    <p>Hi ${escape(firstName)}, here is a summary of your work with Savion Life Sciences Private Limited during ${month}.</p>
    ${session.manager_name ? `<p class="muted">Reports to ${escape(session.manager_name)}</p>` : ""}
    ${holiday ? `<p class="muted">Reporting is closed today · ${escape(holiday)}</p>` : ""}
    <div class="actions">${reportDay ? '<button id="report-today">Report</button>' : ""}
    ${leaveDay ? '<button id="record-leave-today" class="quiet">Apply for leave</button>' : ""}
    ${session.team?.length ? `<button id="open-team" class="quiet">View team (${session.team.length})</button>` : ""}</div></section>
    ${session.alternate_approved ? '<p class="card">Alternate email approved.</p>' : ""}
    ${Object.keys(differences).length ? `<section class="card">
      <h2>Profile review · ${escape(review?.status || "Pending")}</h2>
      ${review?.note ? `<p>${escape(review.note)}</p>` : ""}
      <ul>${profileDifferences(differences)}</ul>
      ${review?.status === "Approved" ? "<small>Official values remain in effect until Savion updates your employee record.</small>" : ""}</section>` : ""}
    ${workSummarySection(rows)}
    <section class="card" aria-labelledby="leave-heading"><h2 id="leave-heading">Leave</h2>
      <div class="leave-stack">
        <details class="stat annual-leave"><summary>
          <span><strong>Leave availed</strong><small>Calendar year ${leave.year}</small></span>
          <span class="metric">${leave.total} <small>days</small></span>
        </summary><dl>
          ${leaveCategories.map(key => `<div><dt>${key}</dt><dd>${leave.categories[key].used} days</dd></div>`).join("")}
          ${leave.probation ? `<div><dt>Other recorded leave</dt><dd>${leave.probation} days</dd></div>` : ""}
          ${leave.uncategorized ? `<div><dt>Earlier leave without a category</dt><dd>${leave.uncategorized} days</dd></div>` : ""}
        </dl></details>
        <details class="stat"><summary>Leave history · ${leave.year}</summary>
          ${leave.history.length ? leave.history.map(entry => `<article class="entry"><strong>${dateLabel(entry.day)}</strong>
            <p>${escape(entry.category === "Leave During Probation" ? "Leave" : entry.category)} · ${entry.duration === "half" ? "Half day" : "Full day"} · ${escape(entry.status)}</p></article>`).join("")
            : '<p class="muted">No recorded leave this year.</p>'}</details>
        <section class="leave-balances"><h3>Leave balance · ${leave.year}</h3><div class="leave-balance-grid">
          ${leaveCategories.map((key, index) => {
            const { allowance, remaining } = leave.categories[key];
            return `<article class="stat ${["stat-hq", "stat-ex", "stat-out"][index]}"><h4>${key}</h4>
              ${allowance === null ? '<p class="metric balance-pending">Pending</p><small>Allowance to be entered</small>' :
                `<p class="metric">${remaining} <small>out of ${allowance} remaining</small></p>
                ${allowance > 0 ? `<progress aria-label="${key} remaining" value="${remaining}" max="${allowance}"></progress>` : ""}`}
              </article>`;
          }).join("")}</div></section>
        ${card("Loss-of-pay days · " + month, leave.loss_of_pay ?? "Pending",
          leave.loss_of_pay === null ? "Awaiting payroll confirmation" : leave.loss_of_pay === 0 ? "No payroll deduction recorded" :
            `Payroll deduction equivalent to ${leave.loss_of_pay} ${leave.loss_of_pay === 1 ? "day" : "days"}`)}
        ${leave.payroll_confirmed_at ? `<small>Payroll last confirmed ${dateLabel(leave.payroll_confirmed_at.slice(0, 10))}</small>` : ""}
      </div></section>`;
  document.querySelector("#report-today")?.addEventListener("click", async () => {
    selectedDay = reportDay;
    try { await employeeView(); } catch (error) { message(error.message); }
  });
  document.querySelector("#record-leave-today")?.addEventListener("click", async () => {
    selectedDay = leaveDay;
    try {
      await employeeView("leave");
    } catch (error) { message(error.message); }
  });
  document.querySelector("#open-team")?.addEventListener("click", async () => {
    try { await teamView(); } catch (error) { message(error.message); }
  });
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
  const actions = `<div class="actions">
    <button type="submit" data-intent="preview">Save working</button>
    <button type="submit" class="quiet" data-intent="save" formnovalidate>Save draft</button>
  </div><small id="draft-status" role="status"></small>`;
  const doctorFields = `<fieldset class="form-grid"><legend>Doctors visited</legend>
    ${input("doctor-name", "Doctor name", 'maxlength="120" autocomplete="off"')}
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
    </fieldset><div class="grid">
      ${input("doctors", "Doctor count", 'type="number" min="0" step="1" required')}
      ${input("chemists", "Chemist count", 'type="number" min="0" step="1" required')}</div>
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
    <div class="grid">${select("category", "Work category", '<option value="">Choose a category</option>' + categories)}
      <div><strong>Full-day D.A.</strong><p class="metric"><output id="da" aria-label="Full-day D.A. amount"></output></p></div>
    </div>
    <div id="hq-location" hidden><strong>Work location</strong><p>${escape(employee.headquarters)}</p></div>
    <div id="location-picker" class="form-grid" hidden>
      <label>Work location<input type="search" id="location-query" maxlength="100" autocomplete="off"></label>
      <input type="hidden" name="town">
      <p class="muted" id="location-status" aria-live="polite"></p>
      <ul class="picker-list" id="location-results" aria-label="Matching locations" hidden></ul>
      <div><button type="button" class="quiet" id="manual-location">Add a location manually</button></div>
      <div id="missing-town" hidden>${input("missing_town", "Location to send for review", 'maxlength="100" required disabled')}</div>
    </div>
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
        ${input("ticket", "Attach Ticket", 'type="file" accept=".pdf,.jpg,.jpeg,.png"')}
        <p id="saved-ticket" class="muted" hidden></p>
      </div>
      <div id="other-mode"><label>Travel description<textarea name="travel_description" maxlength="4000" required></textarea></label></div>
      <p class="metric"><output id="travel" aria-label="Travel allowance"></output></p>
    </fieldset>
    ${finalDay ? `<fieldset class="grid"><legend>Month-end adjustments</legend>
      ${number("arrears", "Salary arrears (₹), optional")}${number("mobile", "Mobile recharge (₹), optional")}</fieldset>` : ""}
    <fieldset class="form-grid"><legend>Other Expenses</legend>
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
    document.querySelector("#travel").value = mode === "Other" ? "Manual review · no automatic reimbursement" :
      currency.format(fare ? Number(fields.fare.value) : Number(fields.km.value) * rate);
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
    dialog.innerHTML = `<h2 id="preview-title">Review checkout</h2><p>${dateLabel(day)}</p>
      ${reportSummary(preview.report)}
      <h3>Attachments</h3>
      ${preview.attachments.length ? `<ul>${preview.attachments.map(file =>
        `<li>${file.kind === "ticket" ? "Ticket" : "Bill"} · ${escape(file.name)}</li>`).join("")}</ul>` : '<p>No attachments</p>'}
      <p id="checkout-error" role="alert"></p>
      <div class="actions"><button type="button" id="edit-checkout" class="quiet">Back to edit</button>
      <button type="button" id="submit-checkout">Confirm and save working</button></div>`;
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
        message("Checkout submitted. Your receipt is below.");
      } catch (error) {
        if (dialog.open) dialog.querySelector("#checkout-error").textContent = error.message;
        else message(error.message);
      } finally { submit.disabled = false; }
    };
    dialog.showModal();
  });
}

function submittedReceipt(row) {
  const correction = row.correction;
  return `<section class="stat receipt"><h3>Report submitted</h3>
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
  app.innerHTML = `<section class="card hero"><button type="button" class="quiet" id="back-dashboard">← Dashboard</button>
    <h1>${escape(employee.name)}</h1>
    <p>${escape(employee.designation)} · ${escape(employee.headquarters)} · ${escape(employee.id)}</p>
    <p class="muted">${escape(employee.email)}</p>
    <small>Joined ${escape(employee.joined)}</small></section>
    <section class="card"><h2>${isLeave ? "Apply for leave" : "Daily report"}</h2>
    <label>${isLeave ? "Leave date" : "Reporting date"}<select id="day" required>
      ${dates.map(value => `<option value="${value}"${value === day ? " selected" : ""}>${escape(dateLabel(value))}</option>`).join("")}
    </select></label>
    ${row.started ? `<p>Started at ${escape(row.started.slice(11, 16))} IST${row.ended ? " · Checkout complete" : ""}</p>` : ""}
    ${row.leave_record ? `<p>${escape(row.leave_record.type === "Leave During Probation" ? "Leave" :
      (row.leave_record.category || row.leave_record.type))} · ${escape(row.leave_record.duration)} day</p>` : ""}
    ${holiday ? dayOffCard(day, holiday) : ""}
    ${canWork ? '<form id="start"><button>Report working</button></form>' : ""}
    ${!isLeave && !future && !holiday && row.started && !row.ended && !row.leave_record ? checkout(employee, day) : ""}
    ${row.claim && row.ended ? submittedReceipt(row) : ""}
    ${canApply ? `<section class="stat leave-record"><h3>Leave record</h3>
      ${probation ? "<p>Leave is unavailable for this date.</p>" :
        `<form id="leave" class="form-grid">
          ${select("leave_category", "Leave category", '<option value="">Choose a category</option>' +
            leaveCategories.map(key => `<option>${key}</option>`).join(""))}
          <label>Reason<textarea name="reason" maxlength="4000" required></textarea></label>
          <div><button>Save leave</button></div></form>`}</section>` : ""}
    </section><section class="card"><h2>Month history · ${escape(selectedDay.slice(0, 7))}</h2>
      <p>Regular leave used ${leaveTotals(rows, "Regular Leave")} days</p>
      ${history(rows)}</section>`;
  document.querySelector("#back-dashboard").onclick = async () => {
    try { await dashboard(); } catch (error) { message(error.message); }
  };
  document.querySelector("#day").onchange = async event => {
    if (!event.target.checkValidity()) {
      event.target.reportValidity();
      return;
    }
    selectedDay = event.target.value;
    try { message(""); await employeeView(path); } catch (error) { message(error.message); }
  };
  for (const [id, action, success] of [["start", "start", "Start check-in saved."], ["leave", "leave", future ? "Leave scheduled." : "Leave saved."]]) {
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
  const managerChoices = employees.filter(emp => emp.rank > (currentEmp?.rank || 0));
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
  app.innerHTML = `<section class="card hero stage">
      <h1>Welcome, ${escape(adminFirst)}</h1>
      <p>Savion Admin Console · ${escape(monthLabel)} · ${escape(session.admin?.email || "")}</p>
      <div class="kpi-grid">
        <article class="stat stat-hq"><h3>Active staff</h3><p class="metric">${summary.active} <small>/ ${summary.total}</small></p><small>${summary.inactive} inactive · ${summary.blocked} blocked</small></article>
        <article class="stat stat-ex"><h3>Worked days</h3><p class="metric">${summary.worked_days}</p><small>${summary.open_checkins} open check-in${summary.open_checkins === 1 ? "" : "s"}</small></article>
        <article class="stat stat-out"><h3>Pending reviews</h3><p class="metric">${summary.pending_count}</p><small>${hasPending ? "Needs admin action" : "All caught up"}</small></article>
      </div>
    </section>
    <section class="card"><h2>Pending approvals</h2>
      ${!hasPending ? '<p class="muted">No pending tickets, missing towns, correction requests, alternate emails, or profile reviews.</p>' : `
        ${pending.tickets.map(item => `<article class="entry"><h3>${escape(item.name)} · Ticket fare (${escape(item.day)})</h3>
          <p>${currency.format(item.fare || 0)} · ${escape(item.one_way)} km one way</p>
          <div class="actions">
            <button data-review="Approved" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Approve ticket</button>
            <button class="quiet" data-review="Rejected" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Reject ticket</button>
            <button type="button" class="quiet" data-open-emp="${escape(item.employee)}">Inspect</button>
          </div></article>`).join("")}
        ${pending.towns.map(item => `<article class="entry"><h3>${escape(item.name)} · Unlisted town (${escape(item.day)})</h3>
          <p>${escape(item.category)} · ${escape(item.town)}</p>
          <div class="actions">
            <button data-town="Approved" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Approve town</button>
            <button class="quiet" data-town="Rejected" data-emp="${escape(item.employee)}" data-day="${escape(item.day)}">Reject town</button>
            <button type="button" class="quiet" data-open-emp="${escape(item.employee)}">Inspect</button>
          </div></article>`).join("")}
        ${pending.corrections.map(item => `<article class="entry"><h3>${escape(item.name)} · Report correction (${escape(item.day)})</h3>
          <p>${escape(item.reason)}</p>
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
    <section class="card"><h2>Employee directory · ${escape(monthLabel)}</h2>
      <div class="actions"><button type="button" id="add-employee">Add employee</button></div>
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
    <section id="emp-detail" class="card"><div class="grid">
      <label>Employee<select id="employee">${employees.map(emp => `<option value="${escape(emp.id)}"${emp.id === selectedEmployee ? " selected" : ""}>${escape(emp.name)} · ${escape(emp.id)}${emp.status === "Blocked" ? " (Blocked)" : ""}</option>`).join("")}</select></label>
      ${input("month", "Reporting month", `id="month" type="month" value="${escape(selectedMonth)}"`)}
      ${employee ? `<a class="button" href="/api/export?${escape(params)}">Download employee Excel</a>` : ""}</div>
      <details><summary>Download monthly Excel</summary>
        <form id="monthly-export" class="form-grid">
          <div class="actions">
            <a class="button" href="/api/export-month?scope=all&amp;month=${escape(selectedMonth)}">All employees</a>
            ${groups.length ? `<label>Saved group<select id="export-group"><option value="">Choose a group</option>
              ${groups.map(group => `<option value="${escape(group.name)}">${escape(group.name)}</option>`).join("")}</select></label>` : ""}
          </div>
          <fieldset class="grid"><legend>Select employees</legend>
            ${employees.map(emp => `<label><input type="checkbox" name="employee" value="${escape(emp.id)}"> ${escape(emp.name)}</label>`).join("")}
          </fieldset>
          <div class="actions"><button>Download selected</button></div>
          <details><summary>Save selection as a group</summary>
            ${input("group-name", "Group name", 'maxlength="80"')}
            <button type="button" id="save-export-group">Save group</button>
          </details>
        </form>
      </details>
    </section>
    ${currentEmp ? `<section class="card"><h2>Access &amp; reporting line</h2>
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
    <section class="card"><details><summary>Leave allowances and loss of pay</summary>
      <form id="leave-setup" class="form-grid">
        <fieldset class="grid"><legend>Annual allowances for ${leave.year}</legend>
          ${leaveCategories.map(key => input(key, key, `type="number" min="0" max="366" step="0.5" value="${leave.categories[key]?.allowance ?? ""}"`)).join("")}
        </fieldset>
        ${input("loss_of_pay", "Confirmed loss-of-pay days for " + escape(leave.month),
          `type="number" min="0" max="31" step="0.5" value="${leave.loss_of_pay ?? ""}"`)}
        <p class="muted">Leave a value blank to show it as pending. Enter zero to confirm none.</p>
        <div><button>Save leave figures</button></div>
      </form></details></section>
    <section class="card"><h2>Monthly records · ${escape(currentEmp.name)}</h2><p>Regular leave used ${leaveTotals(rows, "Regular Leave")} days · Probation leave ${leaveTotals(rows, "Leave During Probation")} days</p>
    ${history(rows, true)}</section>` : ""}`;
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
    } catch (error) { message(error.message); }
  };
  const editor = document.querySelector("#profile-editor");
  function openProfileEditor(profile) {
    editor.innerHTML = employeeProfileForm(profile, employees);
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
      await adminView();
      document.querySelector("#emp-detail")?.scrollIntoView();
      message(profile ? "Employee updated." : "Employee added.");
    });
  }
  document.querySelector("#add-employee").onclick = () => openProfileEditor(null);
  document.querySelector("#edit-employee")?.addEventListener("click", async () => {
    try {
      const profile = await api("/api/employee-profile?" + new URLSearchParams({ employee }));
      if (request === updateId) openProfileEditor(profile);
    } catch (error) { message(error.message); }
  });
  const empBody = document.querySelector("#emp-rows");
  const filterSelect = document.querySelector("#emp-filter");
  filterSelect.value = adminFilter;
  function bindOpenButtons(scope = app) {
    scope.querySelectorAll("[data-open-emp]").forEach(button => button.onclick = async () => {
      selectedEmployee = button.dataset.openEmp;
      try {
        message("");
        await adminView();
        document.querySelector("#emp-detail")?.scrollIntoView({ behavior: "smooth" });
      } catch (error) { message(error.message); }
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
      <td>${escape(emp.designation)}<br><small>${escape(emp.headquarters)}</small></td>
      <td>${escape(emp.manager_name || "—")}</td>
      <td>${emp.days_worked} worked · ${emp.leave_days} leave${emp.pending_items ? `<br><span class="badge badge-pending">${emp.pending_items} pending</span>` : ""}</td>
      <td><span class="badge ${emp.status === "Blocked" ? "badge-blocked" : ""}">${escape(emp.activity)}</span><br>
        <small>${emp.profile_confirmed ? "Profile confirmed" : "Profile pending"}${emp.status === "Blocked" ? " · Access blocked" : ""}</small></td>
      <td>${emp.last_reported_at ? escape(reportedDate.format(new Date(emp.last_reported_at))) + " IST" :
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
    } catch (error) { message(error.message); } finally { button.disabled = false; }
  });
  for (const [id, update] of [["employee", value => { selectedEmployee = value; }], ["month", value => { selectedMonth = value; }]]) {
    document.querySelector("#" + id).onchange = async event => {
      if (!event.target.value) return;
      update(event.target.value);
      try { message(""); await adminView(); } catch (error) { message(error.message); }
    };
  }
  app.querySelectorAll("[data-review]").forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      await api("/api/review", { employee: button.dataset.emp || employee, day: button.dataset.day, decision: button.dataset.review });
      await adminView();
      message("Ticket review saved.");
    } catch (error) { message(error.message); } finally { button.disabled = false; }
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
      } catch (error) { message(error.message); } finally { button.disabled = false; }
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

async function boot() {
  app.setAttribute("aria-busy", "true");
  try {
    session = await api("/api/session");
    logout.hidden = !session.role;
    if (!session.role) {
      if (!session.holiday) return welcome();
      app.innerHTML = dayOffCard(session.today, session.holiday) +
        '<div class="actions"><button id="holiday-sign-in" class="quiet">Sign in</button></div>';
      document.querySelector("#holiday-sign-in").onclick = signedOut;
      return;
    }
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
    else if (session.onboarding) welcome();
    else confirmProfile();
  } catch (error) { message(error.message); } finally { app.setAttribute("aria-busy", "false"); }
}

logout.onclick = async () => {
  try {
    const response = await fetch("/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Sign-out failed.");
    location.assign("/");
  } catch (error) { message(error.message); }
};

boot();
