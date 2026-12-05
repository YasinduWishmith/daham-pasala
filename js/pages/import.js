// Bulk student import: download an Excel template, fill it in, upload it, check the preview, import.
import { t, tc, terr, allTranslations } from '../i18n.js';
import { html, raw, icon, toast, withBusy, downloadBlob, setDirty, $ } from '../ui.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { num } from '../format.js';
import { loadXlsx } from '../xlsx.js';
import { handleError, REL } from './common.js';

const MAX_ROWS = 1000;
const TEMPLATE_ROWS = 1000;

// Template columns, in order. `label` is the i18n key used for the header.
const COLS = [
  { key: 'regNo', label: 'students.regNo', req: true, width: 16 },
  { key: 'fullName', label: 'students.fullName', req: true, width: 32 },
  { key: 'nameWithInitials', label: 'students.nameWithInitials', width: 22 },
  { key: 'gender', label: 'students.gender', req: true, width: 10 },
  { key: 'birthday', label: 'students.birthday', req: true, width: 14 },
  { key: 'grade', label: 'common.grade', req: true, width: 12 },
  { key: 'telephone', label: 'students.telephone', width: 14 },
  { key: 'address', label: 'students.address', width: 30 },
  { key: 'guardianName', label: 'students.guardianName', req: true, width: 28 },
  { key: 'guardianRelationship', label: 'students.relationship', req: true, width: 16 },
  { key: 'guardianPhone', label: 'students.guardianPhone', req: true, width: 14 },
  { key: 'admissionDate', label: 'students.admissionDate', width: 14 },
  { key: 'notes', label: 'students.notes', width: 30 }
];
const CSV_KEYS = { regNo: 'csv.RegNo', fullName: 'csv.FullName', nameWithInitials: 'csv.NameWithInitials', gender: 'csv.Gender',
  birthday: 'csv.Birthday', grade: 'csv.Grade', telephone: 'csv.Telephone', address: 'csv.Address', guardianName: 'csv.GuardianName',
  guardianRelationship: 'csv.GuardianRelationship', guardianPhone: 'csv.GuardianPhone', admissionDate: 'csv.AdmissionDate' };

const colIndex = (k) => { const i = COLS.findIndex((c) => c.key === k); return i < 0 ? 99 : i; };
const fieldLabel = (k) => t((COLS.find((c) => c.key === k) || { label: 'students.' + k }).label);
const norm = (s) => String(s ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
// Headings are compared without spaces or punctuation, so "Reg. No", "reg no" and "RegNo" all match.
const normH = (s) => norm(s).replace(/[\s./\-_()'’:]/g, '').normalize('NFC');

/* ------------------------------------------------------------------ */
/* Template                                                            */
/* ------------------------------------------------------------------ */

async function downloadTemplate() {
  const X = await loadXlsx();
  const grades = store.settings.grades;

  // Students sheet: one header row, then empty text-formatted cells so phone numbers keep their leading 0.
  const ws = {};
  COLS.forEach((c, ci) => {
    ws[X.utils.encode_cell({ r: 0, c: ci })] = { t: 's', v: t(c.label) + (c.req ? ' *' : '') };
    for (let r = 1; r <= TEMPLATE_ROWS; r++) ws[X.utils.encode_cell({ r, c: ci })] = { t: 's', v: '', z: '@' };
  });
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: TEMPLATE_ROWS, c: COLS.length - 1 } });
  ws['!cols'] = COLS.map((c) => ({ wch: c.width }));

  // Instructions sheet.
  const yes = t('import.tplRequired');
  const rows = [
    [t('import.tplTitle', { school: store.data.school.name })],
    [t('import.tplIntro', { max: MAX_ROWS })],
    [],
    [t('import.tplColumn'), yes, t('import.tplWhat')],
    ...COLS.map((c) => [t(c.label), c.req ? '✓' : '', t('import.help.' + c.key)]),
    [],
    [t('import.tplAllowed')],
    [t('common.grade'), '', grades.join(', ')],
    [t('students.gender'), '', [t('gender.M'), t('gender.F')].join(', ')],
    [t('students.relationship'), '', REL.map((r) => tc('rel', r)).join(', ')],
    [],
    [t('import.tplExample')],
    COLS.map((c) => t(c.label)),
    [
      'DS/2025/001', 'Nimal Perera', 'N. Perera', t('gender.M'), '2015-03-21', grades[0] || '', '0771234567',
      'Colombo', 'Sunil Perera', tc('rel', 'Father'), '0712345678', '2025-01-05', ''
    ]
  ];
  const wi = X.utils.aoa_to_sheet(rows);
  wi['!cols'] = [{ wch: 26 }, { wch: 10 }, { wch: 70 }];

  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, t('import.sheetStudents').slice(0, 31));
  X.utils.book_append_sheet(wb, wi, t('import.sheetHelp').slice(0, 31));
  const out = X.write(wb, { type: 'array', bookType: 'xlsx' });
  downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), t('import.fileName') + '.xlsx');
}

/* ------------------------------------------------------------------ */
/* Reading an uploaded file                                            */
/* ------------------------------------------------------------------ */

function headerMap() {
  const m = new Map();
  COLS.forEach((c) => {
    [c.key, ...allTranslations(c.label), ...(CSV_KEYS[c.key] ? allTranslations(CSV_KEYS[c.key]) : [])]
      .forEach((h) => m.set(normH(h), c.key));
  });
  return m;
}

function valueMap(prefix, codes, extra = {}) {
  const m = new Map();
  codes.forEach((code) => {
    m.set(norm(code), code);
    allTranslations(prefix + '.' + code).forEach((v) => m.set(norm(v), code));
  });
  Object.entries(extra).forEach(([k, v]) => m.set(norm(k), v));
  return m;
}

const pad = (n) => String(n).padStart(2, '0');

function toDate(X, v) {
  if (v === '' || v === null || v === undefined) return '';
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number') {
    const d = X.SSF.parse_date_code(v);
    return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : String(v);
  }
  const s = String(v).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s); // day first, as used in Sri Lanka
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return s;
}

function toGrade(v, grades) {
  const s = norm(v);
  if (!s) return '';
  const exact = grades.find((g) => norm(g) === s);
  if (exact) return exact;
  // "5" or "grade 05" -> the only grade whose number is 5
  const n = (s.match(/\d+/) || [])[0];
  if (n) {
    const hits = grades.filter((g) => ((norm(g).match(/\d+/) || [])[0] || '') !== '' && Number(norm(g).match(/\d+/)[0]) === Number(n));
    if (hits.length === 1) return hits[0];
  }
  return String(v).trim();
}

/** Returns {rows:[{row, student, errors}], missing:[field]} or throws an AppError-like {code}. */
async function readFile(file) {
  const X = await loadXlsx();
  let wb;
  try {
    wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  } catch (e) {
    throw { code: 'FILE_READ' };
  }
  const hmap = headerMap();
  const genders = valueMap('gender', ['M', 'F'], { male: 'M', female: 'F', boy: 'M', girl: 'F' });
  const rels = valueMap('rel', REL);
  const grades = store.settings.grades;

  // Find the first sheet with a recognisable header row (within its first 10 rows).
  let sheetRows = null; let headerIdx = -1; let cols = null;
  for (const name of wb.SheetNames) {
    const aoa = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true });
    for (let i = 0; i < Math.min(10, aoa.length); i++) {
      const used = new Set();
      const c = aoa[i].map((h) => {
        const k = hmap.get(normH(h)) || null;
        if (!k || used.has(k)) return null; // a repeated heading: keep the first column
        used.add(k);
        return k;
      });
      if (c.filter(Boolean).length >= 3) { sheetRows = aoa; headerIdx = i; cols = c; break; }
    }
    if (sheetRows) break;
  }
  if (!sheetRows) throw { code: 'NO_HEADER' };

  const present = new Set(cols.filter(Boolean));
  const missing = COLS.filter((c) => c.req && !present.has(c.key)).map((c) => c.key);
  const existing = new Set(store.data.students.map((s) => s.regNo.toUpperCase()));
  const seen = new Map();
  const out = [];

  for (let i = headerIdx + 1; i < sheetRows.length; i++) {
    const line = sheetRows[i];
    if (!line.some((v) => String(v ?? '').trim() !== '')) continue;
    const rawObj = {};
    cols.forEach((k, ci) => {
      if (!k) return;
      let v = line[ci];
      if (k === 'birthday' || k === 'admissionDate') v = toDate(X, v);
      else if (k === 'gender') v = genders.get(norm(v)) || String(v ?? '').trim();
      else if (k === 'guardianRelationship') v = rels.get(norm(v)) || String(v ?? '').trim();
      else if (k === 'grade') v = toGrade(v, grades);
      else if (typeof v === 'number' && (k === 'telephone' || k === 'guardianPhone')) v = String(v).padStart(10, '0');
      rawObj[k] = String(v ?? '').trim();
    });
    const s = window.cleanStudent_(rawObj);
    s.status = 'Active';
    const errors = window.validateStudent_(s, store.settings);
    if (!errors.regNo) {
      if (existing.has(s.regNo)) errors.regNo = 'REGNO_EXISTS';
      else if (seen.has(s.regNo)) errors.regNo = 'REGNO_DUPLICATE_FILE';
    }
    const row = i + 1; // spreadsheet row number as the user sees it
    if (s.regNo && !seen.has(s.regNo)) seen.set(s.regNo, row);
    out.push({ row, student: s, errors });
  }
  if (!out.length) throw { code: 'FILE_EMPTY' };
  return { rows: out, missing };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export async function page({ root, setTitle, showBack }) {
  setTitle(t('import.title'));
  showBack('/students');
  let result = null;
  let fileName = '';

  root.innerHTML = String(html`
    <div class="page-head"><h1>${t('import.title')}</h1></div>
    <p class="muted mb">${t('import.intro')}</p>
    <ol class="steps">
      <li class="card step"><span class="step-n">1</span><div class="grow">
        <h2>${t('import.step1')}</h2><p class="muted">${t('import.step1Text')}</p>
        <button class="btn outline" type="button" data-template>${icon('download')}${t('import.downloadTemplate')}</button></div></li>
      <li class="card step"><span class="step-n">2</span><div class="grow">
        <h2>${t('import.step2')}</h2>
        <ul class="tips"><li>${t('import.tip1')}</li><li>${t('import.tip2')}</li><li>${t('import.tip3')}</li><li>${t('import.tip4', { max: MAX_ROWS })}</li></ul></div></li>
      <li class="card step"><span class="step-n">3</span><div class="grow">
        <h2>${t('import.step3')}</h2><p class="muted">${t('import.step3Text')}</p>
        <label class="btn primary file-btn">${icon('upload')}<span>${t('import.chooseFile')}</span>
          <input type="file" data-file accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"></label>
        <p class="hint" data-fname></p></div></li>
    </ol>
    <div data-preview aria-live="polite"></div>
  `);

  const preview = $('[data-preview]', root);

  $('[data-template]', root).addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    try { await downloadTemplate(); } catch (err) { toast(terr('LOAD_LIB'), 'error'); }
  }));

  const fileInput = $('[data-file]', root);
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    fileName = file.name;
    $('[data-fname]', root).textContent = fileName;
    preview.innerHTML = String(html`<div class="loader"><div class="spinner"></div><div>${t('import.reading')}</div></div>`);
    try {
      result = await readFile(file);
      draw();
    } catch (err) {
      result = null;
      setDirty(false);
      const code = err && err.code ? err.code : (err && /xlsx load/.test(err.message) ? 'LOAD_LIB' : 'FILE_READ');
      if (!(err && err.code)) console.error(err);
      preview.innerHTML = String(html`<div class="alert danger" role="alert">${icon('alert')}<div>${terr(code)}</div></div>`);
    }
  });

  function draw() {
    const bad = result.rows.filter((r) => Object.keys(r.errors).length);
    const good = result.rows.filter((r) => !Object.keys(r.errors).length);
    const tooMany = good.length > MAX_ROWS;
    setDirty(good.length > 0);
    const shownBad = bad.slice(0, 100);
    preview.classList.toggle('has-sticky', good.length > 0);
    preview.innerHTML = String(html`
      <h2 class="section-title">${t('import.previewTitle')}</h2>
      <div class="att-summary">
        <div class="n"><b>${num(result.rows.length)}</b>${t('import.rowsFound')}</div>
        <div class="p"><b>${num(good.length)}</b>${t('import.rowsReady')}</div>
        <div class="${bad.length ? 'a' : 'n'}"><b>${num(bad.length)}</b>${t('import.rowsErrors')}</div>
      </div>
      ${result.missing.length ? html`<div class="alert warn">${icon('alert')}<div>${t('import.missingCols', { cols: result.missing.map(fieldLabel).join(', ') })}</div></div>` : ''}
      ${tooMany ? html`<div class="alert danger">${icon('alert')}<div>${terr('TOO_MANY_ROWS')}</div></div>` : ''}
      ${bad.length ? html`
        <div class="alert ${good.length ? 'warn' : 'danger'}">${icon('alert')}<div>${good.length ? t('import.someErrors', { n: bad.length }) : t('import.allErrors')}</div></div>
        <div class="list mb import-errors">${shownBad.map((r) => html`
          <div class="list-item"><div class="main">
            <div class="title">${t('import.rowN', { n: r.row })}${r.student.fullName || r.student.regNo ? html` · ${r.student.fullName || ''} ${r.student.regNo ? html`<span class="muted">(${r.student.regNo})</span>` : ''}` : ''}</div>
            <ul class="err-list">${Object.entries(r.errors).sort((a, b) => colIndex(a[0]) - colIndex(b[0])).map(([k, code]) => html`<li><b>${fieldLabel(k)}:</b> ${terr(code)}</li>`)}</ul>
          </div></div>`)}
          ${bad.length > shownBad.length ? html`<div class="list-item muted">${t('import.moreErrors', { n: bad.length - shownBad.length })}</div>` : ''}
        </div>` : ''}
      ${good.length ? html`
        <details class="card mb" ${bad.length ? '' : raw('open')}>
          <summary><b>${t('import.readyList', { n: num(good.length) })}</b></summary>
          <div class="list import-ready">${good.slice(0, 200).map((r) => html`
            <div class="list-item"><div class="main"><div class="title">${r.student.fullName}</div>
              <div class="sub">${r.student.regNo} · ${r.student.grade} · ${tc('gender', r.student.gender)} · ${r.student.birthday}</div></div></div>`)}
            ${good.length > 200 ? html`<div class="list-item muted">${t('import.moreRows', { n: good.length - 200 })}</div>` : ''}
          </div>
        </details>
        <div class="sticky-actions">
          <button class="btn outline" type="button" data-cancel>${t('common.cancel')}</button>
          <button class="btn primary grow" type="button" data-import ${tooMany ? raw('disabled') : ''}>${icon('upload')}${t('import.importN', { n: num(good.length) })}</button>
        </div>` : ''}
    `);
    const cancel = $('[data-cancel]', preview);
    if (cancel) cancel.addEventListener('click', () => { result = null; setDirty(false); preview.innerHTML = ''; preview.classList.remove('has-sticky'); $('[data-fname]', root).textContent = ''; });
    const btn = $('[data-import]', preview);
    if (btn) btn.addEventListener('click', () => withBusy(btn, () => doImport(good)));
    preview.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  async function doImport(good) {
    try {
      const res = await api('importStudents', { students: good.map((r) => ({ ...r.student, row: r.row })) });
      res.students.forEach((s) => store.upsert('students', 'regNo', s));
      setDirty(false);
      store.refresh(500);
      toast(t('import.done', { n: num(res.added) }), 'success');
      go('/students?sort=recent');
    } catch (err) {
      if (err && err.code === 'VALIDATION' && err.fields) {
        // Server errors are keyed "row.field"; put them back on the rows and show the preview again.
        let mapped = 0;
        Object.entries(err.fields).forEach(([k, code]) => {
          const m = /^(\d+)\.(\w+)$/.exec(k);
          const r = m && result.rows.find((x) => x.row === Number(m[1]));
          if (r) { r.errors[m[2]] = code; mapped++; }
        });
        if (mapped) { draw(); toast(t('import.serverErrors'), 'error'); return; }
      }
      handleError(err);
    }
  }
}
