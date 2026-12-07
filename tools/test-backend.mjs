// Runs the data service (js/backend/service.js) through all main flows.
//   node tools/test-backend.mjs             → in-memory store (no setup needed)
//   node tools/test-backend.mjs --firebase  → Firebase emulators (run via: npm run test:firebase)
import assert from 'node:assert/strict';
import { createService } from '../js/backend/service.js';
import { createMemoryAdapter } from '../js/backend/memory-adapter.js';

const FIREBASE = process.argv.includes('--firebase');
let adapter;
if (FIREBASE) {
  const [app, auth, firestore] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
  const { createFirebaseAdapter } = await import('../js/backend/firebase-adapter.js');
  adapter = createFirebaseAdapter({ app, auth, firestore }, { apiKey: 'demo-key', projectId: 'demo-dsm', authDomain: 'demo-dsm.firebaseapp.com' }, { emulator: { host: '127.0.0.1' } });
} else {
  adapter = createMemoryAdapter();
}
const svc = createService(adapter);

const call = (action, data = {}) => svc.handle(action, data);
const ok = async (p) => { const res = await p; assert.equal(res.ok, true, JSON.stringify(res)); return res.data; };
const err = async (p, code) => { const res = await p; assert.equal(res.ok, false, 'expected failure'); assert.equal(res.code, code, JSON.stringify(res)); return res; };

let passed = 0;
const tests = [];
const test = (name, fn, opts = {}) => tests.push({ name, fn, opts });

const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const year = today.slice(0, 4);

const school = {
  schoolName: 'Sri Bodhi Dhamma School', address: 'Colombo', username: 'Bodhi', password: 'secret123',
  workingDays: ['Sun'], grades: ['Grade 1', 'Grade 2', 'Grade 3'], subjects: ['Buddha Charithaya', 'Pali', 'Dhamma']
};

test('register validates input', async () => {
  const r = await err(call('register', { ...school, username: 'a', password: '123', grades: [], workingDays: [] }), 'VALIDATION');
  assert.equal(r.extra.fields.username, 'USERNAME_INVALID');
  assert.equal(r.extra.fields.password, 'PASSWORD_SHORT');
  assert.equal(r.extra.fields.grades, 'LIST_REQUIRED');
  assert.equal(r.extra.fields.workingDays, 'LIST_REQUIRED');
  const d = await err(call('register', { ...school, grades: ['A', 'a'] }), 'VALIDATION');
  assert.equal(d.extra.fields.grades, 'DUPLICATE');
});

test('register creates school', async () => {
  const d = await ok(call('register', school));
  assert.ok(d.token);
  assert.equal(d.school.username, 'bodhi');
  await err(call('register', school), 'VALIDATION');
});

test('login / wrong password / lockout', async () => {
  await err(call('login', { username: 'bodhi', password: 'nope' }), 'LOGIN_INVALID');
  const d = await ok(call('login', { username: 'BODHI', password: 'secret123' }));
  assert.ok(d.token);
  if (!FIREBASE) {
    for (let i = 0; i < 5; i++) await call('login', { username: 'x', password: 'y' });
    await err(call('login', { username: 'x', password: 'y' }), 'TOO_MANY_ATTEMPTS');
  }
});

test('load returns settings', async () => {
  const d = await ok(call('load', {}));
  assert.deepEqual(d.settings.grades, school.grades);
  assert.deepEqual(d.settings.workingDays, ['Sun']);
  assert.equal(d.students.length, 0);
});

const student = (over = {}) => ({
  regNo: 'ds/001', fullName: 'Kasun Perera', gender: 'M', birthday: '2014-05-02', grade: 'Grade 1',
  telephone: '077 123 4567', guardianName: 'Nimal Perera', guardianRelationship: 'Father', guardianPhone: '+94771234567', ...over
});

test('student validation', async () => {
  const r = await err(call('saveStudent', { isNew: true, student: student({ birthday: '2100-01-01', guardianPhone: '123', grade: 'Grade 9' }) }), 'VALIDATION');
  assert.equal(r.extra.fields.birthday, 'DATE_FUTURE');
  assert.equal(r.extra.fields.guardianPhone, 'PHONE_INVALID');
  assert.equal(r.extra.fields.grade, 'GRADE_INVALID');
});

test('add students, duplicates rejected, phones normalised', async () => {
  const s = (await ok(call('saveStudent', { isNew: true, student: student() }))).student;
  assert.equal(s.regNo, 'DS/001');
  assert.equal(s.telephone, '0771234567');
  assert.equal(s.guardianPhone, '0771234567');
  assert.equal(s.status, 'Active');
  const r = await err(call('saveStudent', { isNew: true, student: student() }), 'VALIDATION');
  assert.equal(r.extra.fields.regNo, 'REGNO_EXISTS');
  await ok(call('saveStudent', { isNew: true, student: student({ regNo: 'DS/002', fullName: 'Amaya Silva', gender: 'F' }) }));
  await ok(call('saveStudent', { isNew: true, student: student({ regNo: 'DS/003', fullName: 'Dinuka Fernando', grade: 'Grade 2' }) }));
});

test('attendance save / read / summary / report', async () => {
  const a = await ok(call('getAttendance', { grade: 'Grade 1', date: today }));
  assert.equal(a.students.length, 2);
  assert.equal(a.saved, false);
  await ok(call('saveAttendance', { grade: 'Grade 1', date: today, records: { 'DS/001': 'P', 'DS/002': 'A' } }));
  await ok(call('saveAttendance', { grade: 'Grade 1', date: `${year}-01-05`, records: { 'DS/001': 'P', 'DS/002': 'P' } }));
  const b = await ok(call('getAttendance', { grade: 'Grade 1', date: today }));
  assert.equal(b.saved, true);
  assert.equal(b.students.find((s) => s.regNo === 'DS/002').status, 'A');
  const load = await ok(call('load', {}));
  assert.deepEqual(load.attendance.byStudent['DS/001'], { p: 2, a: 0 });
  assert.deepEqual(load.attendance.byStudent['DS/002'], { p: 1, a: 1 });
  assert.equal(load.attendance.lastByGrade['Grade 1'].date, today);
  const rep = await ok(call('attendanceReport', { grade: 'Grade 1', month: `${year}-01` }));
  assert.deepEqual(rep.dates, [`${year}-01-05`]);
  await err(call('saveAttendance', { grade: 'Grade 1', date: '2999-01-01', records: { 'DS/001': 'P' } }), 'VALIDATION');
  await ok(call('deleteAttendance', { grade: 'Grade 1', date: `${year}-01-05` }));
  const load2 = await ok(call('load', {}));
  assert.deepEqual(load2.attendance.byStudent['DS/001'], { p: 1, a: 0 });
});

let examId;
test('exams and marks', async () => {
  const v = await err(call('saveExam', { exam: { name: '', grade: 'Grade 1', year: '20', subjects: [], maxMarks: '5000' } }), 'VALIDATION');
  assert.deepEqual(Object.keys(v.extra.fields).sort(), ['maxMarks', 'name', 'subjects', 'year']);
  const ex = (await ok(call('saveExam', { exam: { name: 'Term 1 test', grade: 'Grade 1', year, term: '1', subjects: ['Pali', 'Dhamma'], maxMarks: 100 } }))).exam;
  examId = ex.examId;
  assert.deepEqual(ex.subjects, ['Pali', 'Dhamma']);
  const bad = await err(call('saveExamMarks', { examId, subject: 'Pali', entries: [{ regNo: 'DS/001', marks: '150' }, { regNo: 'DS/002', marks: 'abc' }] }), 'VALIDATION');
  assert.equal(bad.extra.fields['marks_DS/001'], 'MARKS_RANGE');
  assert.equal(bad.extra.fields['marks_DS/002'], 'NUMBER_INVALID');
  await ok(call('saveExamMarks', { examId, subject: 'Pali', entries: [{ regNo: 'DS/001', marks: '80' }, { regNo: 'DS/002', marks: '90' }] }));
  await ok(call('saveExamMarks', { examId, subject: 'Dhamma', entries: [{ regNo: 'DS/001', marks: '70' }, { regNo: 'DS/002', absent: true }] }));
  const m = await ok(call('getExamMarks', { examId }));
  assert.equal(m.marks.length, 4);
  assert.equal(m.students.length, 2);
  // re-saving replaces
  await ok(call('saveExamMarks', { examId, subject: 'Pali', entries: [{ regNo: 'DS/001', marks: '85' }, { regNo: 'DS/002', marks: '' }] }));
  const m2 = await ok(call('getExamMarks', { examId }));
  assert.equal(m2.marks.filter((x) => x.subject === 'Pali').length, 1);
});

let eventId;
test('events and marks', async () => {
  const ev = (await ok(call('saveEvent', { event: { name: 'Vesak debate', type: 'Debate', date: today, grades: ['Grade 1'], maxMarks: '50' } }))).event;
  eventId = ev.eventId;
  await err(call('saveEventMarks', { eventId, entries: [{ regNo: 'DS/001', marks: '60' }] }), 'VALIDATION');
  await ok(call('saveEventMarks', { eventId, entries: [{ regNo: 'DS/001', marks: '45', place: '1st', remarks: 'Excellent' }, { regNo: 'DS/003', marks: '30' }] }));
  const r = await ok(call('getEventMarks', { eventId }));
  assert.equal(r.entries.length, 2);
  await err(call('saveEvent', { event: { name: 'X', type: 'Nope', date: 'bad' } }), 'VALIDATION');
});

test('prefects', async () => {
  const p = (await ok(call('savePrefect', { prefect: { regNo: 'DS/001', role: 'Prefect', startDate: `${year}-01-01` } }))).prefect;
  const c = await err(call('savePrefect', { prefect: { regNo: 'DS/001', role: 'Prefect', startDate: `${year}-02-01` } }), 'VALIDATION');
  assert.equal(c.extra.fields.role, 'PREFECT_ALREADY_ACTIVE');
  const e2 = await err(call('savePrefect', { prefect: { ...p, endDate: '2000-01-01' } }), 'VALIDATION');
  assert.equal(e2.extra.fields.endDate, 'END_BEFORE_START');
  await ok(call('savePrefect', { prefect: { ...p, endDate: today } }));
});

test('student history', async () => {
  const h = await ok(call('studentHistory', { regNo: 'DS/001' }));
  assert.equal(h.attendance.length, 1);
  assert.equal(h.exams.length, 1);
  assert.equal(h.exams[0].total, 155);
  assert.equal(h.exams[0].rank, 1);
  assert.equal(h.events[0].place, '1st');
  assert.equal(h.prefects.length, 1);
  assert.equal(h.gradeHistory.length, 1);
});

test('move / promote students keeps grade history', async () => {
  await ok(call('moveStudents', { regNos: ['DS/001', 'DS/002'], toGrade: 'Grade 2' }));
  const h = await ok(call('studentHistory', { regNo: 'DS/001' }));
  assert.equal(h.gradeHistory.length, 2);
  assert.equal(h.gradeHistory.filter((x) => !x.toDate)[0].grade, 'Grade 2');
  // old attendance still visible under Grade 1
  assert.equal(h.attendance[0].grade, 'Grade 1');
  await ok(call('moveStudents', { regNos: ['DS/003'], toGrade: '@Graduated' }));
  const load = await ok(call('load', {}));
  assert.equal(load.students.find((s) => s.regNo === 'DS/003').status, 'Graduated');
});

test('settings: remove grade blocked while students active, rename works', async () => {
  const s = (await ok(call('load', {}))).settings;
  const r = await err(call('saveSettings', { ...s, grades: ['Grade 1', 'Grade 3'] }), 'VALIDATION');
  assert.match(r.extra.fields.grades, /^GRADE_HAS_STUDENTS:Grade 2/);
  await ok(call('saveSettings', { ...s, grades: [...s.grades, 'Grade 4'], workingDays: ['Sat', 'Sun'] }));
  await ok(call('renameGrade', { from: 'Grade 2', to: 'Grade Two' }));
  const l = await ok(call('load', {}));
  assert.ok(l.settings.grades.includes('Grade Two'));
  assert.equal(l.students.find((x) => x.regNo === 'DS/001').grade, 'Grade Two');
  await ok(call('getAttendance', { grade: 'Grade 4', date: today }));
});

test('change password', async () => {
  const w = await err(call('changePassword', { currentPassword: 'wrong', newPassword: 'newsecret1' }), 'VALIDATION');
  assert.equal(w.extra.fields.currentPassword, 'PASSWORD_WRONG');
  await ok(call('changePassword', { currentPassword: 'secret123', newPassword: 'newsecret1' }));
  await ok(call('load', {}));
  await ok(call('logout', {}));
  await err(call('login', { username: 'bodhi', password: 'secret123' }), 'LOGIN_INVALID');
  await ok(call('login', { username: 'bodhi', password: 'newsecret1' }));
});

test('excel download has every table', async () => {
  const x = await ok(call('exportXlsx', {}));
  const names = x.sheets.map((s) => s.name);
  ['Settings', 'Students', 'GradeHistory', 'Exams', 'ExamMarks', 'Events', 'EventMarks', 'Prefects'].forEach((n) => assert.ok(names.includes(n), n));
  assert.ok(names.some((n) => n.startsWith('Att_Grade_1')));
  assert.equal(x.sheets.find((s) => s.name === 'Students').rows.length, 4);
  assert.match(x.filename, /[.]xlsx$/);
});

test('delete student removes all records', async () => {
  await ok(call('deleteStudent', { regNo: 'DS/001' }));
  await err(call('studentHistory', { regNo: 'DS/001' }), 'STUDENT_NOT_FOUND');
  const l = await ok(call('load', {}));
  assert.equal(l.eventMarks.filter((m) => m.regNo === 'DS/001').length, 0);
  assert.equal(l.prefects.length, 0);
  await ok(call('deleteExam', { examId }));
  await ok(call('deleteEvent', { eventId }));
});

test('bulk import students (all-or-nothing, row numbers in errors)', async () => {
  const rows = [
    student({ row: 2, regNo: 'IM/001', fullName: 'Import One' }),
    student({ row: 3, regNo: 'IM/002', fullName: 'Import Two', gender: 'F' }),
    student({ row: 4, regNo: 'IM/001', fullName: 'Duplicate', birthday: 'bad' })
  ];
  const r = await err(call('importStudents', { students: rows }), 'VALIDATION');
  assert.equal(r.extra.fields['4.regNo'], 'REGNO_DUPLICATE_FILE');
  assert.equal(r.extra.fields['4.birthday'], 'DATE_INVALID');
  assert.equal((await ok(call('load', {}))).students.filter((s) => s.regNo.startsWith('IM/')).length, 0);
  const d = await ok(call('importStudents', { students: rows.slice(0, 2) }));
  assert.equal(d.added, 2);
  const again = await err(call('importStudents', { students: rows.slice(0, 1) }), 'VALIDATION');
  assert.equal(again.extra.fields['2.regNo'], 'REGNO_EXISTS');
  const h = await ok(call('studentHistory', { regNo: 'IM/002' }));
  assert.equal(h.gradeHistory.length, 1);
  await err(call('importStudents', { students: [] }), 'VALIDATION');
});

test('appoint many prefects at once, skipping current holders', async () => {
  const a = await ok(call('appointPrefects', { regNos: ['IM/001', 'IM/002'], role: 'Prefect', startDate: `${year}-01-01` }));
  assert.equal(a.prefects.length, 2);
  const b = await ok(call('appointPrefects', { regNos: ['IM/001', 'DS/002'], role: 'Prefect', startDate: `${year}-02-01` }));
  assert.deepEqual(b.skipped, ['IM/001']);
  assert.equal(b.prefects.length, 1);
  const v = await err(call('appointPrefects', { regNos: ['IM/001'], role: 'Nope', startDate: '' }), 'VALIDATION');
  assert.equal(v.extra.fields.role, 'REQUIRED');
});

test('attendance download for a date range', async () => {
  const all = await ok(call('attendanceExport', { from: `${year}-01-01`, to: today }));
  assert.deepEqual(all.grades.map((g) => g.grade), ['Grade 1', 'Grade Two', 'Grade 3', 'Grade 4']);
  const g1 = all.grades[0];
  assert.deepEqual(g1.dates, [today]);
  const ds2 = g1.rows.find((r) => r.regNo === 'DS/002');
  assert.equal(ds2.marks[today], 'A');
  assert.equal(ds2.a, 1);
  assert.ok(g1.rows.some((r) => r.regNo === 'IM/001'));
  const one = await ok(call('attendanceExport', { grade: 'Grade 1', from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` }));
  assert.equal(one.grades.length, 1);
  assert.equal(one.grades[0].dates.length, 0);
  const bad = await err(call('attendanceExport', { from: today, to: `${year}-01-01` === today ? '2000-01-01' : `${year}-01-01` }), 'VALIDATION');
  assert.equal(bad.extra.fields.to, 'END_BEFORE_START');
  const g = await err(call('attendanceExport', { grade: 'Nope', from: '', to: today }), 'VALIDATION');
  assert.equal(g.extra.fields.grade, 'GRADE_INVALID');
  assert.equal(g.extra.fields.from, 'REQUIRED');
});

test('promote all: next grade, last grade becomes old students', async () => {
  await ok(call('saveStudent', { isNew: true, student: student({ regNo: 'DS/004', fullName: 'Last Grade', grade: 'Grade 4' }) }));
  await err(call('promoteAll', { date: '2999-01-01' }), 'VALIDATION');
  const before = (await ok(call('load', {}))).students;
  const r = await ok(call('promoteAll', { date: today }));
  assert.equal(r.promoted, 3);
  assert.equal(r.graduated, 1);
  const after = (await ok(call('load', {}))).students;
  const by = (reg) => after.find((s) => s.regNo === reg);
  assert.equal(by('IM/001').grade, 'Grade Two');
  assert.equal(by('IM/002').grade, 'Grade Two');
  assert.equal(by('DS/002').grade, 'Grade 3');
  assert.equal(by('DS/004').status, 'Graduated');
  assert.equal(by('DS/004').grade, 'Grade 4');
  assert.equal(by('DS/003').status, before.find((s) => s.regNo === 'DS/003').status);
  const h = await ok(call('studentHistory', { regNo: 'DS/004' }));
  assert.ok(h.gradeHistory.every((x) => x.toDate));
  const h2 = await ok(call('studentHistory', { regNo: 'IM/001' }));
  assert.equal(h2.gradeHistory.filter((x) => !x.toDate)[0].grade, 'Grade Two');
  // An attendance download for dates before the promotion lists students under their old grade only.
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  const ex = await ok(call('attendanceExport', { from: `${Number(year) - 1}-01-01`, to: yesterday }));
  const regsOf = (g) => ex.grades.find((b) => b.grade === g).rows.map((r) => r.regNo);
  assert.ok(!regsOf('Grade Two').includes('IM/001'));
  assert.ok(!regsOf('Grade 4').includes('DS/004'));
  const now = await ok(call('attendanceExport', { from: today, to: today }));
  assert.ok(now.grades.find((b) => b.grade === 'Grade Two').rows.some((r) => r.regNo === 'IM/001'));
});

test('logout', async () => {
  await ok(call('logout', {}));
  await err(call('load', {}), 'SESSION_EXPIRED');
  await ok(call('login', { username: 'bodhi', password: 'newsecret1' }));
});

test('a school cannot read or change another school', async () => {
  const first = (await ok(call('load', {}))).students.length;
  const firstUid = await adapter.auth.uid();
  await ok(call('logout', {}));
  const other = await ok(call('register', { ...school, username: 'other-school' }));
  assert.notEqual(other.token, firstUid);
  assert.equal((await ok(call('load', {}))).students.length, 0);
  if (FIREBASE) {
    // Go around the service and hit Firestore directly: the security rules must refuse.
    await assert.rejects(adapter.db.get(`schools/${firstUid}/tables/students`), (e) => e.code === 'SESSION_EXPIRED');
    await assert.rejects(adapter.db.tx(async (t) => { t.set(`schools/${firstUid}/tables/students`, { rows: [] }); }),
      (e) => e.code === 'SESSION_EXPIRED');
    await assert.rejects(adapter.db.list('schools'), (e) => e.code === 'SESSION_EXPIRED');
  }
  await ok(call('logout', {}));
  await ok(call('login', { username: 'bodhi', password: 'newsecret1' }));
  assert.equal((await ok(call('load', {}))).students.length, first);
});

for (const t of tests) {
  await t.fn();
  passed++;
  console.log('ok -', t.name);
}
console.log(`\n${passed} tests passed (${FIREBASE ? 'Firebase emulators' : 'in-memory store'})`);
process.exit(0);
