// Shared rules: constants, error helpers and validation used by both the screens (instant feedback)
// and the data service (final check before saving).

export const APP_VERSION = '2.0.0';

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const GENDERS = ['M', 'F'];
export const STATUSES = ['Active', 'Left', 'Graduated'];
export const RELATIONSHIPS = ['Mother', 'Father', 'Grandmother', 'Grandfather', 'Brother', 'Sister', 'Uncle', 'Aunt', 'Guardian', 'Other'];
export const EVENT_TYPES = ['Debate', 'TalentShow', 'Meditation', 'PrefectProgram', 'Sports', 'Quiz', 'Essay', 'Art', 'Other'];
export const PREFECT_ROLES = ['HeadPrefect', 'DeputyHeadPrefect', 'SeniorPrefect', 'Prefect', 'JuniorPrefect', 'ClassMonitor', 'Other'];
export const MAX_IMPORT = 1000;

/** Column order of each table (used for the Excel download). */
export const SCHEMA = {
  Students: ['RegNo', 'FullName', 'NameWithInitials', 'Gender', 'Birthday', 'Grade', 'Telephone', 'Address',
    'GuardianName', 'GuardianRelationship', 'GuardianPhone', 'AdmissionDate', 'Status', 'Notes', 'CreatedAt', 'UpdatedAt'],
  GradeHistory: ['RegNo', 'Grade', 'Year', 'FromDate', 'ToDate'],
  Exams: ['ExamId', 'Name', 'Grade', 'Year', 'Term', 'Date', 'Subjects', 'MaxMarks', 'CreatedAt'],
  ExamMarks: ['ExamId', 'RegNo', 'Subject', 'Marks', 'Absent'],
  Events: ['EventId', 'Name', 'Type', 'Date', 'Grades', 'Description', 'MaxMarks', 'CreatedAt'],
  EventMarks: ['EventId', 'RegNo', 'Marks', 'Place', 'Remarks'],
  Prefects: ['PrefectId', 'RegNo', 'Role', 'StartDate', 'EndDate', 'Notes']
};

/* ---------------- Errors ---------------- */

export class AppError extends Error {
  constructor(code, field, extra) {
    super(code);
    this.code = code;
    this.field = field || null;
    this.extra = extra || null;
  }
}

export function fail_(code, field, extra) { throw new AppError(code, field, extra); }
export function failFields_(fields) { throw new AppError('VALIDATION', null, { fields }); }
export function hasKeys_(o) { return Object.keys(o).length > 0; }

/* ---------------- Small helpers ---------------- */

const pad2 = (n) => (n < 10 ? '0' : '') + n;
export function isoDate_(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
export function today_() { return isoDate_(new Date()); }
export function nowIso_() {
  const d = new Date();
  return isoDate_(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

export function randomHex_(len) {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}
export function newId_(prefix) { return prefix + randomHex_(10).toUpperCase(); }

export function str_(v, max) {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return max ? s.slice(0, max + 1) : s;
}

export function keyOf_(h) { return h.charAt(0).toLowerCase() + h.slice(1); }

export function splitList_(s) {
  if (Array.isArray(s)) return s;
  return String(s || '').split('|').map((x) => x.trim()).filter(Boolean);
}

export function dayOf_(date) {
  const p = date.split('-').map(Number);
  return DAYS[new Date(p[0], p[1] - 1, p[2]).getDay()];
}

/* ---------------- Validation ---------------- */

export function validDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const p = s.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2] && p[0] >= 1900 && p[0] <= 2200;
}

/** Normalises a Sri Lankan phone number to 0XXXXXXXXX, or returns null when invalid. */
export function normPhone_(s) {
  const v = String(s || '').replace(/[\s\-().]/g, '');
  const m = /^(?:\+94|0094|94|0)?([1-9]\d{8})$/.exec(v);
  return m ? '0' + m[1] : null;
}

export function normUsername_(s) { return String(s || '').trim().toLowerCase(); }

export function cleanList_(arr, max) {
  const out = [];
  (Array.isArray(arr) ? arr : splitList_(arr)).forEach((x) => {
    const v = str_(x, max);
    if (v) out.push(v);
  });
  return out;
}

/** Validates a list of names (grades/subjects). Returns an error code or ''. */
export function listError_(list) {
  if (!list.length) return 'LIST_REQUIRED';
  const seen = {};
  for (const v of list) {
    if (v.length > 40) return 'TOO_LONG';
    if (/[|[\]:*?/\\]/.test(v)) return 'INVALID_CHARS';
    const k = v.toLowerCase();
    if (seen[k]) return 'DUPLICATE';
    seen[k] = true;
  }
  return '';
}

export function validateSchoolSetup_(d, isRegister) {
  const e = {};
  const schoolName = str_(d.schoolName, 100);
  if (!schoolName) e.schoolName = 'REQUIRED'; else if (schoolName.length > 100) e.schoolName = 'TOO_LONG';
  if (str_(d.address, 200).length > 200) e.address = 'TOO_LONG';
  if (isRegister) {
    const u = normUsername_(d.username);
    if (!u) e.username = 'REQUIRED'; else if (!/^[a-z0-9._-]{3,30}$/.test(u)) e.username = 'USERNAME_INVALID';
    const p = String(d.password || '');
    if (!p) e.password = 'REQUIRED'; else if (p.length < 8) e.password = 'PASSWORD_SHORT'; else if (p.length > 100) e.password = 'TOO_LONG';
  }
  const days = (Array.isArray(d.workingDays) ? d.workingDays : []).filter((x) => DAYS.includes(x));
  if (!days.length) e.workingDays = 'LIST_REQUIRED';
  const ge = listError_(cleanList_(d.grades, 41));
  if (ge) e.grades = ge;
  const se = listError_(cleanList_(d.subjects, 41));
  if (se) e.subjects = se;
  if (!isRegister && d.academicYear !== undefined && !/^\d{4}$/.test(String(d.academicYear))) e.academicYear = 'YEAR_INVALID';
  return e;
}

/** Trims and normalises a student object coming from the form. */
export function cleanStudent_(s) {
  s = s || {};
  const out = {};
  SCHEMA.Students.forEach((h) => { out[keyOf_(h)] = str_(s[keyOf_(h)], 600); });
  out.regNo = out.regNo.toUpperCase();
  const t = normPhone_(out.telephone); if (t) out.telephone = t;
  const g = normPhone_(out.guardianPhone); if (g) out.guardianPhone = g;
  return out;
}

/** Returns {field: errorCode} for a cleaned student. */
export function validateStudent_(s, settings) {
  const e = {};
  const today = today_();
  if (!s.regNo) e.regNo = 'REQUIRED'; else if (!/^[A-Z0-9][A-Z0-9/\-_.]{0,19}$/.test(s.regNo)) e.regNo = 'REGNO_INVALID';
  if (!s.fullName) e.fullName = 'REQUIRED'; else if (s.fullName.length > 150) e.fullName = 'TOO_LONG';
  if (s.nameWithInitials.length > 80) e.nameWithInitials = 'TOO_LONG';
  if (!s.gender) e.gender = 'REQUIRED'; else if (!GENDERS.includes(s.gender)) e.gender = 'VALUE_INVALID';
  if (!s.birthday) e.birthday = 'REQUIRED';
  else if (!validDate_(s.birthday)) e.birthday = 'DATE_INVALID';
  else if (s.birthday > today) e.birthday = 'DATE_FUTURE';
  if (!s.grade) e.grade = 'REQUIRED';
  else if (settings && !(settings.grades || []).includes(s.grade)) e.grade = 'GRADE_INVALID';
  if (s.telephone && !normPhone_(s.telephone)) e.telephone = 'PHONE_INVALID';
  if (s.address.length > 200) e.address = 'TOO_LONG';
  if (!s.guardianName) e.guardianName = 'REQUIRED'; else if (s.guardianName.length > 150) e.guardianName = 'TOO_LONG';
  if (!s.guardianRelationship) e.guardianRelationship = 'REQUIRED';
  else if (!RELATIONSHIPS.includes(s.guardianRelationship)) e.guardianRelationship = 'VALUE_INVALID';
  if (!s.guardianPhone) e.guardianPhone = 'REQUIRED'; else if (!normPhone_(s.guardianPhone)) e.guardianPhone = 'PHONE_INVALID';
  if (s.admissionDate) {
    if (!validDate_(s.admissionDate)) e.admissionDate = 'DATE_INVALID';
    else if (s.admissionDate > today) e.admissionDate = 'DATE_FUTURE';
    else if (!e.birthday && s.admissionDate < s.birthday) e.admissionDate = 'DATE_BEFORE_BIRTHDAY';
  }
  if (s.status && !STATUSES.includes(s.status)) e.status = 'VALUE_INVALID';
  if (s.notes.length > 500) e.notes = 'TOO_LONG';
  return e;
}

export function cleanExam_(x) {
  x = x || {};
  return {
    examId: str_(x.examId, 20), name: str_(x.name, 100), grade: str_(x.grade, 41), year: str_(x.year, 4),
    term: str_(x.term, 10), date: str_(x.date, 10), subjects: cleanList_(x.subjects, 41),
    maxMarks: str_(x.maxMarks, 6)
  };
}

export function validateExam_(x, settings) {
  const e = {};
  if (!x.name) e.name = 'REQUIRED'; else if (x.name.length > 100) e.name = 'TOO_LONG';
  if (!x.grade) e.grade = 'REQUIRED'; else if (settings && !settings.grades.includes(x.grade)) e.grade = 'GRADE_INVALID';
  if (!/^\d{4}$/.test(x.year)) e.year = 'YEAR_INVALID';
  if (x.term && !['1', '2', '3'].includes(x.term)) e.term = 'VALUE_INVALID';
  if (x.date && !validDate_(x.date)) e.date = 'DATE_INVALID';
  if (!x.subjects.length) e.subjects = 'LIST_REQUIRED';
  const m = Number(x.maxMarks);
  if (x.maxMarks === '') e.maxMarks = 'REQUIRED';
  else if (!isFinite(m) || m <= 0 || m > 1000) e.maxMarks = 'NUMBER_RANGE';
  return e;
}

export function cleanEvent_(x) {
  x = x || {};
  return {
    eventId: str_(x.eventId, 20), name: str_(x.name, 100), type: str_(x.type, 30), date: str_(x.date, 10),
    grades: cleanList_(x.grades, 41), description: str_(x.description, 500), maxMarks: str_(x.maxMarks, 6)
  };
}

export function validateEvent_(x, settings) {
  const e = {};
  if (!x.name) e.name = 'REQUIRED'; else if (x.name.length > 100) e.name = 'TOO_LONG';
  if (!EVENT_TYPES.includes(x.type)) e.type = 'REQUIRED';
  if (!x.date) e.date = 'REQUIRED'; else if (!validDate_(x.date)) e.date = 'DATE_INVALID';
  if (settings) x.grades.forEach((g) => { if (!settings.grades.includes(g)) e.grades = 'GRADE_INVALID'; });
  if (x.description.length > 500) e.description = 'TOO_LONG';
  if (x.maxMarks !== '') {
    const m = Number(x.maxMarks);
    if (!isFinite(m) || m < 0 || m > 1000) e.maxMarks = 'NUMBER_RANGE';
  }
  return e;
}

export function cleanPrefect_(x) {
  x = x || {};
  return {
    prefectId: str_(x.prefectId, 20), regNo: str_(x.regNo, 20).toUpperCase(), role: str_(x.role, 30),
    startDate: str_(x.startDate, 10), endDate: str_(x.endDate, 10), notes: str_(x.notes, 300)
  };
}

export function validatePrefect_(x) {
  const e = {};
  if (!x.regNo) e.regNo = 'REQUIRED';
  if (!PREFECT_ROLES.includes(x.role)) e.role = 'REQUIRED';
  if (!x.startDate) e.startDate = 'REQUIRED'; else if (!validDate_(x.startDate)) e.startDate = 'DATE_INVALID';
  if (x.endDate) {
    if (!validDate_(x.endDate)) e.endDate = 'DATE_INVALID';
    else if (x.startDate && x.endDate < x.startDate) e.endDate = 'END_BEFORE_START';
  }
  if (x.notes.length > 300) e.notes = 'TOO_LONG';
  return e;
}

/** Validates a marks value; returns '' when ok. max <= 0 means no upper limit check. */
export function marksError_(v, max) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  if (!isFinite(n) || String(v).trim() === '') return 'NUMBER_INVALID';
  if (n < 0 || (max > 0 && n > max)) return 'MARKS_RANGE';
  return '';
}
