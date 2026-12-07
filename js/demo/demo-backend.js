// Demo mode: the data service runs on an in-browser store saved in localStorage (no Firebase needed).
import { createService } from '../backend/service.js';
import { createMemoryAdapter } from '../backend/memory-adapter.js';

let storage = null;
try { storage = window.localStorage; } catch (e) { /* private mode: memory only */ }
const mem = createMemoryAdapter({ storage });
const inner = createService(mem);

/** Same interface as the real service, with a little latency so loading states are visible. */
export const service = {
  async handle(action, data) {
    await new Promise((r) => setTimeout(r, 150));
    return inner.handle(action, data);
  }
};

export function resetDemo() { mem.reset(); }

/** Creates a sample school (username "demo", password "demo1234") with students and records. */
export async function seedDemo() {
  const call = async (action, data) => {
    const r = await inner.handle(action, data);
    if (!r.ok) throw new Error(action + ': ' + JSON.stringify(r));
    return r.data;
  };
  const login = await inner.handle('login', { username: 'demo', password: 'demo1234' });
  if (login.ok) return login.data;
  const reg = await call('register', {
    schoolName: 'Sri Saddharmodaya Daham Pasala', address: 'Kandy Road, Kelaniya', username: 'demo', password: 'demo1234',
    workingDays: ['Sun'], grades: ['1 ශ්‍රේණිය', '2 ශ්‍රේණිය', '3 ශ්‍රේණිය', '4 ශ්‍රේණිය', '5 ශ්‍රේණිය'],
    subjects: ['බුද්ධ චරිතය', 'ධර්මය', 'පාලි', 'සීලය']
  });
  const settings = (await call('load', {})).settings;
  const first = ['Kasun', 'Nethmi', 'Dulaj', 'Sanduni', 'Tharindu', 'Imasha', 'Pasindu', 'Hiruni', 'Ravindu', 'Sachini', 'Yasiru', 'Dinithi', 'Chamod', 'Senuri', 'Akila', 'Thisari', 'Vihanga', 'Kavindi', 'Lahiru', 'Methsara'];
  const last = ['Perera', 'Silva', 'Fernando', 'Jayasinghe', 'Bandara', 'Wijesinghe', 'Gunawardena', 'Rathnayake'];
  const rels = ['Mother', 'Father', 'Mother', 'Father', 'Grandmother'];
  const now = new Date();
  const year = now.getFullYear();
  let n = 1;
  const rows = [];
  settings.grades.forEach((g, gi) => {
    for (let i = 0; i < 6; i++) {
      const f = first[(gi * 6 + i) % first.length];
      const l = last[(gi * 3 + i) % last.length];
      const female = /i$|ni$|ri$|ki$/.test(f) || ['Nethmi', 'Sanduni', 'Imasha', 'Hiruni', 'Sachini', 'Dinithi', 'Senuri', 'Thisari', 'Kavindi', 'Methsara'].includes(f);
      rows.push({
          regNo: 'DP/' + String(n).padStart(3, '0'), fullName: `${f} ${l}`, nameWithInitials: `${l[0]}. ${f}`,
          gender: female ? 'F' : 'M', birthday: `${year - 6 - gi}-${String((i % 12) + 1).padStart(2, '0')}-${String(10 + i).padStart(2, '0')}`,
          grade: g, telephone: '07' + String(71234500 + n), address: 'Kelaniya',
          guardianName: `${['Nimal', 'Kumari', 'Sunil', 'Chandrika', 'Ranjith'][i % 5]} ${l}`, guardianRelationship: rels[i % 5],
          guardianPhone: '07' + String(76543200 + n), admissionDate: `${year - gi}-01-08`
      });
      n++;
    }
  });
  await call('importStudents', { students: rows });
  const students = (await call('load', {})).students;
  // Attendance for the last 6 Sundays.
  const d = new Date();
  while (d.getDay() !== 0) d.setDate(d.getDate() - 1);
  for (let w = 0; w < 6; w++) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    for (const g of settings.grades) {
      const records = {};
      students.filter((s) => s.grade === g).forEach((s, i) => { records[s.regNo] = (i + w) % 5 === 0 ? 'A' : 'P'; });
      await call('saveAttendance', { grade: g, date: iso, records });
    }
    d.setDate(d.getDate() - 7);
  }
  const g1 = settings.grades[0];
  const exam = (await call('saveExam', { exam: { name: 'First term test', grade: g1, year: String(year), term: '1', date: `${year}-04-06`, subjects: settings.subjects, maxMarks: 100 } })).exam;
  for (const [si, sub] of settings.subjects.entries()) {
    await call('saveExamMarks', {
      examId: exam.examId, subject: sub,
      entries: students.filter((s) => s.grade === g1).map((s, i) => ({ regNo: s.regNo, marks: String(55 + ((i * 7 + si * 11) % 45)) }))
    });
  }
  const ev = (await call('saveEvent', { event: { name: 'Vesak Dharma Debate', type: 'Debate', date: `${year}-05-18`, grades: [], maxMarks: '50', description: 'Inter-grade debate' } })).event;
  await call('saveEventMarks', { eventId: ev.eventId, entries: students.slice(18, 24).map((s, i) => ({ regNo: s.regNo, marks: String(45 - i * 3), place: i === 0 ? '1st' : i === 1 ? '2nd' : i === 2 ? '3rd' : '', remarks: '' })) });
  const nextMonth = new Date(year, now.getMonth() + 1, 15);
  await call('saveEvent', { event: { name: 'Poson Meditation Program', type: 'Meditation', date: `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-15`, grades: [], maxMarks: '' } });
  await call('savePrefect', { prefect: { regNo: students[students.length - 1].regNo, role: 'HeadPrefect', startDate: `${year}-01-08` } });
  await call('savePrefect', { prefect: { regNo: students[students.length - 2].regNo, role: 'Prefect', startDate: `${year}-01-08` } });
  await call('savePrefect', { prefect: { regNo: students[students.length - 3].regNo, role: 'Prefect', startDate: `${year - 1}-01-08`, endDate: `${year - 1}-12-20` } });
  return reg;
}
