/* =====================================================================
   Azisly MIS – data cleaning rules (PRD v7, section 5)
   Pure JavaScript: no DOM, no network. Used by the browser app and by
   the Node tests (tests/rules.test.js). Change data rules here only.
   ===================================================================== */
var COLUMNS = ['Name', 'Phone', 'Mail ID', 'Course', 'Passing Out Year', 'LinkedIn Profile', 'Facebook Profile', 'College'];
var MANDATORY = COLUMNS.slice(0, 5);
var ERROR_COL = 'Error reason';

var str = function (v) { return v === null || v === undefined ? '' : String(v); };
function res(value, error, note) { var r = { value: value }; if (error) r.error = error; if (note) r.note = note; return r; }

/* ---------- NAME ---------- */
function cleanName(v) {
  var s = str(v).replace(/\s+/g, ' ').trim();
  if (!s) return res('', 'Name is missing');
  if (/\d/.test(s)) return res(s, 'Name has numbers – remove them');
  if (s.indexOf('_') >= 0) return res(s, 'Name has an underscore (_) – remove it');
  if (/[^A-Za-z .'\-,]/.test(s)) return res(s, "Name can only have letters, spaces and . ' - ,");
  var letters = s.replace(/[^A-Za-z]/g, '').length;
  if (letters === 1) return res(s, 'Name is a single letter');
  if (letters < 2) return res(s, 'Name needs at least 2 letters');
  if (s === s.toUpperCase() || s === s.toLowerCase())
    s = s.toLowerCase().replace(/(^|[\s.'\-,])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
  return res(s);
}

/* ---------- PHONE (stored as text, never E.164) ---------- */
var DECIMAL_MSG = 'Phone is in decimal format – type the full 10-digit number';
function cleanPhone(v) {
  var s;
  if (typeof v === 'number') {
    if (!isFinite(v)) return res(str(v), 'Phone is not a number');
    if (Math.floor(v) !== v) return res(str(v), DECIMAL_MSG);
    s = v.toFixed(0);
  } else s = str(v).trim();
  if (!s) return res('', 'Phone is missing');
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(s.replace(/\s/g, ''))) return res(s, 'Phone is in scientific format (like 9.87E+09) – type the full 10-digit number');
  s = s.replace(/^(\+?\d+)\.0+$/, '$1');                       // "9876543210.0" -> "9876543210"
  if (/\d\.\d/.test(s)) return res(s, DECIMAL_MSG);
  var d = s.replace(/\D/g, '');
  if (!d) return res(s, 'Phone has no digits');
  if (d.length === 12) {
    if (d.slice(0, 2) !== '91') return res(s, '12-digit phone must start with 91 – check the number');
    d = d.slice(2);
  } else if (d.length === 11) {
    if (d[0] !== '0') return res(s, '11-digit phone must start with 0 – check the number');
    d = d.slice(1);
  } else if (d.length !== 10) {
    return res(s, 'Phone must be 10 digits – this has ' + d.length);
  }
  if (!/^[6-9]/.test(d)) return res(s, 'Phone must start with 6, 7, 8 or 9 – this starts with ' + d[0]);
  return res(d);
}

/* ---------- MAIL ID ---------- */
var PROVIDERS = ['gmail', 'yahoo', 'outlook', 'hotmail', 'rediffmail', 'icloud'];
var BLOCKED = ['mail', 'email', 'ymail', 'gmx', 'googlemail'];
var GMAIL_TYPOS = ['gnail', 'gmial', 'gmai', 'gmal', 'gamil', 'gmil', 'gmaill', 'gmali', 'gmeil', 'gmaul', 'gmsil', 'gmaik', 'gmaiil', 'gmmail', 'gail', 'gemail', 'gmaio'];
var COM_TYPOS = ['con', 'cm', 'co', 'om', 'cmo', 'comm', 'cim', 'cpm', 'vom', 'xom', 'coom', 'ocm', 'c', 'cok', 'col', 'comn', 'cpom', 'ccom'];
var BAD_EMAIL = 'Mail ID must look like name@domain.com';
var EMAIL_RX = /^[a-z0-9._%+'-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;
// true when w is one edit (insert, delete, replace or swap) away from "gmail"
function nearGmail(w) {
  var t = 'gmail';
  if (w === t || Math.abs(w.length - t.length) > 1) return false;
  var i = 0; while (i < w.length && w[i] === t[i]) i++;
  return w.slice(i + 1) === t.slice(i + 1) || w.slice(i) === t.slice(i + 1) || w.slice(i + 1) === t.slice(i) ||
    (w[i] === t[i + 1] && w[i + 1] === t[i] && w.slice(i + 2) === t.slice(i + 2));
}
function cleanEmail(v) {
  var s = str(v).toLowerCase().replace(/mailto:/g, '').replace(/[\s,]+/g, '');
  if (!s) return res('', 'Mail ID is missing');
  var parts = s.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return res(s, BAD_EMAIL);
  var local = parts[0];
  var labels = parts[1].replace(/\.+$/, '').split('.');
  if (BLOCKED.indexOf(labels[0]) >= 0) return res(s, '@' + labels[0] + ' addresses are not accepted');
  if (labels[0] !== 'gmail' && PROVIDERS.indexOf(labels[0]) < 0 && (GMAIL_TYPOS.indexOf(labels[0]) >= 0 || nearGmail(labels[0]))) labels[0] = 'gmail';
  if (PROVIDERS.indexOf(labels[0]) >= 0 && labels.length <= 2 && (labels.length === 1 || COM_TYPOS.indexOf(labels[1]) >= 0)) labels = [labels[0], 'com'];
  s = local + '@' + labels.join('.');
  if (!EMAIL_RX.test(s) || /^\.|\.$|\.\./.test(local)) return res(s, BAD_EMAIL);
  return res(s);
}

/* ---------- COURSE ---------- */
// short form -> duration in years (Dual Tech 5 and PGDM 2 confirmed by the team)
var COURSES = { BTech: 4, BA: 3, BSc: 3, BCom: 3, BBA: 3, BCA: 3, MA: 2, MSc: 2, MCom: 2, MBA: 2, MTech: 2, BMI: 4, 'Dual Tech': 5, PGDM: 2 };
var ALIASES = {
  btech: 'BTech', bacheloroftechnology: 'BTech',
  ba: 'BA', bachelorofarts: 'BA',
  bsc: 'BSc', bachelorofscience: 'BSc',
  bcom: 'BCom', bachelorofcommerce: 'BCom',
  bba: 'BBA', bachelorofbusinessadministration: 'BBA',
  bca: 'BCA', bachelorofcomputerapplications: 'BCA', bachelorofcomputerapplication: 'BCA',
  ma: 'MA', masterofarts: 'MA',
  msc: 'MSc', masterofscience: 'MSc',
  mcom: 'MCom', masterofcommerce: 'MCom',
  mba: 'MBA', masterofbusinessadministration: 'MBA',
  mtech: 'MTech', masteroftechnology: 'MTech',
  'integratedbba+mba': 'MBA', integratedbbamba: 'MBA', integratedmba: 'MBA',
  'bba+mba': 'BMI', bbamba: 'BMI', bmi: 'BMI',
  'btech+mtech': 'Dual Tech', btechmtech: 'Dual Tech', dualtech: 'Dual Tech', dualdegree: 'Dual Tech',
  pgdm: 'PGDM', postgraduatediplomainmanagement: 'PGDM'
};
var COURSE_HELP = 'use e.g. BTech, BBA, MBA, BSc';
function courseKey(s) {
  return s.toLowerCase().replace(/[^a-z0-9+]/g, '').replace(/^bachelors/, 'bachelor').replace(/^masters/, 'master');
}
function cleanCourse(v) {
  var raw = str(v).replace(/\s+/g, ' ').trim();
  if (!raw) return res('', 'Course is missing – ' + COURSE_HELP);
  var base = raw.replace(/\([^)]*\)?/g, ' ')                     // drop "(CSE)" branch text
    .replace(/&|\band\b/gi, '+')                                 // "&" / "and" mean "+"
    .replace(/\s*\+\s*/g, '+')
    .replace(/[,\-–—:\/|]/g, ' ');
  var tokens = base.split(/\s+/).filter(Boolean);
  // longest run of leading words first: "Bachelor of Technology in CSE" -> BTech
  for (var n = tokens.length; n >= 1; n--) {
    var hit = ALIASES[courseKey(tokens.slice(0, n).join(''))];
    if (hit) return res(hit);
  }
  return res(raw, 'Course not recognised – ' + COURSE_HELP);
}

/* ---------- PASSING OUT YEAR ---------- */
var full = function (y) { return y.length === 2 ? 2000 + Number(y) : Number(y); };
function parseYear(s, course) {
  s = s.replace(/^(\d+)\.0+$/, '$1');
  var m = s.match(/(?:^|\D)(\d{4}|\d{2})\s*(?:-|–|—|\/|to)\s*(\d{4}|\d{2})(?!\d)/i);
  if (m) {
    var a = full(m[1]), b = full(m[2]);
    if (a >= b) return { error: 'Start year must be before end year (e.g. 2022-2026)' };
    return { year: b };
  }
  m = s.match(/(?:started|start|joined|join|admission|admitted|from|since)\D{0,15}?((?:19|20)\d{2})(?!\d)/i);
  if (m) {
    if (!course || !COURSES[course]) return { error: 'Add a valid course to work out the passing year' };
    return { year: Number(m[1]) + COURSES[course] };
  }
  m = s.match(/(?:^|\D)((?:19|20)\d{2})(?!\d)/);
  if (m) return { year: Number(m[1]) };
  if (/^\d{2}$/.test(s)) return { year: 2000 + Number(s) };
  return { error: 'Passing year not recognised – use e.g. 2026 or 2022-2026' };
}
function cleanYear(v, ctx) {
  ctx = ctx || {};
  var max = (ctx.currentYear || new Date().getFullYear()) + 10;
  var s = str(v).trim();
  if (!s) return res('', 'Passing year is missing');
  var r = parseYear(s, ctx.course);
  if (r.error) return res(str(v).trim(), r.error);
  if (r.year < 2000 || r.year > max) return res(str(v).trim(), 'Passing year must be between 2000 and ' + max);
  return res(String(r.year));
}

/* ---------- OPTIONAL FIELDS (never block a row) ---------- */
function linkCleaner(word, label) {
  return function (v) {
    var s = str(v).trim();
    if (!s) return res('');
    if (s.toLowerCase().indexOf(word) < 0) return res('', null, label + ' link was not valid – left blank');
    return res(s);
  };
}
var cleanLinkedIn = linkCleaner('linkedin', 'LinkedIn');
var cleanFacebook = linkCleaner('facebook', 'Facebook');
function cleanCollege(v) { return res(str(v).replace(/\s+/g, ' ').trim()); }

/* ---------- WHOLE ROW ---------- */
// raw: { 'Name': ..., 'Phone': ..., ... } -> { row, errors, notes, changed, ok }
// changed[col] holds the original text of every auto-corrected cell.
function cleanRow(raw, ctx) {
  ctx = ctx || {};
  var row = {}, errors = {}, notes = {}, changed = {};
  function put(col, r) {
    row[col] = r.value;
    if (r.error) errors[col] = r.error;
    if (r.note) notes[col] = r.note;
    var o = str(raw[col]);
    if (!r.error && r.value !== o && !(o.trim() === '' && r.value === '')) changed[col] = o;
  }
  put('Name', cleanName(raw['Name']));
  put('Phone', cleanPhone(raw['Phone']));
  put('Mail ID', cleanEmail(raw['Mail ID']));
  var c = cleanCourse(raw['Course']);
  put('Course', c);
  put('Passing Out Year', cleanYear(raw['Passing Out Year'], { course: c.error ? null : c.value, currentYear: ctx.currentYear }));
  put('LinkedIn Profile', cleanLinkedIn(raw['LinkedIn Profile']));
  put('Facebook Profile', cleanFacebook(raw['Facebook Profile']));
  put('College', cleanCollege(raw['College']));
  return { row: row, errors: errors, notes: notes, changed: changed, ok: Object.keys(errors).length === 0 };
}

/* ---------- HEADER MATCHING (case and spaces ignored, extra columns ignored) ---------- */
var normHeader = function (h) { return str(h).toLowerCase().replace(/\s+/g, ''); };
function mapHeaders(headerRow) {
  var idx = {};
  (headerRow || []).forEach(function (h, i) {
    var k = normHeader(h);
    COLUMNS.forEach(function (c) { if (normHeader(c) === k && !(c in idx)) idx[c] = i; });
  });
  return { idx: idx, missing: MANDATORY.filter(function (c) { return !(c in idx); }) };
}

/* ---------- DUPLICATES: same phone OR same email ---------- */
// existingPhones / existingEmails: values already stored in the database
function createDupIndex(existingPhones, existingEmails) {
  var phones = new Map(), emails = new Map();
  Array.from(existingPhones || []).forEach(function (p) { phones.set(p, 0); });
  Array.from(existingEmails || []).forEach(function (e) { emails.set(e, 0); });
  return {
    check: function (row) {
      var p = phones.get(row['Phone']), e = emails.get(row['Mail ID']);
      if (p !== undefined) return p === 0 ? 'Phone already in database' : 'Same phone as row ' + p;
      if (e !== undefined) return e === 0 ? 'Mail ID already in database' : 'Same Mail ID as row ' + e;
      return null;
    },
    add: function (row, rowNo) { phones.set(row['Phone'], rowNo); emails.set(row['Mail ID'], rowNo); }
  };
}

export {
  COLUMNS, MANDATORY, ERROR_COL, COURSES,
  cleanName, cleanPhone, cleanEmail, cleanCourse, cleanYear,
  cleanLinkedIn, cleanFacebook, cleanCollege,
  cleanRow, mapHeaders, createDupIndex,
};
