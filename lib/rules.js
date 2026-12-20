export class Invalid extends Error {}

export const BUS_TRAIN_RATE = 2.5;
export const TICKET_MIN_KM = 200;
export const LEAVE_CATEGORIES = ["Casual Leave", "Sick Leave", "Privileged Leave"];
export const DAY = 86400000;
export const IST = 19800000;
export const monthPattern = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
export const panPattern = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const rank = {"business executive": 1, "area business manager": 2, "zonal business manager": 3, "general manager": 4};
export const roleRank = designation => rank[designation?.trim().toLowerCase()] ?? 0;
export const timestamp = () => new Date(Date.now() + IST).toISOString().slice(0, 19) + "+05:30";
export const today = () => timestamp().slice(0, 10);
export const shift = (day, delta) => new Date(Date.parse(day) + delta * DAY).toISOString().slice(0, 10);
export const dateValid = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) && shift(day, 0) === day;
export const monthDays = month => new Date(Date.parse(month + "-01")).getUTCMonth() === 11 ? 31 :
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
export const dayOff = (day, holidays) => holidays[day] ?? (new Date(day).getUTCDay() === 0 ? "Sunday" : null);
export const present = value => value != null && value !== "";

export function requireValid(condition, message) {
  if (!condition) throw new Invalid(message);
}

export function words(value, label, limit) {
  requireValid(typeof value === "string" && value.trim() && value.length <= 4000 &&
    value.trim().split(/\s+/).length <= limit, `Enter ${label} of up to ${limit} words.`);
  return value.trim();
}

export function amount(value, label, { optional = false, integer = false, positive = false } = {}) {
  if (optional && !present(value)) return null;
  const number = Number(value);
  const cents = Math.round(number * 100);
  requireValid((typeof value === "number" || (typeof value === "string" && /^\+?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:e[+-]?\d+)?$/i.test(value.trim()))) &&
    Number.isFinite(number) && number >= 0 && number <= 10000000 && (!positive || number > 0) &&
    (!integer || Number.isInteger(number)) && cents / 100 === number, `Enter a valid ${label.toLowerCase()}.`);
  return number;
}

export function phoneNumber(value) {
  const phone = String(value ?? "").replace(/[\s()-]/g, "").replace(/^\+91/, "");
  return /^[0-9]{10}$/.test(phone) ? phone : null;
}

export function birthPassword(value) {
  if (value instanceof Date) {
    const iso = value.toISOString().slice(0, 10);
    return iso.slice(8) + iso.slice(5, 7) + iso.slice(0, 4);
  }
  if (typeof value !== "string") return null;
  const digits = value.replace(/[\s/-]/g, "");
  if (!/^[0-9]{8}$/.test(digits)) return null;
  const iso = digits.slice(4) + "-" + digits.slice(2, 4) + "-" + digits.slice(0, 2);
  return dateValid(iso) && iso >= "1900-01-01" && iso <= today() ? digits : null;
}

export function emailAddress(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  requireValid(email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email),
    "Enter a valid email address.");
  return email;
}

export function makeProfile(id, {name, email, joined, designation, headquarters, hq, ex, out, bike, ticket, manager_id, phone}) {
  const date = new Date(joined);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 6);
  const month = date.toISOString().slice(0, 7);
  date.setUTCDate(Math.min(day, monthDays(month)));
  return {id, name, email, joined, designation, headquarters, probation_end: date.toISOString().slice(0, 10),
    rates: {"HQ": hq, "EX Station": roleRank(designation) === 1 ? hq : ex, "Outstation": roleRank(designation) >= 2 ? out : null},
    bike, ticket, manager_id, ...(phone ? {phone} : {})};
}

export function reportingDay(day, employee, latest = today()) {
  requireValid(dateValid(day) && day <= latest && day >= employee.joined,
    "Choose a valid reporting date within the available date range.");
  return day;
}

export function entryDay(value, employee, action, holidays) {
  const current = today();
  const day = reportingDay(value, employee, action === "leave" ? shift(current, 7) : current);
  if (action === "leave") requireValid(day >= current, "Leave can be recorded for today or the next seven days.");
  else requireValid(day >= shift(current, -3), "Work can be reported for today or the previous three days.");
  requireValid(!dayOff(day, holidays), "Reporting is closed on Sundays and company holidays.");
  return day;
}

export function visitedDoctors(items = []) {
  requireValid(Array.isArray(items) && items.length <= 100, "Enter up to 100 visited doctors.");
  const seen = new Set();
  return items.map(item => {
    const name = words(item?.name, "the doctor’s name", 20);
    const location = words(item?.location, "the doctor’s location", 20);
    requireValid(name.length <= 120 && location.length <= 120, "Use up to 120 characters for each doctor name and location.");
    const key = JSON.stringify([name.toLowerCase(), location.toLowerCase()]);
    requireValid(!seen.has(key), "Each doctor and location can be added once.");
    seen.add(key);
    return {name, location};
  });
}

function fullDay(data) {
  requireValid(data.duration == null || data.duration === "full", "Only full-day entries are allowed.");
}

export function leaveEntry(data, employee, day) {
  requireValid(day >= employee.probation_end, "Leave is unavailable for this date.");
  fullDay(data);
  requireValid(LEAVE_CATEGORIES.includes(data.leave_category), "Choose a leave category.");
  return {type: "Regular Leave", category: data.leave_category, duration: "full",
    reason: words(data.reason, "a leave reason", 100), submitted_at: timestamp()};
}

export function claim(data, employee, day, uploads, territories) {
  const category = data.category;
  const office = employee.rates.HQ == null;
  requireValid(Object.hasOwn(employee.rates, category) && (office ? category === "HQ" : employee.rates[category] != null),
    "Choose an eligible work category.");
  fullDay(data);
  const visits = visitedDoctors(data.doctor_visits);
  requireValid(["yes", "no"].includes(data.pob), "Choose whether you received any products today.");
  let products = [];
  if (data.pob === "yes") {
    requireValid(typeof data.pob_products === "string" && data.pob_products.length <= 4000, "Enter the products received, one per line.");
    products = data.pob_products.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    requireValid(products.length >= 1 && products.length <= 50 &&
      products.every(product => product.length <= 120 && !/[\x00-\x1f]/.test(product)),
    "Enter 1 to 50 products, one per line, with up to 120 characters per product.");
  }
  const mode = data.mode || "None";
  const hasTicket = uploads.some(item => item.kind === "ticket");
  const hasBills = uploads.some(item => item.kind === "bills");
  requireValid(["None", "Bike", "Car", "Bus", "Train", "Other"].includes(mode), "Choose a travel mode.");
  requireValid(!office || (mode === "None" && !hasTicket && !hasBills && data.other === "no" &&
    !present(data.arrears) && !present(data.mobile)), "Expense claims are unavailable until Savion adds your allowance rates.");
  const full_da = office ? 0 : employee.rates[category];
  const result = {category, duration: "full", full_da, da: full_da, mode,
    summary: visits.length ? visits.map(({name, location}) => `${name} (${location})`).join(", ") : null,
    doctor_visits: visits, pob_products: products,
    doctors: amount(data.doctors, "Doctor count", {integer: true}),
    chemists: amount(data.chemists, "Chemist count", {integer: true}), travel: 0, travel_rate: null, km: null};
  if (mode !== "None") {
    const km = amount(data.km, "Distance", {positive: true});
    result.km = km;
    let rate = null;
    if (mode === "Bike") rate = employee.bike;
    else if (mode === "Car") rate = amount(data.car_rate, "Car rate", {positive: true});
    else if (mode === "Other") result.travel_description = words(data.travel_description, "a travel description", 100);
    else if (data.basis === "ticket") {
      const one_way = amount(data.one_way, "One-way distance");
      requireValid(employee.ticket && one_way > TICKET_MIN_KM && hasTicket,
        "Ticket fare requires employee eligibility, more than 200 km one way, and a ticket.");
      requireValid(category !== "EX Station" || one_way < km, "One-way distance must be less than the actual round-trip distance.");
      const fare = amount(data.fare, "Ticket fare", {positive: true});
      Object.assign(result, {one_way, fare, ticket_review: "Pending", travel: fare});
    } else {
      requireValid(data.basis === "distance", "Choose a bus or train reimbursement basis.");
      for (const [key, label] of [["travel_from", "Travelling from"], ["travel_to", "Travelling to"]]) {
        result[key] = words(data[key], label, 15);
        requireValid(result[key].length <= 100 && !/[\x00-\x1f]/.test(result[key]),
          `${label} must be a single line of up to 100 characters.`);
      }
      rate = BUS_TRAIN_RATE;
    }
    if (rate != null) {
      result.travel_rate = rate;
      const cents = BigInt(Math.round(km * 100)) * BigInt(Math.round(rate * 100));
      result.travel = Number((cents + 50n) / 100n) / 100;
    }
  }
  requireValid(!hasTicket || result.ticket_review, "Attach a ticket only for a ticket fare claim.");
  if (Number(day.slice(8)) === monthDays(day.slice(0, 7))) {
    result.arrears = amount(data.arrears, "Salary arrears", {optional: true});
    result.mobile = amount(data.mobile, "Mobile recharge", {optional: true});
  } else requireValid(!present(data.arrears) && !present(data.mobile), "Salary arrears and mobile recharge are available only at month-end.");
  if (data.other === "yes") {
    result.other_amount = amount(data.other_amount, "Other expense amount", {positive: true});
    result.other_description = words(data.other_description, "an expense description", 100);
  } else requireValid(data.other === "no" && !hasBills, "Choose whether there are other expenses and attach bills only when claiming them.");
  if (category === "HQ") result.town = employee.headquarters;
  else {
    const assigned = territories[category] ?? [];
    if (data.town === "__missing__" || (!assigned.length && data.missing_town)) {
      result.town = words(data.missing_town, "the town name", 15);
      result.town_review = "Pending";
    } else {
      requireValid(assigned.includes(data.town), "Choose an assigned town or flag a missing town.");
      result.town = data.town;
    }
  }
  return result;
}

export function profileReview(employee, data) {
  const expected = {headquarters: employee.headquarters, joined: employee.joined, probation_end: employee.probation_end,
    ...Object.fromEntries(Object.entries(employee.rates).filter(([, rate]) => rate != null))};
  if (employee.bike != null) Object.assign(expected, {bike: employee.bike, bus_train: BUS_TRAIN_RATE});
  const reported = {}, differences = {};
  for (const [key, official] of Object.entries(expected)) {
    let submitted = data[key] ?? (key === "bus_train" ? official : null);
    let matches;
    if (key === "headquarters") {
      submitted = words(submitted, "the headquarters", 30);
      matches = submitted.toLowerCase().replace(/\s+/g, " ") === official.toLowerCase().replace(/\s+/g, " ");
    } else if (["joined", "probation_end"].includes(key)) {
      requireValid(dateValid(submitted), "Enter valid joining and probation dates.");
      matches = submitted === official;
    } else {
      submitted = amount(submitted, `${key} rate`);
      matches = submitted === official;
    }
    reported[key] = submitted;
    if (!matches) differences[key] = {submitted, official};
  }
  return {reported, differences};
}
