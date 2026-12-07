import { t, tc } from '../i18n.js';
import { html, icon, $ } from '../ui.js';
import { store } from '../store.js';
import { fmtDate, todayIso, nextWorkingDay, pct, relDay, num } from '../format.js';
import { pctBar } from './common.js';

export async function page({ root }) {
  const d = store.data;
  const s = d.settings;
  const active = d.students.filter((x) => x.status === 'Active');
  const today = todayIso();
  const next = nextWorkingDay(s.workingDays);
  const curPrefects = d.prefects.filter((p) => !p.endDate && d.students.some((x) => x.regNo === p.regNo));
  const upcomingAll = d.events.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const upcoming = upcomingAll.slice(0, 4);
  const recentExams = d.exams.slice().sort((a, b) => (b.date || b.createdAt).localeCompare(a.date || a.createdAt)).slice(0, 4);
  const byGrade = s.grades.map((g) => {
    const n = active.filter((x) => x.grade === g).length;
    const last = d.attendance.lastByGrade[g];
    return { g, n, last, p: last ? pct(last.p, last.a) : null };
  });
  // Overall rate on each grade's last school day.
  let tp = 0, ta = 0, lastDate = '';
  byGrade.forEach((x) => { if (x.last) { tp += x.last.p; ta += x.last.a; if (x.last.date > lastDate) lastDate = x.last.date; } });
  const rate = pct(tp, ta);
  const isWorkingToday = next === today;
  const nextText = next ? (isWorkingToday ? t('dash.todayWorking') : t('dash.nextWorking', { date: fmtDate(next, { weekday: 'long', month: 'long' }) })) : t('dash.noWorkingDays');

  root.innerHTML = String(html`
    <div class="page-head">
      <div class="titles"><h1>${t('nav.dashboard')}</h1>
        <p class="subtitle">${fmtDate(today, { weekday: 'long', month: 'long' })} · ${nextText}</p></div>
      <div class="actions wide">
        <a class="btn outline" href="#/students/new">${icon('plus')}${t('dash.addStudent')}</a>
        <a class="btn primary" href="#/attendance">${icon('checkSquare')}${t('dash.takeAttendance')}</a>
      </div>
    </div>

    <div class="kpis">
      <a class="kpi" href="#/students"><span class="ico">${icon('users')}</span>
        <div class="grow"><div class="lbl">${t('dash.activeStudents')}</div><div class="num">${num(active.length)}</div>
        <div class="meta">${t('dash.gradesN', { n: num(s.grades.length) })}</div></div></a>
      <a class="kpi" href="#/attendance/report"><span class="ico green">${icon('checkSquare')}</span>
        <div class="grow"><div class="lbl">${t('dash.attRate')}</div><div class="num">${rate === null ? '–' : rate + '%'}</div>
        <div class="meta">${lastDate ? relDay(lastDate) : t('dash.noAttendanceYet')}</div></div></a>
      <a class="kpi" href="#/prefects"><span class="ico amber">${icon('award')}</span>
        <div class="grow"><div class="lbl">${t('dash.prefects')}</div><div class="num">${num(curPrefects.length)}</div>
        <div class="meta">${t('nav.prefects')}</div></div></a>
      <a class="kpi" href="#/events"><span class="ico blue">${icon('star')}</span>
        <div class="grow"><div class="lbl">${t('dash.eventsCount')}</div><div class="num">${num(d.events.length)}</div>
        <div class="meta">${t('dash.upcomingN', { n: num(upcomingAll.length) })}</div></div></a>
    </div>

    <div class="dash-grid">
      <div>
        <section class="panel">
          <div class="panel-head"><h2>${t('dash.gradesOverview')}</h2><a href="#/attendance/report">${t('att.reportTitle')}</a></div>
          ${s.grades.length ? html`<div class="table-wrap"><table class="data">
            <thead><tr><th>${t('dash.colGrade')}</th><th class="num">${t('dash.colStudents')}</th><th>${t('dash.colLastDay')}</th><th class="num">${t('dash.colPresent')}</th></tr></thead>
            <tbody>${byGrade.map((x) => html`<tr class="clickable" data-href="#/students?grade=${encodeURIComponent(x.g)}">
              <td><a href="#/students?grade=${encodeURIComponent(x.g)}">${x.g}</a></td>
              <td class="num">${num(x.n)}</td>
              <td class="muted">${x.last ? relDay(x.last.date) : t('dash.noAttendanceYet')}</td>
              <td class="num">${x.p !== null ? html`<div class="pct-cell"><span>${x.p}%</span>${pctBar(x.p)}</div>` : '–'}</td></tr>`)}</tbody>
          </table></div>` : ''}
        </section>

        ${recentExams.length ? html`<section class="panel">
          <div class="panel-head"><h2>${t('dash.recentExams')}</h2><a href="#/exams">${t('common.viewAll')}</a></div>
          <div class="list">${recentExams.map((e) => html`
            <a class="list-item" href="#/exams/${encodeURIComponent(e.examId)}"><span class="row-ico">${icon('book')}</span>
              <div class="main"><div class="title">${e.name}</div><div class="sub">${e.grade} · ${e.year}${e.term ? ' · ' + t('exams.termN', { n: e.term }) : ''}</div></div>${icon('chevron', 'chev')}</a>`)}</div>
        </section>` : ''}
      </div>

      <div>
        <section class="panel">
          <div class="panel-head"><h2>${t('dash.quickActions')}</h2></div>
          <div class="panel-body"><div class="quick">
            <a class="primary" href="#/attendance"><span class="qi">${icon('checkSquare')}</span><span>${t('dash.takeAttendance')}</span></a>
            <a href="#/students/new"><span class="qi">${icon('plus')}</span><span>${t('dash.addStudent')}</span></a>
            <a href="#/exams"><span class="qi">${icon('book')}</span><span>${t('dash.enterMarks')}</span></a>
            <a href="#/students/import"><span class="qi">${icon('upload')}</span><span>${t('import.title')}</span></a>
            <a href="#/events"><span class="qi">${icon('star')}</span><span>${t('dash.events')}</span></a>
            <a href="#/attendance/report" data-attdl><span class="qi">${icon('download')}</span><span>${t('att.downloadTitle')}</span></a>
          </div></div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${t('dash.upcomingEvents')}</h2><a href="#/events">${t('common.viewAll')}</a></div>
          ${upcoming.length ? html`<div class="list">${upcoming.map((e) => html`
            <a class="list-item" href="#/events/${encodeURIComponent(e.eventId)}">
              <span class="date-tile"><b>${Number(e.date.slice(8))}</b><span>${fmtDate(e.date, { year: undefined, day: undefined, month: 'short' })}</span></span>
              <div class="main"><div class="title">${e.name}</div><div class="sub">${tc('etype', e.type)} · ${fmtDate(e.date, { weekday: 'short' })}</div></div>${icon('chevron', 'chev')}</a>`)}</div>`
            : html`<div class="panel-body muted small">${t('dash.noUpcoming')}</div>`}
        </section>
      </div>
    </div>
  `);

  root.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => {
    if (!e.target.closest('a')) location.hash = tr.dataset.href;
  }));
  $('[data-attdl]', root).addEventListener('click', async (e) => {
    e.preventDefault();
    (await import('./attendance.js')).downloadDialog('', '');
  });
}
