// Bloom — the screens and what happens when you tap things.
import { cloudAvailable, inviteOnly, getMode, setMode, makeStore, newId } from './store.js';
import { analyse, dayStatus, symptomStats, phaseOf, addDays, diffDays, todayStr, BLEED } from './cycle.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d, o = { day: 'numeric', month: 'short' }) =>
  d ? new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', ...o }) : '';
const fmtLong = (d) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const num = (v) => (v === '' || v == null || isNaN(+v) ? null : +v);
const plural = (n, w) => `${n} ${w}${Math.abs(n) === 1 ? '' : 's'}`;

const CATEGORIES = ['Body', 'Skin & hair', 'Mood', 'Appetite & digestion', 'Other'];
const FLOWS = [['none', 'None'], ['spotting', 'Spotting'], ['light', 'Light'], ['medium', 'Medium'], ['heavy', 'Heavy']];
const MOODS = [['😞', 'Awful'], ['🙁', 'Low'], ['😐', 'Okay'], ['🙂', 'Good'], ['😄', 'Great']];
const ENERGY = [['🪫', 'Drained'], ['😴', 'Tired'], ['😐', 'Okay'], ['🙂', 'Good'], ['⚡', 'Lots']];
const SEV = ['', 'mild', 'moderate', 'severe'];
const KINDS = { appointment: 'Appointment', lab: 'Lab result', scan: 'Scan', note: 'Note' };

let store;
const S = {
  me: null, owner: null, tab: 'today', date: todayStr(), month: todayStr().slice(0, 7),
  profile: { settings: {} }, symptoms: [], logs: [], meds: [], records: [], shares: [], shared: [],
  draft: null, dirty: false,
};
const readOnly = () => S.me && S.owner !== S.me.id;
const settings = () => S.profile.settings || {};
const logsByDate = () => Object.fromEntries(S.logs.map((l) => [l.log_date, l]));

// ------------------------------------------------------------------ boot
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // Arriving from an email link (invite, confirm, password reset) means "use an account".
  if (cloudAvailable && /access_token|type=(invite|recovery|signup)/.test(location.hash)) setMode('cloud');
  const mode = getMode();
  if (!mode) return renderWelcome();
  store = makeStore(mode);
  try {
    S.me = await store.init();
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><h2>Couldn't connect</h2><p class="muted">${esc(e.message)}</p>
      <button class="btn" data-act="reload">Try again</button></div>`;
    return;
  }
  if (!S.me) return renderAuth();
  if (store.needsPassword) return renderSetPassword();
  S.owner = S.me.id;
  await loadAll();
}

async function loadAll() {
  const o = S.owner;
  [S.profile, S.symptoms, S.logs, S.meds, S.records] = await Promise.all([
    store.getProfile(o), store.listSymptoms(o), store.getLogs(o), store.listMeds(o), store.listRecords(o),
  ]);
  S.profile.settings ||= {};
  if (!readOnly()) [S.shares, S.shared] = await Promise.all([store.listShares(), store.sharedWithMe()]);
  setDraft(S.date);
  $('#tabs').hidden = false;
  render();
}

function setDraft(date) {
  S.date = date;
  const l = logsByDate()[date];
  S.draft = l ? structuredClone(l) : { log_date: date, flow: null, symptoms: {}, mood: null, energy: null,
    sleep_hours: null, weight_kg: null, exercise_min: null, meds_taken: [], notes: '' };
  S.draft.symptoms ||= {}; S.draft.meds_taken ||= [];
  S.dirty = false;
}

// --------------------------------------------------------------- render
function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
  const views = { today: viewToday, calendar: viewCalendar, insights: viewInsights, health: viewHealth, settings: viewSettings };
  $('#view').innerHTML = views[S.tab]();
  renderViewing();
}

function renderViewing() {
  if (!S.shared.length && !readOnly()) return ($('#viewing').innerHTML = '');
  const opts = [`<option value="${S.me.id}">My tracker</option>`,
    ...S.shared.map((p) => `<option value="${p.id}" ${p.id === S.owner ? 'selected' : ''}>${esc(p.name)} (view only)</option>`)];
  $('#viewing').innerHTML = `<select data-change="viewing" aria-label="Whose tracker">${opts.join('')}</select>`;
}

// ---------------------------------------------------------------- Today
function heroCard(a) {
  const name = S.profile.display_name;
  if (!a.lastStart) {
    return `<div class="card hero"><div class="sub">${name ? `Hi ${esc(name)} 🌸` : 'Welcome 🌸'}</div>
      <div class="big" style="font-size:26px;margin-top:6px">Log your last period to start</div>
      <div class="tiny">Pick the first day below and set the flow — predictions appear after that.</div></div>`;
  }
  let big, sub;
  if (a.inPeriod) {
    big = `Period day ${a.cycleDay}`; sub = `Typical period: ${plural(a.typicalPeriod, 'day')}`;
  } else if (a.late > 0) {
    big = `Day ${a.cycleDay}`; sub = `Period is ${plural(a.late, 'day')} later than your typical ${a.typical}-day cycle`;
  } else {
    big = `Day ${a.cycleDay}`;
    sub = a.daysUntil === 0 ? 'Period may start today' : `Period expected in ~${plural(a.daysUntil, 'day')} · ${fmt(a.nextStart)}`;
  }
  const basis = a.basedOn ? `Based on ${plural(a.basedOn, 'cycle')} · usual range ±${a.spread} days`
    : `Using a ${a.typical}-day default until 2 periods are logged`;
  const fert = settings().showFertile && a.fertile && !a.inPeriod
    ? `<div class="tiny">Estimated fertile window: ${fmt(a.fertile.start)} – ${fmt(a.fertile.end)} (less reliable with PCOD)</div>` : '';
  return `<div class="card hero"><div class="big">${big}</div><div class="sub">${sub}</div><div class="tiny">${basis}</div>${fert}</div>`;
}

function viewToday() {
  const a = analyse(S.logs, settings());
  const d = S.draft, t = todayStr(), ro = readOnly();
  const flags = a.flags.length
    ? `<div class="card"><div class="row spread"><h2 style="margin:0">Worth noting</h2>
       <button class="btn ghost sm" data-tab="insights">See insights</button></div>
       ${a.flags.slice(0, 2).map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('')}</div>` : '';
  const quick = !ro && !a.inPeriod && S.date === t && !BLEED.has(d.flow)
    ? `<button class="btn primary block" data-act="quick-period">🩸 My period started today</button>` : '';

  const byCat = {};
  S.symptoms.filter((s) => s.active).forEach((s) => (byCat[s.category] ||= []).push(s));
  const symHtml = Object.entries(byCat).map(([cat, list]) => `<h3>${esc(cat)}</h3><div class="chips">${list.map((s) => {
    const v = d.symptoms[s.id] || 0;
    return `<button class="chip ${v ? 'sev' + v : ''}" data-act="sym" data-id="${s.id}" aria-label="${esc(s.name)} ${SEV[v]}">
      ${esc(s.name)}${v ? ` <span class="dots">${'●'.repeat(v)}</span>` : ''}</button>`;
  }).join('')}</div>`).join('');

  const scale = (key, items) => `<div class="scale">${items.map(([e, l], i) =>
    `<button class="chip ${d[key] === i + 1 ? 'on' : ''}" data-act="scale" data-k="${key}" data-v="${i + 1}">${e}<small>${l}</small></button>`).join('')}</div>`;
  const activeMeds = S.meds.filter((m) => m.active);

  return `${heroCard(a)}${quick}${flags}
  <div class="card">
    <div class="datebar">
      <button class="iconbtn" data-act="date" data-n="-1" aria-label="Previous day">‹</button>
      <div class="label">${S.date === t ? 'Today' : fmtLong(S.date)}${S.date === t ? `<div class="small muted">${fmtLong(t)}</div>` : `<div><button class="btn ghost sm" data-act="date-today">Back to today</button></div>`}</div>
      <button class="iconbtn" data-act="date" data-n="1" ${S.date >= t ? 'disabled' : ''} aria-label="Next day">›</button>
    </div>
    <fieldset ${ro ? 'disabled' : ''}>
    <h3>Flow</h3>
    <div class="chips">${FLOWS.map(([v, l]) => `<button class="chip ${d.flow === v ? 'on' : ''}" data-act="flow" data-v="${v}">${l}</button>`).join('')}</div>
    <p class="small muted" style="margin:10px 0 0">Symptoms: tap once for mild, twice for moderate, three times for severe, four to clear.</p>
    ${symHtml || '<p class="muted small">No symptoms in your list — add some in Settings.</p>'}
    <h3>Mood</h3>${scale('mood', MOODS)}
    <h3>Energy</h3>${scale('energy', ENERGY)}
    <h3>Lifestyle</h3>
    <div class="grid3">
      <label class="field">Sleep (hrs)<input type="number" inputmode="decimal" step="0.5" min="0" max="24" data-field="sleep_hours" value="${d.sleep_hours ?? ''}"></label>
      <label class="field">Weight (kg)<input type="number" inputmode="decimal" step="0.1" min="0" data-field="weight_kg" value="${d.weight_kg ?? ''}"></label>
      <label class="field">Exercise (min)<input type="number" inputmode="numeric" min="0" data-field="exercise_min" value="${d.exercise_min ?? ''}"></label>
    </div>
    ${activeMeds.length ? `<h3>Medicines taken</h3><div class="chips">${activeMeds.map((m) =>
      `<button class="chip ${d.meds_taken.includes(m.id) ? 'on' : ''}" data-act="med" data-id="${m.id}">${d.meds_taken.includes(m.id) ? '✓ ' : ''}${esc(m.name)}</button>`).join('')}</div>` : ''}
    <label class="field">Notes<textarea data-field="notes" placeholder="Diet, cravings, how you felt, anything else…">${esc(d.notes)}</textarea></label>
    </fieldset>
    ${ro ? '' : `<button class="btn primary block" data-act="save-log">Save ${S.date === t ? "today's" : 'this day\'s'} log</button>
      ${logsByDate()[S.date] ? `<button class="btn ghost block" data-act="clear-log">Clear this day</button>` : ''}`}
  </div>`;
}

// ------------------------------------------------------------- Calendar
function viewCalendar() {
  const a = analyse(S.logs, settings());
  const lb = logsByDate(), t = todayStr();
  const [y, m] = S.month.split('-').map(Number);
  const first = `${S.month}-01`;
  const startOffset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<div class="dow">${x}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = addDays(first, i - startOffset);
    if (i >= 35 && d.slice(0, 7) !== S.month) break;
    const cls = [dayStatus(d, a, lb, settings().showFertile), d.slice(0, 7) !== S.month ? 'out' : '',
      d === t ? 'today' : '', d === S.date ? 'sel' : '', lb[d] ? 'logged' : ''].join(' ');
    cells += `<button class="${cls}" data-act="cal-day" data-d="${d}" ${d > t ? 'disabled' : ''}>${+d.slice(8)}</button>`;
  }
  const hist = [...a.periods].reverse().slice(0, 12).map((p) => {
    const next = a.periods[a.periods.indexOf(p) + 1];
    return `<tr><td>${fmt(p.start, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${plural(p.length, 'day')}</td>
      <td>${next ? plural(diffDays(p.start, next.start), 'day') : '<span class="muted">current</span>'}</td></tr>`;
  }).join('');
  return `<div class="card">
    <div class="datebar">
      <button class="iconbtn" data-act="month" data-n="-1" aria-label="Previous month">‹</button>
      <div class="label">${fmt(first, { month: 'long', year: 'numeric' })}</div>
      <button class="iconbtn" data-act="month" data-n="1" aria-label="Next month">›</button>
    </div>
    <div class="cal" style="margin-top:10px">${cells}</div>
    <div class="legend"><span><i style="background:var(--rose)"></i>Period</span><span><i style="background:var(--spot)"></i>Spotting</span>
      <span><i style="border:2px dashed var(--pred)"></i>Predicted</span>
      ${settings().showFertile ? '<span><i style="background:var(--fert)"></i>Est. fertile</span>' : ''}
      <span><i style="background:var(--muted);width:6px;height:6px"></i>Logged</span></div>
    <p class="small muted">Tap a day to view or edit its log.</p>
  </div>
  <div class="card"><h2>Period history</h2>
    ${hist ? `<table class="t"><tr><th>Started</th><th>Lasted</th><th>Cycle length</th></tr>${hist}</table>` : '<p class="muted">No periods logged yet.</p>'}
  </div>`;
}

// ------------------------------------------------------------- Insights
function cycleChart(cycles) {
  const cs = cycles.slice(-12);
  if (!cs.length) return '<p class="muted small">Needs at least 2 logged periods.</p>';
  const W = 320, H = 150, pad = 18, max = Math.max(45, ...cs.map((c) => c.length + 5));
  const bw = (W - pad) / cs.length;
  const y = (v) => H - 18 - (v / max) * (H - 36);
  const ref = (v, l) => `<line x1="${pad}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-dasharray="3 3" opacity=".3"/>
    <text x="0" y="${y(v) + 3}">${l}</text>`;
  const bars = cs.map((c, i) => {
    const x = pad + i * bw + bw * 0.18, w = bw * 0.64, h = H - 18 - y(c.length);
    const odd = c.length > 35 || c.length < 21;
    return `<rect x="${x}" y="${y(c.length)}" width="${w}" height="${h}" rx="3" fill="${odd ? 'var(--warn)' : 'var(--rose)'}"/>
      <text x="${x + w / 2}" y="${y(c.length) - 3}" text-anchor="middle">${c.length}</text>
      <text x="${x + w / 2}" y="${H - 4}" text-anchor="middle">${fmt(c.start, { month: 'short' })}</text>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cycle lengths">${ref(21, 21)}${ref(35, 35)}${bars}</svg>
    <p class="small muted">Dashed lines mark 21 and 35 days, the usual range. Orange bars fall outside it.</p>`;
}

function lineChart(points, unit) {
  if (points.length < 2) return '<p class="muted small">Log weight on at least 2 days to see a trend.</p>';
  const W = 320, H = 110, vals = points.map((p) => p.v);
  const lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1;
  const t0 = points[0].d, span = Math.max(1, diffDays(t0, points[points.length - 1].d));
  const xy = points.map((p) => `${8 + (diffDays(t0, p.d) / span) * (W - 16)},${8 + (1 - (p.v - lo) / (hi - lo)) * (H - 28)}`);
  const ch = vals[vals.length - 1] - vals[0];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Weight trend">
    <polyline points="${xy.join(' ')}" fill="none" stroke="var(--rose)" stroke-width="2.2" stroke-linejoin="round"/>
    <text x="8" y="${H - 4}">${fmt(t0)}</text><text x="${W - 8}" y="${H - 4}" text-anchor="end">${fmt(points[points.length - 1].d)}</text></svg>
    <p class="small muted">Latest ${vals[vals.length - 1].toFixed(1)} ${unit} · ${ch > 0 ? '+' : ''}${ch.toFixed(1)} ${unit} since ${fmt(t0)}</p>`;
}

function viewInsights() {
  const a = analyse(S.logs, settings());
  const st = symptomStats(S.logs, a.periods);
  const symName = Object.fromEntries(S.symptoms.map((s) => [s.id, s.name]));
  const top = Object.entries(st.counts).filter(([id]) => symName[id]).sort((x, y) => y[1].days - x[1].days).slice(0, 10);
  const symHtml = top.length ? top.map(([id, c]) => {
    const pct = Math.round((c.days / st.totalDays) * 100);
    const rate = (ph) => (st.phaseTotals[ph] ? c[ph] / st.phaseTotals[ph] : 0);
    let hint = '';
    if (c.days >= 3) {
      if (rate('pre') > 1.5 * rate('other') && rate('pre') >= rate('period')) hint = 'more common in the week before a period';
      else if (rate('period') > 1.5 * rate('other')) hint = 'more common during periods';
    }
    return `<div class="symrow"><div class="row spread"><span>${esc(symName[id])}</span>
      <span class="small muted">${plural(c.days, 'day')} · avg ${SEV[Math.round(c.sevSum / c.days)]}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>${hint ? `<div class="small muted">${hint}</div>` : ''}</div>`;
  }).join('') : '<p class="muted small">Log symptoms for a few days to see patterns.</p>';

  const avgBy = (k) => {
    const out = {};
    for (const ph of ['period', 'pre', 'other']) {
      const v = S.logs.filter((l) => l[k] != null && phaseOf(l.log_date, a.periods) === ph).map((l) => +l[k]);
      out[ph] = v.length ? (v.reduce((x, y) => x + y, 0) / v.length).toFixed(1) : '–';
    }
    return out;
  };
  const mood = avgBy('mood'), energy = avgBy('energy'), sleep = avgBy('sleep_hours');
  const weights = S.logs.filter((l) => l.weight_kg != null).map((l) => ({ d: l.log_date, v: Math.round(l.weight_kg * 10) / 10 }));

  return `<div class="card"><h2>Your cycle</h2><div class="stats">
      <div class="stat"><b>${a.basedOn ? a.typical + 'd' : '–'}</b><span>Typical cycle (median of last ${a.basedOn || 0})</span></div>
      <div class="stat"><b>${a.basedOn ? `${a.shortest}–${a.longest}` : '–'}</b><span>Shortest–longest (days)</span></div>
      <div class="stat"><b>${a.periods.length ? a.typicalPeriod + 'd' : '–'}</b><span>Typical period length</span></div>
      <div class="stat"><b>${a.periods.length}</b><span>Periods logged</span></div></div>
      <h3>Cycle lengths</h3>${cycleChart(a.cycles)}</div>
    <div class="card"><h2>Worth noting</h2>
      ${a.flags.length ? a.flags.map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('') : '<p class="muted">Nothing unusual in the logged cycles.</p>'}
      <p class="small muted">These are patterns in the data to discuss with a doctor, not a diagnosis.</p></div>
    <div class="card"><h2>Symptoms</h2><p class="small muted">Share of the ${plural(st.totalDays, 'logged day')} each symptom appeared on.</p>${symHtml}</div>
    <div class="card"><h2>Mood, energy and sleep</h2>
      <table class="t"><tr><th></th><th>During period</th><th>Week before</th><th>Other days</th></tr>
      <tr><td>Mood (1–5)</td><td>${mood.period}</td><td>${mood.pre}</td><td>${mood.other}</td></tr>
      <tr><td>Energy (1–5)</td><td>${energy.period}</td><td>${energy.pre}</td><td>${energy.other}</td></tr>
      <tr><td>Sleep (hrs)</td><td>${sleep.period}</td><td>${sleep.pre}</td><td>${sleep.other}</td></tr></table></div>
    <div class="card"><h2>Weight</h2>${lineChart(weights.slice(-120), 'kg')}</div>`;
}

// --------------------------------------------------------------- Health
function viewHealth() {
  const ro = readOnly();
  const meds = S.meds.length ? S.meds.map((m) => `<div class="item"><div><div class="t1">${esc(m.name)} ${m.active ? '' : '<span class="pill">stopped</span>'}</div>
      <div class="t2">${esc([m.dose, m.schedule].filter(Boolean).join(' · '))}${m.started_on ? ` · since ${fmt(m.started_on, { month: 'short', year: 'numeric' })}` : ''}</div></div>
      ${ro ? '' : `<button class="btn sm" data-act="med-edit" data-id="${m.id}">Edit</button>`}</div>`).join('')
    : '<p class="muted small">Add medicines or supplements, e.g. metformin, inositol, vitamin D, birth-control pills.</p>';
  const recs = S.records.length ? S.records.map((r) => `<div class="item"><div><div class="t1">${esc(r.title)} <span class="pill">${KINDS[r.kind]}</span></div>
      <div class="t2">${fmt(r.record_date, { day: 'numeric', month: 'short', year: 'numeric' })}${r.details ? ' · ' + esc(r.details.slice(0, 80)) : ''}</div></div>
      ${ro ? '' : `<button class="btn sm" data-act="rec-edit" data-id="${r.id}">Edit</button>`}</div>`).join('')
    : '<p class="muted small">Keep doctor visits, blood tests (e.g. hormones, sugar, thyroid) and ultrasound results here.</p>';
  return `<div class="card"><button class="btn primary block" data-act="summary">📄 Doctor summary</button>
      <p class="small muted center" style="margin:8px 0 0">A one-page report to show or print for appointments.</p></div>
    <div class="card"><div class="row spread"><h2 style="margin:0">Medicines & supplements</h2>${ro ? '' : '<button class="btn sm" data-act="med-edit">+ Add</button>'}</div>${meds}</div>
    <div class="card"><div class="row spread"><h2 style="margin:0">Appointments & results</h2>${ro ? '' : '<button class="btn sm" data-act="rec-edit">+ Add</button>'}</div>${recs}</div>`;
}

function medForm(id) {
  const m = S.meds.find((x) => x.id === id) || { active: true };
  openModal(`<h2>${id ? 'Edit' : 'Add'} medicine or supplement</h2><form data-form="med" data-id="${id || ''}">
    <label class="field">Name<input name="name" required value="${esc(m.name)}"></label>
    <div class="grid2"><label class="field">Dose<input name="dose" placeholder="e.g. 500 mg" value="${esc(m.dose)}"></label>
    <label class="field">When<input name="schedule" placeholder="e.g. twice daily" value="${esc(m.schedule)}"></label></div>
    <div class="grid2"><label class="field">Started<input type="date" name="started_on" value="${m.started_on || ''}"></label>
    <label class="field">Stopped<input type="date" name="ended_on" value="${m.ended_on || ''}"></label></div>
    <label class="field">Notes<textarea name="notes">${esc(m.notes)}</textarea></label>
    <label class="switch">Currently taking<input type="checkbox" name="active" ${m.active ? 'checked' : ''}></label>
    <button class="btn primary block">Save</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:8px" data-act="med-del" data-id="${id}">Delete</button>` : ''}
    <button type="button" class="btn ghost block" data-act="close">Cancel</button></form>`);
}

function recForm(id) {
  const r = S.records.find((x) => x.id === id) || { kind: 'appointment', record_date: todayStr() };
  openModal(`<h2>${id ? 'Edit' : 'Add'} record</h2><form data-form="rec" data-id="${id || ''}">
    <div class="grid2"><label class="field">Type<select name="kind">${Object.entries(KINDS).map(([k, l]) =>
      `<option value="${k}" ${r.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field">Date<input type="date" name="record_date" required value="${r.record_date}"></label></div>
    <label class="field">Title<input name="title" required placeholder="e.g. Gynaecologist visit, Hormone panel" value="${esc(r.title)}"></label>
    <label class="field">Details / results<textarea name="details" placeholder="Values, what the doctor said, next steps…">${esc(r.details)}</textarea></label>
    <button class="btn primary block">Save</button>
    ${id ? `<button type="button" class="btn danger block" style="margin-top:8px" data-act="rec-del" data-id="${id}">Delete</button>` : ''}
    <button type="button" class="btn ghost block" data-act="close">Cancel</button></form>`);
}

function summaryHtml() {
  const a = analyse(S.logs, settings());
  const since = addDays(todayStr(), -183);
  const recentLogs = S.logs.filter((l) => l.log_date >= since);
  const st = symptomStats(recentLogs, a.periods);
  const symName = Object.fromEntries(S.symptoms.map((s) => [s.id, s.name]));
  const top = Object.entries(st.counts).filter(([id]) => symName[id]).sort((x, y) => y[1].days - x[1].days).slice(0, 10);
  const weights = recentLogs.filter((l) => l.weight_kg != null);
  const cyc = a.cycles.slice(-8).map((c) => `<tr><td>${fmt(c.start, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${c.length} days</td><td>${c.periodLength} days</td></tr>`).join('');
  return `<h1>Menstrual & PCOD summary${S.profile.display_name ? ' — ' + esc(S.profile.display_name) : ''}</h1>
    <p>Generated ${fmtLong(todayStr())} from self-tracked data.</p>
    <h2>Cycle overview</h2>
    <p>Last period started: <b>${a.lastStart ? fmtLong(a.lastStart) : '—'}</b>${a.lastStart ? ` (cycle day ${a.cycleDay})` : ''}<br>
    Typical cycle: <b>${a.basedOn ? a.typical + ' days' : '—'}</b> (median of last ${a.basedOn}), range ${a.basedOn ? `${a.shortest}–${a.longest}` : '—'} days<br>
    Typical period length: <b>${a.periods.length ? a.typicalPeriod + ' days' : '—'}</b></p>
    ${cyc ? `<table><tr><th>Cycle start</th><th>Cycle length</th><th>Period length</th></tr>${cyc}</table>` : ''}
    ${a.flags.length ? `<h2>Patterns noted</h2><ul>${a.flags.map((f) => `<li>${esc(f.text)}</li>`).join('')}</ul>` : ''}
    <h2>Symptoms (last 6 months, ${plural(st.totalDays, 'logged day')})</h2>
    ${top.length ? `<table><tr><th>Symptom</th><th>Days</th><th>Typical severity</th></tr>${top.map(([id, c]) =>
      `<tr><td>${esc(symName[id])}</td><td>${c.days}</td><td>${SEV[Math.round(c.sevSum / c.days)]}</td></tr>`).join('')}</table>` : '<p>None logged.</p>'}
    ${weights.length >= 2 ? `<h2>Weight</h2><p>${weights[0].weight_kg} kg (${fmt(weights[0].log_date)}) → ${weights[weights.length - 1].weight_kg} kg (${fmt(weights[weights.length - 1].log_date)})</p>` : ''}
    <h2>Current medicines & supplements</h2>
    ${S.meds.filter((m) => m.active).map((m) => `<p>• ${esc(m.name)} ${esc([m.dose, m.schedule].filter(Boolean).join(', '))}</p>`).join('') || '<p>None listed.</p>'}
    ${S.records.length ? `<h2>Recent appointments & results</h2><table>${S.records.slice(0, 8).map((r) =>
      `<tr><td>${fmt(r.record_date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${KINDS[r.kind]}</td><td><b>${esc(r.title)}</b>${r.details ? '<br>' + esc(r.details) : ''}</td></tr>`).join('')}</table>` : ''}`;
}

// ------------------------------------------------------------- Settings
function viewSettings() {
  const s = settings(), cloud = store.mode === 'cloud';
  if (readOnly()) {
    return `<div class="card"><h2>View-only</h2><p class="muted">You're viewing a tracker someone shared with you. Switch back with the menu at the top.</p>
      <button class="btn block" data-act="view-mine">Back to my tracker</button></div>`;
  }
  const symRows = S.symptoms.map((x) => `<div class="sym-edit">
    <input class="input" value="${esc(x.name)}" data-sym="${x.id}" data-k="name" aria-label="Symptom name">
    <select class="input" data-sym="${x.id}" data-k="category">${CATEGORIES.map((c) => `<option ${c === x.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
    <input type="checkbox" ${x.active ? 'checked' : ''} data-sym="${x.id}" data-k="active" title="Show in daily log" aria-label="Show">
    <button class="btn sm danger" data-act="sym-del" data-id="${x.id}" aria-label="Delete">✕</button></div>`).join('');
  return `<div class="card"><h2>Profile</h2>
      <label class="field">Your name<input data-set="display_name" value="${esc(S.profile.display_name)}" placeholder="Shown on the home screen and doctor summary"></label>
      <div class="grid2"><label class="field">Usual cycle (days)<input type="number" min="15" max="90" data-set="defaultCycle" value="${s.defaultCycle || 28}"></label>
      <label class="field">Usual period (days)<input type="number" min="1" max="15" data-set="defaultPeriod" value="${s.defaultPeriod || 5}"></label></div>
      <p class="small muted">Only used until 2 periods are logged; after that the app learns from your own data.</p>
      <label class="switch"><span>Show estimated fertile window<br><span class="small muted">Ovulation is harder to predict with PCOD, so this is a rough guess.</span></span>
        <input type="checkbox" data-set="showFertile" ${s.showFertile ? 'checked' : ''}></label>
      <button class="btn primary block" data-act="save-profile">Save profile</button></div>

    <div class="card"><h2>My symptom list</h2>
      <p class="small muted">Rename, regroup, hide (untick) or delete. Changes save automatically.</p>
      ${symRows}
      <div class="sym-edit" style="grid-template-columns:1fr 120px auto">
        <input class="input" id="newSym" placeholder="Add a symptom…">
        <select class="input" id="newSymCat">${CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select>
        <button class="btn sm primary" data-act="sym-add">Add</button></div></div>

    <div class="card"><h2>Sharing</h2>
      ${cloud ? `<p class="small muted">Your tracker is private. Add someone's email to let them <b>view</b> (never edit) it once they sign in to Bloom with that email. Remove them any time.</p>
        ${S.shares.map((x) => `<div class="item"><span>${esc(x.viewer_email)}</span><button class="btn sm danger" data-act="share-del" data-email="${esc(x.viewer_email)}">Stop sharing</button></div>`).join('') || '<p class="muted">Not shared with anyone.</p>'}
        <div class="row" style="margin-top:8px"><input class="input grow" id="shareEmail" type="email" placeholder="their@email.com" style="margin:0">
        <button class="btn" data-act="share-add">Share</button></div>`
      : `<p class="small muted">Sharing needs an account. Right now everything is saved on this device only.</p>
        ${cloudAvailable ? '<button class="btn block" data-act="switch-cloud">Create an account to sync & share</button>' : ''}`}</div>

    <div class="card"><h2>Backup</h2>
      <p class="small muted">Download all your data as a file, or restore from one.</p>
      <div class="grid2"><button class="btn" data-act="export">Export</button>
      <label class="btn center" style="display:block">Import<input type="file" accept="application/json" data-change="import" hidden></label></div></div>

    <div class="card"><h2>Account</h2>
      <p class="small muted">${cloud ? `Signed in as ${esc(S.me.email)} · synced` : 'This device only — nothing leaves this phone.'}</p>
      ${cloud ? '<button class="btn block" data-act="signout">Sign out</button>' : ''}
      <button class="btn ghost block" data-act="privacy">Privacy & disclaimer</button>
      <button class="btn danger block" style="margin-top:8px" data-act="delete-account">${cloud ? 'Delete my account and all data' : 'Erase all data on this device'}</button></div>
    <p class="small muted center">Bloom is open source · <a href="https://github.com/Ehaan15/bloom-cycle-tracker" id="srcLink" target="_blank" rel="noopener">view the code</a></p>`;
}

const PRIVACY = `<h2>Privacy & disclaimer</h2>
  <p><b>Not medical advice.</b> Bloom helps you record and notice patterns. Predictions are estimates, especially with PCOD (Polycystic Ovarian Disease), where cycles can be irregular. It cannot diagnose anything or be used as contraception. Talk to a doctor about any concerns.</p>
  <p><b>This device only:</b> your data stays in this browser on this phone. Clearing browser data deletes it, so export backups.</p>
  <p><b>With an account:</b> data is stored in the app's database (Supabase) and protected so only you can read it, plus anyone whose email you add under Sharing (view only). The app has no ads and no analytics, and data is never sold.</p>
  <p><b>Your control:</b> export everything any time, stop sharing any time, and "Delete my account" permanently erases your account and all its data.</p>
  <button class="btn block" data-act="close">Close</button>`;

// ---------------------------------------------------------- Auth screens
function renderWelcome() {
  $('#tabs').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card hero"><div class="big" style="font-size:30px">Bloom</div>
    <div class="sub">Track your cycle, symptoms and everything PCOD — your way.</div></div>
    <div class="card"><button class="btn primary block" data-act="choose-cloud">${inviteOnly ? 'Sign in' : 'Sign in / create account'}</button>
    <p class="small muted center">${inviteOnly ? 'Invite-only. Syncs across devices; you can share view-only access.' : 'Syncs across devices; you can share view-only access.'}</p>
    <button class="btn block" data-act="choose-local">Use on this device only</button>
    <p class="small muted center">No account. Data never leaves this phone.</p>
    <button class="btn ghost block" data-act="privacy">Privacy & disclaimer</button></div></div>`;
}

function renderAuth(msg = '') {
  $('#tabs').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card"><h2>Sign in to Bloom</h2>
    ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
    <form data-form="auth"><label class="field">Email<input type="email" name="email" required autocomplete="email"></label>
    <label class="field">Password<input type="password" name="password" required minlength="8" autocomplete="current-password"></label>
    <button class="btn primary block" name="mode" value="in">Sign in</button>
    ${inviteOnly ? '' : '<button class="btn block" style="margin-top:8px" name="mode" value="up">Create account</button>'}
    <button class="btn ghost block" name="mode" value="reset" formnovalidate>Forgot password?</button></form>
    ${inviteOnly ? '<p class="small muted center">Bloom is invite-only. Ask the person who sent you this app for an invite email.</p>' : ''}
    <button class="btn ghost block" data-act="choose-local">Use on this device only instead</button></div></div>`;
}

// Shown after tapping an invite or password-reset email link.
function renderSetPassword(msg = '') {
  $('#tabs').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card"><h2>Choose your password</h2>
    <p class="small muted">Signed in as ${esc(S.me.email)}. Pick a password for next time.</p>
    ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
    <form data-form="setpw"><label class="field">New password (8+ characters)<input type="password" name="pw" required minlength="8" autocomplete="new-password"></label>
    <label class="field">Type it again<input type="password" name="pw2" required minlength="8" autocomplete="new-password"></label>
    <button class="btn primary block">Save password</button></form></div></div>`;
}

// ----------------------------------------------------------- UI helpers
function openModal(html) { $('#sheet').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#sheet').innerHTML = ''; }
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200);
}
async function guard(fn) {
  try { await fn(); } catch (e) { console.error(e); toast(e.message || 'Something went wrong'); }
}
function emptyLog(d) {
  return !d.flow && !Object.values(d.symptoms).some(Boolean) && !d.mood && !d.energy && d.sleep_hours == null &&
    d.weight_kg == null && d.exercise_min == null && !d.meds_taken.length && !(d.notes || '').trim();
}
async function saveDraft() {
  const d = { ...S.draft };
  d.symptoms = Object.fromEntries(Object.entries(d.symptoms).filter(([, v]) => v));
  delete d.user_id; delete d.updated_at;
  if (emptyLog(d)) await store.deleteLog(d.log_date); else await store.saveLog(d);
  S.logs = await store.getLogs(S.owner);
  S.dirty = false;
}
function switchDate(date) {
  if (S.dirty && !confirm('You have unsaved changes for this day. Leave without saving?')) return;
  setDraft(date); render();
}

// -------------------------------------------------------------- events
document.addEventListener('click', (e) => {
  if (e.target.id === 'modal') return closeModal();
  const tab = e.target.closest('[data-tab]');
  if (tab) { S.tab = tab.dataset.tab; render(); return window.scrollTo(0, 0); }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act, d = S.draft;
  const actions = {
    reload: () => location.reload(),
    close: closeModal,
    privacy: () => openModal(PRIVACY),
    'choose-local': () => { setMode('local'); location.reload(); },
    'choose-cloud': () => { setMode('cloud'); location.reload(); },
    'switch-cloud': () => {
      if (confirm('Switch to an account? Export a backup first, then import it after signing in to move your data.')) {
        setMode('cloud'); location.reload();
      }
    },
    flow: () => { d.flow = d.flow === el.dataset.v ? null : el.dataset.v; S.dirty = true; render(); },
    sym: () => { d.symptoms[el.dataset.id] = ((d.symptoms[el.dataset.id] || 0) + 1) % 4; S.dirty = true; render(); },
    scale: () => { const k = el.dataset.k, v = +el.dataset.v; d[k] = d[k] === v ? null : v; S.dirty = true; render(); },
    med: () => { const i = d.meds_taken.indexOf(el.dataset.id); i >= 0 ? d.meds_taken.splice(i, 1) : d.meds_taken.push(el.dataset.id); S.dirty = true; render(); },
    date: () => switchDate(addDays(S.date, +el.dataset.n)),
    'date-today': () => switchDate(todayStr()),
    'save-log': () => guard(async () => { await saveDraft(); toast('Saved ✓'); render(); }),
    'clear-log': () => guard(async () => {
      if (!confirm('Clear everything logged for this day?')) return;
      await store.deleteLog(S.date); S.logs = await store.getLogs(S.owner); setDraft(S.date); toast('Cleared'); render();
    }),
    'quick-period': () => guard(async () => {
      d.flow = 'medium'; await saveDraft(); toast('Period logged — adjust the flow any time'); render();
    }),
    month: () => {
      const [y, m] = S.month.split('-').map(Number), dt = new Date(Date.UTC(y, m - 1 + +el.dataset.n, 1));
      S.month = dt.toISOString().slice(0, 7); render();
    },
    'cal-day': () => { if (S.dirty && !confirm('Leave without saving changes?')) return; setDraft(el.dataset.d); S.tab = 'today'; render(); window.scrollTo(0, 0); },
    'med-edit': () => medForm(el.dataset.id),
    'rec-edit': () => recForm(el.dataset.id),
    'med-del': () => guard(async () => {
      if (!confirm('Delete this medicine? Past logs keep their dates but lose its name.')) return;
      await store.deleteMed(el.dataset.id); S.meds = await store.listMeds(); closeModal(); render();
    }),
    'rec-del': () => guard(async () => {
      if (!confirm('Delete this record?')) return;
      await store.deleteRecord(el.dataset.id); S.records = await store.listRecords(); closeModal(); render();
    }),
    summary: () => openModal(`<div id="sumBody">${summaryHtml()}</div>
      <button class="btn primary block" data-act="print">Print / save as PDF</button><button class="btn ghost block" data-act="close">Close</button>`),
    print: () => { $('#print-area').innerHTML = summaryHtml(); window.print(); },
    'save-profile': () => guard(async () => {
      const get = (k) => document.querySelector(`[data-set="${k}"]`);
      S.profile.display_name = get('display_name').value.trim();
      S.profile.settings = { ...settings(), defaultCycle: num(get('defaultCycle').value) || 28,
        defaultPeriod: num(get('defaultPeriod').value) || 5, showFertile: get('showFertile').checked };
      await store.saveProfile({ display_name: S.profile.display_name, settings: S.profile.settings });
      toast('Profile saved ✓'); render();
    }),
    'sym-add': () => guard(async () => {
      const name = $('#newSym').value.trim(); if (!name) return;
      await store.saveSymptom({ id: newId(), name, category: $('#newSymCat').value, sort: S.symptoms.length, active: true });
      S.symptoms = await store.listSymptoms(); toast(`Added “${name}”`); render();
    }),
    'sym-del': () => guard(async () => {
      if (!confirm('Delete this symptom? It will disappear from past logs too. (Unticking just hides it.)')) return;
      await store.deleteSymptom(el.dataset.id); S.symptoms = await store.listSymptoms(); render();
    }),
    'share-add': () => guard(async () => {
      const email = $('#shareEmail').value.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) return toast('Enter a valid email');
      if (email === S.me.email.toLowerCase()) return toast("That's your own email");
      await store.addShare(email); S.shares = await store.listShares(); toast(`Now shared with ${email}`); render();
    }),
    'share-del': () => guard(async () => {
      await store.removeShare(el.dataset.email); S.shares = await store.listShares(); toast('Sharing stopped'); render();
    }),
    export: () => {
      const blob = new Blob([JSON.stringify({ app: 'bloom', version: 1, exported: new Date().toISOString(), profile: S.profile,
        symptoms: S.symptoms, logs: S.logs, meds: S.meds, records: S.records }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `bloom-backup-${todayStr()}.json`; a.click();
    },
    signout: () => guard(async () => { await store.signOut(); setMode(null); location.reload(); }),
    'delete-account': () => guard(async () => {
      const cloud = store.mode === 'cloud';
      const word = prompt(`This permanently deletes ${cloud ? 'your account and ' : ''}all your Bloom data. It cannot be undone.\n\nType DELETE to confirm.`);
      if (word !== 'DELETE') return;
      await store.deleteAccount(); setMode(null); location.reload();
    }),
    'view-mine': () => guard(async () => { S.owner = S.me.id; await loadAll(); }),
  };
  actions[act]?.();
});

document.addEventListener('input', (e) => {
  const f = e.target.dataset.field;
  if (f && S.draft) { S.draft[f] = f === 'notes' ? e.target.value : num(e.target.value); S.dirty = true; }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.sym) {
    return guard(async () => {
      const s = S.symptoms.find((x) => x.id === t.dataset.sym);
      const v = t.type === 'checkbox' ? t.checked : t.value.trim();
      if (t.dataset.k === 'name' && !v) return render();
      Object.assign(s, { [t.dataset.k]: v });
      await store.saveSymptom({ id: s.id, name: s.name, category: s.category, sort: s.sort, active: s.active });
      toast('Saved ✓');
    });
  }
  if (t.dataset.change === 'viewing') return guard(async () => { S.owner = t.value; S.tab = 'today'; await loadAll(); });
  if (t.dataset.change === 'import') {
    return guard(async () => {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== 'bloom') throw new Error('Not a Bloom backup file');
      if (!confirm(`Import ${data.logs.length} days, ${data.symptoms.length} symptoms, ${data.meds.length} medicines and ${data.records.length} records? Days already logged will be replaced by the backup.`)) return;
      const strip = ({ user_id, created_at, updated_at, ...r }) => r;
      for (const s of data.symptoms) await store.saveSymptom(strip(s));
      for (const m of data.meds) await store.saveMed(strip(m));
      for (const r of data.records) await store.saveRecord(strip(r));
      for (const l of data.logs) await store.saveLog(strip(l));
      if (data.profile) await store.saveProfile({ display_name: data.profile.display_name, settings: data.profile.settings || {} });
      toast('Backup imported ✓'); await loadAll();
    });
  }
});

document.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target, fd = Object.fromEntries(new FormData(form));
  if (form.dataset.form === 'auth') {
    const mode = e.submitter?.value;
    return guard(async () => {
      if (mode === 'reset') {
        if (!/^\S+@\S+\.\S+$/.test(fd.email || '')) return renderAuth('Type your email first, then tap "Forgot password?".');
        await store.sendPasswordReset(fd.email);
        return renderAuth('If that email has an account, a reset link is on its way.');
      }
      if (mode === 'up') {
        const r = await store.signUp(fd.email, fd.password);
        if (r === 'check-email') return renderAuth('Check your email and tap the confirmation link, then sign in here.');
      }
      S.me = await store.signIn(fd.email, fd.password); S.owner = S.me.id; await loadAll();
    });
  }
  if (form.dataset.form === 'setpw') {
    if (fd.pw !== fd.pw2) return renderSetPassword("The two passwords don't match.");
    return guard(async () => { await store.setPassword(fd.pw); S.owner = S.me.id; toast('Password saved ✓'); await loadAll(); });
  }
  if (form.dataset.form === 'med') {
    return guard(async () => {
      await store.saveMed({ id: form.dataset.id || newId(), name: fd.name.trim(), dose: fd.dose || null, schedule: fd.schedule || null,
        started_on: fd.started_on || null, ended_on: fd.ended_on || null, notes: fd.notes || null, active: !!fd.active });
      S.meds = await store.listMeds(); closeModal(); toast('Saved ✓'); render();
    });
  }
  if (form.dataset.form === 'rec') {
    return guard(async () => {
      await store.saveRecord({ id: form.dataset.id || newId(), kind: fd.kind, record_date: fd.record_date, title: fd.title.trim(), details: fd.details || null });
      S.records = await store.listRecords(); closeModal(); toast('Saved ✓'); render();
    });
  }
});

window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

boot();
