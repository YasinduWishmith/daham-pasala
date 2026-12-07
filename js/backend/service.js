/**
 * The school data service: every action the screens can call (load, saveStudent, saveAttendance, …).
 *
 * It runs in the browser and stores data through a small `db` adapter:
 *   - firebase-adapter.js → Cloud Firestore + Firebase Authentication (the real website)
 *   - memory-adapter.js   → localStorage / memory (demo mode and the tests)
 *
 * Data layout (everything of a school lives under schools/{schoolId}, schoolId = the login's uid):
 *   schools/{sid}                     { username, createdAt, settings }
 *   schools/{sid}/tables/{name}       { rows: [...] }   name = students | gradeHistory | exams | events | eventMarks | prefects
 *   schools/{sid}/examMarks/{examId}  { rows: [...] }
 *   schools/{sid}/attendance/{gradeKey}_{year}  { grade, gradeKey, year, names: {regNo: name}, days: {date: {regNo: 'P'|'A'}} }
 * Whole tables are kept in one document each so that loading a school costs only a few document reads.
 *
 * db adapter:  get(path) → data|null · list(collectionPath) → [{id, data}] · tx(async (t) => …) with
 *              t.get(path), t.set(path, data), t.delete(path) (all reads before writes).
 * auth adapter: uid() · register(username, password) → uid · login(username, password) → uid · logout() ·
 *              changePassword(current, next).
 */
import {
  AppError, fail_, failFields_, hasKeys_, today_, nowIso_, newId_, randomHex_, str_, splitList_, dayOf_,
  validDate_, normUsername_, cleanList_, listError_, validateSchoolSetup_, cleanStudent_, validateStudent_,
  cleanExam_, validateExam_, cleanEvent_, validateEvent_, cleanPrefect_, validatePrefect_, marksError_,
  DAYS, SCHEMA, MAX_IMPORT, APP_VERSION, keyOf_
} from './rules.js';

const TABLES = ['students', 'gradeHistory', 'exams', 'events', 'eventMarks', 'prefects'];

export function createService({ db, auth }) {
  const schoolPath = (sid) => 'schools/' + sid;
  const tablePath = (sid, name) => `schools/${sid}/tables/${name}`;
  const examMarksPath = (sid, id) => `schools/${sid}/examMarks/${id}`;
  const attPath = (sid, key, year) => `schools/${sid}/attendance/${key}_${year}`;
  const rowsOf = (doc) => (doc && Array.isArray(doc.rows) ? doc.rows : []);

  /* ---------------- Settings ---------------- */

  function settingsOf(school) {
    const s = { ...((school && school.settings) || {}) };
    s.grades = Array.isArray(s.grades) ? s.grades : [];
    s.subjects = Array.isArray(s.subjects) ? s.subjects : [];
    s.workingDays = Array.isArray(s.workingDays) ? s.workingDays : [];
    s.gradeKeys = s.gradeKeys && typeof s.gradeKeys === 'object' ? { ...s.gradeKeys } : {};
    s.academicYear = String(s.academicYear || new Date().getFullYear());
    s.schoolName = s.schoolName || '';
    s.address = s.address || '';
    return s;
  }

  /** Every grade gets a fixed key, so renaming a grade keeps its attendance. */
  function ensureGradeKeys(s) {
    s.grades.forEach((g) => { if (!s.gradeKeys[g]) s.gradeKeys[g] = 'g' + randomHex_(8); });
  }

  function publicSettings(s) {
    return {
      schoolName: s.schoolName, address: s.address, workingDays: s.workingDays, grades: s.grades,
      subjects: s.subjects, academicYear: s.academicYear
    };
  }

  function gradeKey(s, grade) {
    if (!s.grades.includes(grade)) failFields_({ grade: 'GRADE_INVALID' });
    return s.gradeKeys[grade] || fail_('SERVER_ERROR');
  }

  /* ---------------- Context ---------------- */

  async function context() {
    const sid = await auth.uid();
    if (!sid) fail_('SESSION_EXPIRED');
    const school = await db.get(schoolPath(sid));
    if (!school) fail_('SESSION_EXPIRED');
    return { sid, school };
  }

  /** Reads tables inside a transaction: tx.load('students') → rows; tx.save('students', rows). */
  function tables(t, sid) {
    return {
      load: async (name) => rowsOf(await t.get(tablePath(sid, name))),
      save: (name, rows) => t.set(tablePath(sid, name), { rows })
    };
  }

  const readTable = async (sid, name) => rowsOf(await db.get(tablePath(sid, name)));

  /* ---------------- Account ---------------- */

  async function register(d) {
    const e = validateSchoolSetup_(d, true);
    if (hasKeys_(e)) failFields_(e);
    const username = normUsername_(d.username);
    const sid = await auth.register(username, String(d.password));
    const settings = {
      schoolName: str_(d.schoolName, 100),
      address: str_(d.address, 200),
      workingDays: DAYS.filter((x) => d.workingDays.includes(x)),
      grades: cleanList_(d.grades, 41),
      subjects: cleanList_(d.subjects, 41),
      academicYear: String(new Date().getFullYear()),
      gradeKeys: {}
    };
    ensureGradeKeys(settings);
    await db.tx(async (t) => { t.set(schoolPath(sid), { username, createdAt: nowIso_(), settings }); });
    return { token: sid, school: { name: settings.schoolName, username } };
  }

  async function login(d) {
    const username = normUsername_(d.username);
    const password = String(d.password || '');
    const e = {};
    if (!username) e.username = 'REQUIRED';
    if (!password) e.password = 'REQUIRED';
    if (hasKeys_(e)) failFields_(e);
    const sid = await auth.login(username, password);
    const school = await db.get(schoolPath(sid));
    if (!school) { await auth.logout(); fail_('LOGIN_INVALID'); }
    return { token: sid, school: { name: settingsOf(school).schoolName, username: school.username } };
  }

  async function logout() { await auth.logout(); return {}; }

  async function changePassword(c, d) {
    const e = {};
    const cur = String(d.currentPassword || '');
    const next = String(d.newPassword || '');
    if (!cur) e.currentPassword = 'REQUIRED';
    if (!next) e.newPassword = 'REQUIRED'; else if (next.length < 8) e.newPassword = 'PASSWORD_SHORT'; else if (next.length > 100) e.newPassword = 'TOO_LONG';
    if (hasKeys_(e)) failFields_(e);
    await auth.changePassword(cur, next);
    return {};
  }

  /* ---------------- Settings ---------------- */

  async function saveSettings(c, d) {
    const e = validateSchoolSetup_(d, false);
    if (hasKeys_(e)) failFields_(e);
    let out;
    await db.tx(async (t) => {
      const school = await t.get(schoolPath(c.sid));
      const s = settingsOf(school);
      const students = await tables(t, c.sid).load('students');
      const grades = cleanList_(d.grades, 41);
      const busy = s.grades.filter((g) => !grades.includes(g) && students.some((st) => st.grade === g && st.status === 'Active'));
      if (busy.length) failFields_({ grades: 'GRADE_HAS_STUDENTS:' + busy.join(', ') });
      s.schoolName = str_(d.schoolName, 100);
      s.address = str_(d.address, 200);
      s.workingDays = DAYS.filter((x) => d.workingDays.includes(x));
      s.grades = grades;
      s.subjects = cleanList_(d.subjects, 41);
      if (d.academicYear) s.academicYear = String(d.academicYear);
      ensureGradeKeys(s);
      t.set(schoolPath(c.sid), { ...school, settings: s });
      out = s;
    });
    return { settings: publicSettings(out) };
  }

  async function renameGrade(c, d) {
    const from = str_(d.from, 41);
    const to = str_(d.to, 41);
    let out;
    await db.tx(async (t) => {
      const school = await t.get(schoolPath(c.sid));
      const s = settingsOf(school);
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const gh = await T.load('gradeHistory');
      const exams = await T.load('exams');
      const events = await T.load('events');
      const idx = s.grades.indexOf(from);
      if (idx < 0) failFields_({ from: 'GRADE_INVALID' });
      if (!to) failFields_({ to: 'REQUIRED' });
      const err = listError_(s.grades.map((g, i) => (i === idx ? to : g)));
      if (err) failFields_({ to: err });
      s.grades[idx] = to;
      s.gradeKeys[to] = s.gradeKeys[from];
      delete s.gradeKeys[from];
      ensureGradeKeys(s);
      const ren = (x) => { if (x.grade === from) x.grade = to; };
      students.forEach(ren); gh.forEach(ren); exams.forEach(ren);
      events.forEach((x) => { x.grades = splitList_(x.grades).map((g) => (g === from ? to : g)); });
      t.set(schoolPath(c.sid), { ...school, settings: s });
      T.save('students', students); T.save('gradeHistory', gh); T.save('exams', exams); T.save('events', events);
      out = s;
    });
    return { settings: publicSettings(out) };
  }

  /* ---------------- Load ---------------- */

  async function load(c) {
    const s = settingsOf(c.school);
    const [students, exams, events, eventMarks, prefects, att] = await Promise.all([
      readTable(c.sid, 'students'), readTable(c.sid, 'exams'), readTable(c.sid, 'events'),
      readTable(c.sid, 'eventMarks'), readTable(c.sid, 'prefects'),
      Promise.all(s.grades.map((g) => db.get(attPath(c.sid, s.gradeKeys[g], s.academicYear))))
    ]);
    return {
      school: { name: s.schoolName, username: c.school.username },
      settings: publicSettings(s),
      students, exams: exams.map(examOut), events: events.map(eventOut), eventMarks, prefects,
      attendance: attendanceSummary(s, att)
    };
  }

  const examOut = (x) => ({ ...x, subjects: splitList_(x.subjects) });
  const eventOut = (x) => ({ ...x, grades: splitList_(x.grades) });

  /** Per-student present/absent counts for the academic year, and the latest day per grade. */
  function attendanceSummary(s, docs) {
    const byStudent = {};
    const lastByGrade = {};
    s.grades.forEach((g, i) => {
      const days = (docs[i] && docs[i].days) || {};
      let last = '';
      Object.keys(days).forEach((date) => {
        let used = false;
        Object.entries(days[date]).forEach(([reg, v]) => {
          if (v !== 'P' && v !== 'A') return;
          used = true;
          const b = byStudent[reg] || (byStudent[reg] = { p: 0, a: 0 });
          if (v === 'P') b.p++; else b.a++;
        });
        if (used && date > last) last = date;
      });
      if (last) {
        let p = 0, a = 0;
        Object.values(days[last]).forEach((v) => { if (v === 'P') p++; else if (v === 'A') a++; });
        lastByGrade[g] = { date: last, p, a };
      }
    });
    return { year: s.academicYear, byStudent, lastByGrade };
  }

  /* ---------------- Excel download ---------------- */

  async function exportXlsx(c) {
    const s = settingsOf(c.school);
    const [tbl, marks, att] = await Promise.all([
      Promise.all(TABLES.map((n) => readTable(c.sid, n))),
      db.list(`schools/${c.sid}/examMarks`),
      db.list(`schools/${c.sid}/attendance`)
    ]);
    const T = {};
    TABLES.forEach((n, i) => { T[n] = tbl[i]; });
    const sheet = (name, cols, rows) => ({
      name, rows: [cols].concat(rows.map((o) => cols.map((h) => {
        const v = o[keyOf_(h)];
        return Array.isArray(v) ? v.join(' | ') : (v === undefined || v === null ? '' : String(v));
      })))
    });
    const sheets = [
      { name: 'Settings', rows: [['Key', 'Value'], ['SchoolName', s.schoolName], ['Address', s.address],
        ['WorkingDays', s.workingDays.join(' | ')], ['Grades', s.grades.join(' | ')], ['Subjects', s.subjects.join(' | ')],
        ['AcademicYear', s.academicYear]] },
      sheet('Students', SCHEMA.Students, T.students),
      sheet('GradeHistory', SCHEMA.GradeHistory, T.gradeHistory)
    ];
    // One attendance sheet per grade, all years together, a column per date.
    const keyToGrade = {};
    Object.entries(s.gradeKeys).forEach(([g, k]) => { keyToGrade[k] = g; });
    const byGrade = {};
    att.forEach(({ data }) => {
      const g = keyToGrade[data.gradeKey] || data.grade || data.gradeKey;
      const b = byGrade[g] || (byGrade[g] = { names: {}, days: {} });
      Object.assign(b.names, data.names || {});
      Object.assign(b.days, data.days || {});
    });
    const names = {};
    T.students.forEach((x) => { names[x.regNo] = x.fullName; });
    const order = s.grades.concat(Object.keys(byGrade).filter((g) => !s.grades.includes(g)));
    const used = {};
    order.forEach((g) => {
      const b = byGrade[g];
      if (!b) return;
      const dates = Object.keys(b.days).sort();
      const regs = {};
      dates.forEach((dt) => Object.keys(b.days[dt]).forEach((r) => { regs[r] = names[r] || b.names[r] || ''; }));
      const rows = Object.keys(regs).sort((x, y) => regs[x].localeCompare(regs[y]))
        .map((r) => [r, regs[r]].concat(dates.map((dt) => b.days[dt][r] || '')));
      let name = ('Att_' + g.replace(/[[\]:*?/\\']/g, '').replace(/\s+/g, '_')).slice(0, 28);
      let n = 2;
      const base = name;
      while (used[name]) name = base + '_' + n++;
      used[name] = true;
      sheets.push({ name, rows: [['RegNo', 'FullName'].concat(dates)].concat(rows) });
    });
    const allMarks = [];
    marks.forEach(({ data }) => allMarks.push(...rowsOf(data)));
    sheets.push(
      sheet('Exams', SCHEMA.Exams, T.exams), sheet('ExamMarks', SCHEMA.ExamMarks, allMarks),
      sheet('Events', SCHEMA.Events, T.events), sheet('EventMarks', SCHEMA.EventMarks, T.eventMarks),
      sheet('Prefects', SCHEMA.Prefects, T.prefects)
    );
    const fname = (s.schoolName || 'school').replace(/[^\w඀-෿஀-௿ -]+/g, '').trim() || 'school';
    return { filename: fname + ' ' + today_() + '.xlsx', sheets };
  }

  /* ---------------- Students ---------------- */

  const findStudent = (students, regNo) => students.findIndex((x) => x.regNo === regNo);

  function changeGrade(gh, regNo, grade, date) {
    gh.forEach((h) => { if (h.regNo === regNo && !h.toDate) h.toDate = date; });
    if (grade) gh.push({ regNo, grade, year: date.slice(0, 4), fromDate: date, toDate: '' });
  }

  async function saveStudent(c, d) {
    const s = cleanStudent_(d.student);
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const gh = await T.load('gradeHistory');
      const e = validateStudent_(s, settings);
      if (hasKeys_(e)) failFields_(e);
      const idx = findStudent(students, s.regNo);
      const today = today_();
      if (d.isNew) {
        if (idx >= 0) failFields_({ regNo: 'REGNO_EXISTS' });
        s.status = s.status || 'Active';
        s.admissionDate = s.admissionDate || today;
        s.createdAt = nowIso_();
        s.updatedAt = s.createdAt;
        students.push(s);
        changeGrade(gh, s.regNo, s.grade, s.admissionDate);
      } else {
        if (idx < 0) fail_('STUDENT_NOT_FOUND');
        const old = students[idx];
        s.createdAt = old.createdAt;
        s.updatedAt = nowIso_();
        s.status = s.status || old.status || 'Active';
        if (s.status !== 'Active') {
          if (old.status === 'Active') changeGrade(gh, s.regNo, '', today);
        } else if (old.status !== 'Active' || old.grade !== s.grade) {
          changeGrade(gh, s.regNo, s.grade, today);
        }
        students[idx] = s;
      }
      T.save('students', students);
      T.save('gradeHistory', gh);
    });
    return { student: s };
  }

  /**
   * Adds many students at once (from the Excel template). All-or-nothing: when any row is invalid nothing
   * is saved and the errors come back as fields named "<row>.<field>" (row = the row number in the file).
   */
  async function importStudents(c, d) {
    const list = Array.isArray(d.students) ? d.students : [];
    if (!list.length) failFields_({ students: 'LIST_REQUIRED' });
    if (list.length > MAX_IMPORT) failFields_({ students: 'TOO_MANY_ROWS' });
    let added;
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const gh = await T.load('gradeHistory');
      const existing = new Set(students.map((s) => s.regNo));
      const seen = new Set();
      const e = {};
      added = [];
      const now = nowIso_();
      const today = today_();
      list.forEach((raw, i) => {
        const row = Number(raw && raw.row) || i + 2;
        const s = cleanStudent_(raw);
        s.status = 'Active';
        const errs = validateStudent_(s, settings);
        if (!errs.regNo) {
          if (existing.has(s.regNo)) errs.regNo = 'REGNO_EXISTS';
          else if (seen.has(s.regNo)) errs.regNo = 'REGNO_DUPLICATE_FILE';
        }
        seen.add(s.regNo);
        Object.keys(errs).forEach((k) => { e[row + '.' + k] = errs[k]; });
        if (hasKeys_(errs)) return;
        s.admissionDate = s.admissionDate || today;
        s.createdAt = now;
        s.updatedAt = now;
        added.push(s);
      });
      if (hasKeys_(e)) failFields_(e);
      added.forEach((s) => {
        students.push(s);
        changeGrade(gh, s.regNo, s.grade, s.admissionDate);
      });
      T.save('students', students);
      T.save('gradeHistory', gh);
    });
    return { added: added.length, students: added };
  }

  async function deleteStudent(c, d) {
    const regNo = str_(d.regNo, 20).toUpperCase();
    const [markDocs, attDocs] = await Promise.all([
      db.list(`schools/${c.sid}/examMarks`), db.list(`schools/${c.sid}/attendance`)
    ]);
    const markIds = markDocs.filter(({ data }) => rowsOf(data).some((m) => m.regNo === regNo)).map((x) => x.id);
    const attIds = attDocs.filter(({ data }) => Object.values(data.days || {}).some((day) => regNo in day) || regNo in (data.names || {}))
      .map((x) => x.id);
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const loaded = {};
      for (const n of ['students', 'gradeHistory', 'eventMarks', 'prefects']) loaded[n] = await T.load(n);
      const marks = [];
      for (const id of markIds) marks.push([id, await t.get(examMarksPath(c.sid, id))]);
      const atts = [];
      for (const id of attIds) atts.push([id, await t.get(`schools/${c.sid}/attendance/${id}`)]);
      if (findStudent(loaded.students, regNo) < 0) fail_('STUDENT_NOT_FOUND');
      const notIt = (x) => x.regNo !== regNo;
      Object.entries(loaded).forEach(([n, rows]) => {
        const keep = rows.filter(notIt);
        if (keep.length !== rows.length) T.save(n, keep);
      });
      marks.forEach(([id, doc]) => { if (doc) t.set(examMarksPath(c.sid, id), { rows: rowsOf(doc).filter(notIt) }); });
      atts.forEach(([id, doc]) => {
        if (!doc) return;
        const days = {};
        Object.entries(doc.days || {}).forEach(([dt, day]) => {
          const rest = { ...day };
          delete rest[regNo];
          if (Object.keys(rest).length) days[dt] = rest;
        });
        const names = { ...(doc.names || {}) };
        delete names[regNo];
        t.set(`schools/${c.sid}/attendance/${id}`, { ...doc, days, names });
      });
    });
    return {};
  }

  /** Moves students to another grade, or marks them Graduated / Left (toGrade = '@Graduated' / '@Left'). */
  async function moveStudents(c, d) {
    const regNos = (Array.isArray(d.regNos) ? d.regNos : []).map((r) => str_(r, 20).toUpperCase());
    const to = str_(d.toGrade, 41);
    if (!regNos.length) failFields_({ regNos: 'LIST_REQUIRED' });
    const special = to === '@Graduated' || to === '@Left';
    const date = d.date && validDate_(d.date) ? d.date : today_();
    const changed = [];
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const gh = await T.load('gradeHistory');
      if (!special && !settings.grades.includes(to)) failFields_({ toGrade: 'GRADE_INVALID' });
      changed.length = 0;
      regNos.forEach((r) => {
        const i = findStudent(students, r);
        if (i < 0) return;
        const st = students[i];
        if (special) {
          st.status = to.slice(1);
          changeGrade(gh, r, '', date);
        } else {
          if (st.grade === to && st.status === 'Active') return;
          st.grade = to;
          st.status = 'Active';
          changeGrade(gh, r, to, date);
        }
        st.updatedAt = nowIso_();
        changed.push(st);
      });
      T.save('students', students);
      T.save('gradeHistory', gh);
    });
    return { students: changed };
  }

  /**
   * Year-end promotion: every Active student moves to the next grade in the school's grade list; students in
   * the last grade become old students (status Graduated). Students in a grade that is no longer in the list
   * are left as they are. One transaction, so it is all or nothing.
   */
  async function promoteAll(c, d) {
    const date = str_(d.date, 10) || today_();
    if (!validDate_(date)) failFields_({ date: 'DATE_INVALID' });
    if (date > today_()) failFields_({ date: 'DATE_FUTURE' });
    let promoted = 0, graduated = 0, skipped = 0;
    const changed = [];
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const gh = await T.load('gradeHistory');
      const grades = settings.grades;
      promoted = graduated = skipped = 0;
      changed.length = 0;
      const now = nowIso_();
      students.forEach((st) => {
        if (st.status !== 'Active') return;
        const i = grades.indexOf(st.grade);
        if (i < 0) { skipped++; return; }
        if (i === grades.length - 1) {
          st.status = 'Graduated';
          changeGrade(gh, st.regNo, '', date);
          graduated++;
        } else {
          st.grade = grades[i + 1];
          changeGrade(gh, st.regNo, st.grade, date);
          promoted++;
        }
        st.updatedAt = now;
        changed.push(st);
      });
      if (!changed.length) fail_('NOTHING_TO_PROMOTE');
      T.save('students', students);
      T.save('gradeHistory', gh);
    });
    return { promoted, graduated, skipped, students: changed };
  }

  async function studentHistory(c, d) {
    const regNo = str_(d.regNo, 20).toUpperCase();
    const s = settingsOf(c.school);
    const [students, gh, exams, events, eventMarks, prefects, markDocs, attDocs] = await Promise.all([
      readTable(c.sid, 'students'), readTable(c.sid, 'gradeHistory'), readTable(c.sid, 'exams'),
      readTable(c.sid, 'events'), readTable(c.sid, 'eventMarks'), readTable(c.sid, 'prefects'),
      db.list(`schools/${c.sid}/examMarks`), db.list(`schools/${c.sid}/attendance`)
    ]);
    const idx = findStudent(students, regNo);
    if (idx < 0) fail_('STUDENT_NOT_FOUND');
    const keyToGrade = {};
    Object.entries(s.gradeKeys).forEach(([g, k]) => { keyToGrade[k] = g; });

    const attendance = [];
    attDocs.forEach(({ data }) => {
      const grade = keyToGrade[data.gradeKey] || data.grade || '';
      Object.entries(data.days || {}).forEach(([date, day]) => {
        const v = day[regNo];
        if (v === 'P' || v === 'A') attendance.push({ date, grade, status: v });
      });
    });
    attendance.sort((a, b) => (a.date < b.date ? 1 : -1));

    const marksByExam = {};
    markDocs.forEach(({ id, data }) => { marksByExam[id] = rowsOf(data); });
    const examResults = [];
    exams.map(examOut).forEach((ex) => {
      const em = marksByExam[ex.examId] || [];
      const mine = em.filter((m) => m.regNo === regNo);
      if (!mine.length) return;
      const totals = {};
      em.forEach((m) => { totals[m.regNo] = (totals[m.regNo] || 0) + (m.absent === 'Y' ? 0 : Number(m.marks) || 0); });
      const myTotal = totals[regNo];
      let rank = 1;
      Object.keys(totals).forEach((k) => { if (totals[k] > myTotal) rank++; });
      examResults.push({
        exam: ex, total: myTotal, rank, of: Object.keys(totals).length,
        marks: mine.map((m) => ({ subject: m.subject, marks: m.marks, absent: m.absent === 'Y' }))
      });
    });
    examResults.sort((a, b) => ((a.exam.date || a.exam.year) < (b.exam.date || b.exam.year) ? 1 : -1));

    const evMap = {};
    events.map(eventOut).forEach((ev) => { evMap[ev.eventId] = ev; });
    const eventResults = eventMarks
      .filter((m) => m.regNo === regNo && evMap[m.eventId])
      .map((m) => ({ event: evMap[m.eventId], marks: m.marks, place: m.place, remarks: m.remarks }))
      .sort((a, b) => (a.event.date < b.event.date ? 1 : -1));

    return {
      student: students[idx],
      gradeHistory: gh.filter((h) => h.regNo === regNo).sort((a, b) => (a.fromDate < b.fromDate ? 1 : -1)),
      attendance,
      exams: examResults,
      events: eventResults,
      prefects: prefects.filter((p) => p.regNo === regNo).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))
    };
  }

  /* ---------------- Attendance ---------------- */

  function checkGradeDate(settings, d) {
    const e = {};
    const grade = str_(d.grade, 41);
    const date = str_(d.date, 10);
    if (!grade) e.grade = 'REQUIRED'; else if (!settings.grades.includes(grade)) e.grade = 'GRADE_INVALID';
    if (!date) e.date = 'REQUIRED'; else if (!validDate_(date)) e.date = 'DATE_INVALID'; else if (date > today_()) e.date = 'DATE_FUTURE';
    if (hasKeys_(e)) failFields_(e);
    return { grade, date };
  }

  async function getAttendance(c, d) {
    const s = settingsOf(c.school);
    const gd = checkGradeDate(s, d);
    const [doc, students] = await Promise.all([
      db.get(attPath(c.sid, gradeKey(s, gd.grade), gd.date.slice(0, 4))), readTable(c.sid, 'students')
    ]);
    const day = doc && doc.days && doc.days[gd.date];
    const marks = day || {};
    const list = students.filter((x) => (x.grade === gd.grade && x.status === 'Active') || marks[x.regNo])
      .map((x) => ({ regNo: x.regNo, fullName: x.fullName, gender: x.gender, status: marks[x.regNo] || '' }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    return { grade: gd.grade, date: gd.date, saved: !!day, workingDay: s.workingDays.includes(dayOf_(gd.date)), students: list };
  }

  async function saveAttendance(c, d) {
    const records = d.records && typeof d.records === 'object' ? d.records : {};
    const regNos = Object.keys(records);
    let gd;
    await db.tx(async (t) => {
      const s = settingsOf(await t.get(schoolPath(c.sid)));
      gd = checkGradeDate(s, d);
      if (!regNos.length) failFields_({ records: 'LIST_REQUIRED' });
      const key = gradeKey(s, gd.grade);
      const path = attPath(c.sid, key, gd.date.slice(0, 4));
      const students = await tables(t, c.sid).load('students');
      const doc = (await t.get(path)) || {};
      const names = {};
      students.forEach((x) => { names[x.regNo] = x.fullName; });
      regNos.forEach((r) => {
        if (!Object.prototype.hasOwnProperty.call(names, r)) fail_('STUDENT_NOT_FOUND');
        if (!['P', 'A', ''].includes(records[r])) failFields_({ records: 'VALUE_INVALID' });
      });
      const days = { ...(doc.days || {}) };
      const day = { ...(days[gd.date] || {}) };
      const docNames = { ...(doc.names || {}) };
      regNos.forEach((r) => {
        if (records[r]) day[r] = records[r]; else delete day[r];
        docNames[r] = names[r];
      });
      days[gd.date] = day;
      t.set(path, { grade: gd.grade, gradeKey: key, year: gd.date.slice(0, 4), names: docNames, days });
    });
    let p = 0, a = 0;
    regNos.forEach((r) => { if (records[r] === 'P') p++; else if (records[r] === 'A') a++; });
    return { grade: gd.grade, date: gd.date, p, a };
  }

  async function deleteAttendance(c, d) {
    await db.tx(async (t) => {
      const s = settingsOf(await t.get(schoolPath(c.sid)));
      const gd = checkGradeDate(s, d);
      const path = attPath(c.sid, gradeKey(s, gd.grade), gd.date.slice(0, 4));
      const doc = await t.get(path);
      if (!doc || !doc.days || !doc.days[gd.date]) return;
      const days = { ...doc.days };
      delete days[gd.date];
      t.set(path, { ...doc, days });
    });
    return {};
  }

  async function attendanceReport(c, d) {
    const s = settingsOf(c.school);
    const grade = str_(d.grade, 41);
    const month = str_(d.month, 7);
    if (!s.grades.includes(grade)) failFields_({ grade: 'GRADE_INVALID' });
    if (!/^\d{4}(-\d{2})?$/.test(month)) failFields_({ month: 'DATE_INVALID' });
    const [doc, students] = await Promise.all([
      db.get(attPath(c.sid, gradeKey(s, grade), month.slice(0, 4))), readTable(c.sid, 'students')
    ]);
    const days = (doc && doc.days) || {};
    const dates = Object.keys(days).filter((dt) => dt.indexOf(month) === 0).sort();
    const regs = {};
    students.forEach((x) => { if (x.grade === grade && x.status === 'Active') regs[x.regNo] = x.fullName; });
    const known = {};
    students.forEach((x) => { known[x.regNo] = x.fullName; });
    dates.forEach((dt) => Object.keys(days[dt]).forEach((r) => {
      if (!regs[r]) regs[r] = known[r] || (doc.names && doc.names[r]) || r;
    }));
    const rows = Object.keys(regs).map((reg) => {
      const m = {};
      let p = 0, a = 0;
      dates.forEach((dt) => {
        const v = days[dt][reg] || '';
        m[dt] = v;
        if (v === 'P') p++; else if (v === 'A') a++;
      });
      return { regNo: reg, fullName: regs[reg], marks: m, p, a };
    }).sort((x, y) => x.fullName.localeCompare(y.fullName));
    return { grade, month, dates, rows };
  }

  /**
   * Attendance between two dates (inclusive) for one grade or all grades, for the Excel download.
   * Returns one block per grade: the dates with attendance, and each student's marks and totals.
   */
  async function attendanceExport(c, d) {
    const s = settingsOf(c.school);
    const from = str_(d.from, 10);
    const to = str_(d.to, 10);
    const e = {};
    if (!from) e.from = 'REQUIRED'; else if (!validDate_(from)) e.from = 'DATE_INVALID';
    if (!to) e.to = 'REQUIRED'; else if (!validDate_(to)) e.to = 'DATE_INVALID';
    if (!e.from && !e.to && to < from) e.to = 'END_BEFORE_START';
    if (!e.from && !e.to && Number(to.slice(0, 4)) - Number(from.slice(0, 4)) > 9) e.to = 'RANGE_TOO_LONG';
    const grade = str_(d.grade, 41);
    if (grade && !s.grades.includes(grade)) e.grade = 'GRADE_INVALID';
    if (hasKeys_(e)) failFields_(e);
    const grades = grade ? [grade] : s.grades;
    const years = [];
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.push(String(y));
    const paths = [];
    grades.forEach((g) => years.forEach((y) => paths.push([g, attPath(c.sid, gradeKey(s, g), y)])));
    const [docs, students, gh] = await Promise.all([
      Promise.all(paths.map(([, p]) => db.get(p))), readTable(c.sid, 'students'), readTable(c.sid, 'gradeHistory')
    ]);
    const known = {};
    students.forEach((x) => { known[x.regNo] = x.fullName; });
    // Who was in a grade during the range (from grade history), so students promoted later are not listed
    // with empty cells under their new grade.
    const inGrade = {};
    const hasHistory = new Set();
    gh.forEach((h) => {
      hasHistory.add(h.regNo);
      if (h.fromDate <= to && (!h.toDate || h.toDate > from)) (inGrade[h.grade] = inGrade[h.grade] || new Set()).add(h.regNo);
    });
    const out = grades.map((g) => {
      const days = {};
      const names = {};
      paths.forEach(([pg], i) => {
        if (pg !== g || !docs[i]) return;
        Object.assign(names, docs[i].names || {});
        Object.entries(docs[i].days || {}).forEach(([dt, day]) => { if (dt >= from && dt <= to) days[dt] = day; });
      });
      const dates = Object.keys(days).sort();
      const regs = {};
      const members = inGrade[g] || new Set();
      students.forEach((x) => {
        if (members.has(x.regNo) || (x.grade === g && x.status === 'Active' && !hasHistory.has(x.regNo))) regs[x.regNo] = x.fullName;
      });
      dates.forEach((dt) => Object.keys(days[dt]).forEach((r) => { if (!regs[r]) regs[r] = known[r] || names[r] || r; }));
      const rows = Object.keys(regs).map((reg) => {
        const m = {};
        let p = 0, a = 0;
        dates.forEach((dt) => {
          const v = days[dt][reg] || '';
          m[dt] = v;
          if (v === 'P') p++; else if (v === 'A') a++;
        });
        return { regNo: reg, fullName: regs[reg], marks: m, p, a };
      }).sort((x, y) => x.fullName.localeCompare(y.fullName));
      return { grade: g, dates, rows };
    });
    return { from, to, schoolName: s.schoolName, grades: out };
  }

  /* ---------------- Exams ---------------- */

  async function saveExam(c, d) {
    const x = cleanExam_(d.exam);
    let row;
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const exams = await T.load('exams');
      const e = validateExam_(x, settings);
      if (hasKeys_(e)) failFields_(e);
      row = { examId: x.examId, name: x.name, grade: x.grade, year: x.year, term: x.term, date: x.date,
        subjects: x.subjects, maxMarks: String(Number(x.maxMarks)), createdAt: '' };
      if (x.examId) {
        const i = exams.findIndex((y) => y.examId === x.examId);
        if (i < 0) fail_('EXAM_NOT_FOUND');
        row.createdAt = exams[i].createdAt;
        exams[i] = row;
      } else {
        row.examId = newId_('X');
        row.createdAt = nowIso_();
        exams.push(row);
      }
      T.save('exams', exams);
    });
    return { exam: examOut(row) };
  }

  async function deleteExam(c, d) {
    const id = str_(d.examId, 20);
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const exams = await T.load('exams');
      const keep = exams.filter((x) => x.examId !== id);
      if (keep.length === exams.length) fail_('EXAM_NOT_FOUND');
      T.save('exams', keep);
      t.delete(examMarksPath(c.sid, id));
    });
    return {};
  }

  function findExam(exams, id) {
    const ex = exams.find((x) => x.examId === id);
    if (!ex) fail_('EXAM_NOT_FOUND');
    return examOut(ex);
  }

  async function getExamMarks(c, d) {
    const id = str_(d.examId, 20);
    const [exams, doc, all] = await Promise.all([
      readTable(c.sid, 'exams'), db.get(examMarksPath(c.sid, id || '_')), readTable(c.sid, 'students')
    ]);
    const ex = findExam(exams, id);
    const marks = rowsOf(doc);
    const withMarks = new Set(marks.map((m) => m.regNo));
    const students = all
      .filter((s) => (s.grade === ex.grade && s.status === 'Active') || withMarks.has(s.regNo))
      .map((s) => ({ regNo: s.regNo, fullName: s.fullName }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    return { exam: ex, students, marks };
  }

  async function saveExamMarks(c, d) {
    const id = str_(d.examId, 20);
    const subject = str_(d.subject, 41);
    const entries = Array.isArray(d.entries) ? d.entries : [];
    let saved = 0;
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const ex = findExam(await T.load('exams'), id);
      const students = await T.load('students');
      const doc = await t.get(examMarksPath(c.sid, ex.examId));
      if (!ex.subjects.includes(subject)) failFields_({ subject: 'VALUE_INVALID' });
      const max = Number(ex.maxMarks) || 100;
      const known = new Set(students.map((s) => s.regNo));
      const e = {};
      entries.forEach((en) => {
        const r = str_(en.regNo, 20);
        if (!known.has(r)) fail_('STUDENT_NOT_FOUND');
        const err = en.absent ? '' : marksError_(en.marks, max);
        if (err) e['marks_' + r] = err;
      });
      if (hasKeys_(e)) failFields_(e);
      const touched = new Set(entries.map((en) => str_(en.regNo, 20)));
      const all = rowsOf(doc).filter((m) => !(m.subject === subject && touched.has(m.regNo)));
      saved = 0;
      entries.forEach((en) => {
        const r = str_(en.regNo, 20);
        const v = str_(en.marks, 10);
        if (!en.absent && v === '') return;
        all.push({ examId: ex.examId, regNo: r, subject, marks: en.absent ? '' : String(Number(v)), absent: en.absent ? 'Y' : '' });
        saved++;
      });
      t.set(examMarksPath(c.sid, ex.examId), { rows: all });
    });
    return { saved };
  }

  /* ---------------- Events ---------------- */

  async function saveEvent(c, d) {
    const x = cleanEvent_(d.event);
    let row;
    await db.tx(async (t) => {
      const settings = settingsOf(await t.get(schoolPath(c.sid)));
      const T = tables(t, c.sid);
      const events = await T.load('events');
      const e = validateEvent_(x, settings);
      if (hasKeys_(e)) failFields_(e);
      row = { eventId: x.eventId, name: x.name, type: x.type, date: x.date, grades: x.grades,
        description: x.description, maxMarks: x.maxMarks === '' ? '' : String(Number(x.maxMarks)), createdAt: '' };
      if (x.eventId) {
        const i = events.findIndex((y) => y.eventId === x.eventId);
        if (i < 0) fail_('EVENT_NOT_FOUND');
        row.createdAt = events[i].createdAt;
        events[i] = row;
      } else {
        row.eventId = newId_('V');
        row.createdAt = nowIso_();
        events.push(row);
      }
      T.save('events', events);
    });
    return { event: eventOut(row) };
  }

  async function deleteEvent(c, d) {
    const id = str_(d.eventId, 20);
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const events = await T.load('events');
      const marks = await T.load('eventMarks');
      const keep = events.filter((x) => x.eventId !== id);
      if (keep.length === events.length) fail_('EVENT_NOT_FOUND');
      T.save('events', keep);
      T.save('eventMarks', marks.filter((m) => m.eventId !== id));
    });
    return {};
  }

  function findEvent(events, id) {
    const ev = events.find((x) => x.eventId === id);
    if (!ev) fail_('EVENT_NOT_FOUND');
    return eventOut(ev);
  }

  async function getEventMarks(c, d) {
    const [events, marks] = await Promise.all([readTable(c.sid, 'events'), readTable(c.sid, 'eventMarks')]);
    const ev = findEvent(events, str_(d.eventId, 20));
    return { event: ev, entries: marks.filter((m) => m.eventId === ev.eventId) };
  }

  /** Replaces the full participant list of an event. */
  async function saveEventMarks(c, d) {
    const entries = Array.isArray(d.entries) ? d.entries : [];
    let rows;
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const ev = findEvent(await T.load('events'), str_(d.eventId, 20));
      const students = await T.load('students');
      const marks = await T.load('eventMarks');
      const max = Number(ev.maxMarks) || 0;
      const known = new Set(students.map((s) => s.regNo));
      const e = {};
      const seen = new Set();
      rows = [];
      entries.forEach((en) => {
        const r = str_(en.regNo, 20);
        if (!known.has(r)) fail_('STUDENT_NOT_FOUND');
        if (seen.has(r)) return;
        seen.add(r);
        const m = str_(en.marks, 10);
        const err = marksError_(m, max);
        if (err) e['marks_' + r] = err;
        const place = str_(en.place, 40);
        const remarks = str_(en.remarks, 200);
        if (place.length > 40) e['place_' + r] = 'TOO_LONG';
        if (remarks.length > 200) e['remarks_' + r] = 'TOO_LONG';
        rows.push({ eventId: ev.eventId, regNo: r, marks: m === '' ? '' : String(Number(m)), place, remarks });
      });
      if (hasKeys_(e)) failFields_(e);
      T.save('eventMarks', marks.filter((m) => m.eventId !== ev.eventId).concat(rows));
    });
    return { entries: rows };
  }

  /* ---------------- Prefects ---------------- */

  async function savePrefect(c, d) {
    const x = cleanPrefect_(d.prefect);
    const e = validatePrefect_(x);
    if (hasKeys_(e)) failFields_(e);
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const students = await T.load('students');
      const all = await T.load('prefects');
      if (findStudent(students, x.regNo) < 0) failFields_({ regNo: 'STUDENT_NOT_FOUND' });
      const clash = all.some((p) => p.prefectId !== x.prefectId && p.regNo === x.regNo && p.role === x.role && !p.endDate && !x.endDate);
      if (clash) failFields_({ role: 'PREFECT_ALREADY_ACTIVE' });
      if (x.prefectId) {
        const i = all.findIndex((p) => p.prefectId === x.prefectId);
        if (i < 0) fail_('NOT_FOUND');
        all[i] = x;
      } else {
        x.prefectId = newId_('P');
        all.push(x);
      }
      T.save('prefects', all);
    });
    return { prefect: x };
  }

  /** Appoints many students to the same position at once. Students already holding it are skipped. */
  async function appointPrefects(c, d) {
    const regNos = (Array.isArray(d.regNos) ? d.regNos : []).map((r) => str_(r, 20).toUpperCase());
    if (!regNos.length) failFields_({ regNos: 'LIST_REQUIRED' });
    const base = cleanPrefect_({ regNo: regNos[0], role: d.role, startDate: d.startDate, endDate: d.endDate, notes: d.notes });
    const e = validatePrefect_(base);
    if (hasKeys_(e)) failFields_(e);
    let added, skipped;
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const known = new Set((await T.load('students')).map((s) => s.regNo));
      const all = await T.load('prefects');
      added = [];
      skipped = [];
      const seen = new Set();
      regNos.forEach((r) => {
        if (!known.has(r)) fail_('STUDENT_NOT_FOUND');
        if (seen.has(r)) return;
        seen.add(r);
        const active = all.some((p) => p.regNo === r && p.role === base.role && !p.endDate);
        if (active && !base.endDate) { skipped.push(r); return; }
        const p = { prefectId: newId_('P'), regNo: r, role: base.role, startDate: base.startDate, endDate: base.endDate, notes: base.notes };
        all.push(p);
        added.push(p);
      });
      if (added.length) T.save('prefects', all);
    });
    return { prefects: added, skipped };
  }

  async function deletePrefect(c, d) {
    const id = str_(d.prefectId, 20);
    await db.tx(async (t) => {
      const T = tables(t, c.sid);
      const all = await T.load('prefects');
      const keep = all.filter((p) => p.prefectId !== id);
      if (keep.length === all.length) fail_('NOT_FOUND');
      T.save('prefects', keep);
    });
    return {};
  }

  /* ---------------- Dispatcher ---------------- */

  const PUBLIC = { ping: async () => ({ version: APP_VERSION }), register, login };
  const PRIVATE = {
    load, logout, saveSettings, renameGrade, changePassword, exportXlsx,
    saveStudent, importStudents, deleteStudent, moveStudents, promoteAll, studentHistory,
    getAttendance, saveAttendance, deleteAttendance, attendanceReport, attendanceExport,
    saveExam, deleteExam, getExamMarks, saveExamMarks,
    saveEvent, deleteEvent, getEventMarks, saveEventMarks,
    savePrefect, appointPrefects, deletePrefect
  };

  /** Runs an action. Resolves with {ok: true, data} or {ok: false, code, field, extra, detail}. */
  async function handle(action, data) {
    try {
      const d = data && typeof data === 'object' ? data : {};
      if (Object.prototype.hasOwnProperty.call(PUBLIC, action)) return { ok: true, data: await PUBLIC[action](d) };
      if (!Object.prototype.hasOwnProperty.call(PRIVATE, action)) fail_('UNKNOWN_ACTION');
      const c = await context();
      return { ok: true, data: await PRIVATE[action](c, d) };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, code: err.code, field: err.field, extra: err.extra };
      console.error(err);
      return { ok: false, code: 'SERVER_ERROR', detail: String(err && err.message ? err.message : err) };
    }
  }

  return { handle };
}
