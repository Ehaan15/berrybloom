// BerryBloom — the screens and what happens when you tap things.
import { cloudAvailable, inviteOnly, getMode, setMode, makeStore, newId } from './store.js';
import { analyse, dayStatus, symptomStats, phaseOf, addDays, diffDays, todayStr, BLEED,
  symptomByCycleDay, forecasts, usualSymptoms, weekRecap, findPeriods, rewards, bodySignals, cycleDayOf } from './cycle.js';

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
  draft: null, dirty: false, sheet: null, fullLog: false, allSyms: false, range: '6m', journal: [], jdraft: null, jq: '', editPeriods: false,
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
  S.journal = readOnly() ? [] : await store.listJournal();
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
  document.querySelectorAll('#tabs button, #gear').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.tab));
  const views = { today: viewToday, calendar: viewCalendar, journal: viewJournal, insights: viewInsights, health: viewHealth, settings: viewSettings };
  const onboarding = needsOnboarding();
  $('#tabs').hidden = onboarding; $('#gear').hidden = onboarding;
  $('#view').innerHTML = onboarding ? viewOnboarding() : views[S.tab]();
  $('#avatar').textContent = (firstName()[0] || '🙂').toUpperCase();
  if (S.sheet) $('#sheet').innerHTML = sheetHtml(S.sheet);
  document.documentElement.dataset.theme = settings().theme || 'rose';
  renderViewing();
}

function renderViewing() {
  if (!S.shared.length && !readOnly()) return ($('#viewing').innerHTML = '');
  const opts = [`<option value="${S.me.id}">My tracker</option>`,
    ...S.shared.map((p) => `<option value="${p.id}" ${p.id === S.owner ? 'selected' : ''}>${esc(p.name)} (view only)</option>`)];
  $('#viewing').innerHTML = `<select data-change="viewing" aria-label="Whose tracker">${opts.join('')}</select>`;
}

// -------------------------------------------------------------- Profile
// Stored in profiles.display_name + profiles.settings.profile (no extra tables).
const PCOD_STATUS = [['diagnosed', 'Diagnosed with PCOD / PCOS'], ['suspected', 'Suspected / being checked'], ['no', 'No'], ['private', 'Prefer not to say']];
const GOALS = [['cycle', 'Understand my cycle'], ['symptoms', 'Manage symptoms'], ['meds', 'Track medicines'], ['doctor', 'Prepare for doctor visits'],
  ['mood', 'Mood & mental wellbeing'], ['ttc', 'Trying to conceive']];
const myProfile = () => settings().profile || {};
const firstName = () => (S.profile.display_name || '').trim().split(/\s+/)[0] || '';
function ageFrom(bday) {
  if (!bday) return null;
  const t = todayStr();
  let age = +t.slice(0, 4) - +bday.slice(0, 4);
  if (t.slice(5) < bday.slice(5)) age--;
  return age >= 0 && age < 120 ? age : null;
}
function greeting() {
  const h = new Date().getHours(), n = firstName();
  return `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${n ? ', ' + esc(n) : ''} 🌸`;
}

function profileFields(first) {
  const p = myProfile(), goals = new Set(p.goals || []), age = ageFrom(p.birthday);
  return `<label class="field">What should we call you? <b style="color:var(--rose)">*</b><input name="display_name" required maxlength="40" autocomplete="given-name" value="${esc(S.profile.display_name)}" placeholder="Your name"></label>
    <label class="field">Birthday <span class="muted">(optional${age != null ? ` · ${age} years old` : ''})</span><input type="date" name="birthday" max="${todayStr()}" value="${p.birthday || ''}"></label>
    <label class="field">Do you have PCOD / PCOS? <span class="muted">(optional)</span><select name="pcod">
      <option value="">—</option>${PCOD_STATUS.map(([k, l]) => `<option value="${k}" ${p.pcod === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="field">What would you like help with? <span class="muted">(pick any)</span>
      <div class="chips" style="margin-top:6px">${GOALS.map(([k, l]) => `<label class="chip ${goals.has(k) ? 'on' : ''}"><input type="checkbox" name="goals" value="${k}" ${goals.has(k) ? 'checked' : ''} hidden>${l}</label>`).join('')}</div></div>
    <label class="field">Height in cm <span class="muted">(optional, for the doctor summary)</span><input type="number" name="height_cm" min="100" max="230" inputmode="numeric" value="${p.height_cm || ''}"></label>
    <p class="small muted" style="margin:6px 0 10px">🔒 ${store.mode === 'cloud' ? 'Saved privately to your account.' : 'Saved only on this device.'} Only your name is required.${first ? ' You can change all of this later.' : ''}</p>`;
}

function viewOnboarding() {
  return `<div class="auth"><div class="card hero"><div class="big" style="font-size:28px">Welcome to BerryBloom 🍓</div>
      <div class="sub">Let's set up your profile so the app fits you.</div></div>
    <div class="card"><h2>Create your profile</h2><form data-form="profile" data-first="1">${profileFields(true)}
      <button class="btn primary block">Continue</button></form></div></div>`;
}
const needsOnboarding = () => S.me && !readOnly() && !settings().onboarded && !S.profile.display_name;

// ---------------------------------------------------------------- Today
const symNames = () => Object.fromEntries(S.symptoms.map((s) => [s.id, s.name]));

// Polar maths for drawing the cycle ring as one arc per day.
const polar = (r, deg) => { const a = ((deg - 90) * Math.PI) / 180; return [130 + r * Math.cos(a), 130 + r * Math.sin(a)]; };
const arcPath = (r, a0, a1) => {
  const [x0, y0] = polar(r, a0), [x1, y1] = polar(r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

function cycleRing(a) {
  const name = S.profile.display_name, t = todayStr();
  if (!a.lastStart) {
    // First run: show an empty wheel straight away, with one question that fills it in.
    let segs = '';
    for (let i = 1; i <= 28; i++) segs += `<path class="seg future" d="${arcPath(108, (i - 1) * (360 / 28) + 0.9, i * (360 / 28) - 0.9)}" style="animation-delay:${i * 12}ms"/>`;
    return `<div class="card ringcard"><div class="ringwrap"><svg viewBox="0 0 260 260" class="ring" aria-hidden="true">${segs}</svg>
      <div class="ringcenter"><div class="small muted">${greeting()}</div><div class="ringday" style="font-size:30px">Your wheel</div>
      <div class="small muted">fills in once you add your last period</div></div></div>
      ${readOnly() ? '<p class="muted center">No periods logged yet.</p>' : `<form data-form="firstperiod" class="firstp">
        <label class="field">When did your last period start?<input type="date" name="start" required max="${t}" value="${addDays(t, -14)}"></label>
        <label class="field">How many days did it last (or has it lasted so far)?<input type="number" name="len" min="1" max="15" value="5" required inputmode="numeric"></label>
        <button class="btn primary block">Start my wheel</button>
        <p class="small muted center" style="margin:8px 0 0">Irregular cycles are fine — BerryBloom learns your own pattern instead of assuming 28 days.</p></form>`}</div>`;
  }
  const lb = logsByDate();
  const irregular = ['irregular', 'somewhat irregular'].includes(a.regularity);
  const L = Math.min(100, Math.max(irregular ? a.winHi : a.typical, a.cycleDay + (a.cycleDay >= a.typical ? 2 : 0), a.typicalPeriod + 1));
  const step = 360 / L, gap = L <= 60 ? 0.9 : 0.3;
  let segs = '';
  for (let i = 1; i <= L; i++) {
    const d = addDays(a.lastStart, i - 1);
    const log = lb[d];
    let cls = 'future';
    if (log && BLEED.has(log.flow)) cls = 'period';
    else if (log?.flow === 'spotting') cls = 'spot';
    else if (irregular && i > a.winLo && i <= a.winHi) cls = 'window';
    else if (i > (irregular ? a.winHi : a.typical)) cls = 'late';
    else if (settings().showFertile && d >= a.fertile.start && d <= a.fertile.end) cls = 'fert';
    else if (!irregular && i > a.typical - 7) cls = 'pre';
    if (d < t && !['period', 'spot'].includes(cls)) cls += ' past';
    const label = `${fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })} · cycle day ${i}`;
    const what = { period: 'period', spot: 'spotting', late: 'longer than your usual cycle', pre: 'the week before your period',
      fert: 'estimated fertile window', window: 'your likely period window' }[cls.split(' ')[0]] || '';
    const attrs = d <= t ? `data-act="ring-day" data-d="${d}"` : `data-tip="${esc(label)}${what ? ' — ' + what : ''}"`;
    segs += `<path class="seg ${cls}${d === t ? ' now' : ''}" d="${arcPath(108, (i - 1) * step + gap, i * step - gap)}" ${attrs}
      style="animation-delay:${(i * 12)}ms"><title>${esc(label)}</title></path>`;
  }
  const [mx, my] = polar(108, (Math.min(a.cycleDay, L) - 0.5) * step);
  const win = `${fmt(a.windowStart)} – ${fmt(a.windowEnd)}`;
  let sub, small;
  if (a.inPeriod) { sub = `Period day ${a.cycleDay}`; small = `Usually lasts ${plural(a.typicalPeriod, 'day')}`; }
  else if (irregular) {
    if (a.pastWindow > 0) { sub = 'Longer cycle than usual'; small = `Common with PCOD · your range ${a.winLo}–${a.winHi} days`; }
    else if (a.inWindow) { sub = 'Could start any day'; small = `Likely window until ${fmt(a.windowEnd)}`; }
    else { sub = `Window opens in ~${plural(diffDays(t, a.windowStart), 'day')}`; small = `Likely ${win}`; }
  } else if (a.late) { sub = 'Longer than your usual cycle'; small = `Usual cycle ${a.typical} days`; }
  else if (a.daysUntil === 0) { sub = 'Period may start today'; small = `Usual cycle ${a.typical} days`; }
  else { sub = `Period in ~${plural(a.daysUntil, 'day')}`; small = `Next ~${fmt(a.nextStart)} (±${a.spread})`; }
  const reg = { regular: '🟢 Regular cycles', 'somewhat irregular': '🟡 Somewhat irregular', irregular: '🟠 Irregular cycles', unknown: '⚪ Still learning your pattern' }[a.regularity];
  return `<div class="card ringcard">
    <div class="ringwrap"><svg viewBox="0 0 260 260" class="ring" role="img" aria-label="Cycle ring">${segs}
      <circle cx="${mx}" cy="${my}" r="11" class="marker"/></svg>
      <div class="ringcenter"><div class="small muted">${readOnly() ? (name ? esc(name) + "'s cycle" : 'Their cycle') : greeting()}</div>
        <div class="ringday">Day ${a.cycleDay}</div><div class="ringsub">${sub}</div><div class="small muted">${small}</div>
        ${readOnly() ? '' : '<button class="ringedit" data-act="edit-periods-open">✏️ Edit period days</button>'}</div></div>
    <div class="legend center" style="justify-content:center"><span><i style="background:var(--rose)"></i>Period</span>
      ${irregular ? '<span><i style="background:var(--window)"></i>Likely window</span>' : '<span><i style="background:var(--pre)"></i>Week before</span>'}
      ${a.cycleDay > (irregular ? a.winHi : a.typical) ? '<span><i style="background:var(--warn)"></i>Longer than usual</span>' : ''}
      ${settings().showFertile ? '<span><i style="background:var(--fert)"></i>Est. fertile</span>' : ''}</div>
    <p class="small center" style="margin:6px 0 0"><span class="tap" data-tip="${esc(regularityTip(a))}">${reg} ⓘ</span></p>
    <p class="small muted center" style="margin:4px 0 0">Tap a day on the ring to see or edit it · ${a.basedOn ? `based on ${plural(a.basedOn, 'cycle')}` : `using a ${a.typical}-day default for now`}</p>
  </div>`;
}

function regularityTip(a) {
  if (a.regularity === 'unknown') return 'After 3 logged cycles, BerryBloom works out how regular your cycles are and switches to a likely window if they vary a lot.';
  return `Your recent cycles ranged from ${a.shortest} to ${a.longest} days (a ${a.variation}-day spread). Up to 7 days is usually called regular. `
    + (a.regularity === 'regular' ? 'So predictions use a single likely date.' : 'So instead of one date, BerryBloom shows a likely window based on your own range, and watches your usual pre-period signs.');
}

function signalsCard(a, fs) {
  const sig = bodySignals(S.logs, fs, a), n = symNames();
  if (!sig) return '';
  const names = sig.ids.map((id) => n[id]).filter(Boolean);
  return `<div class="card signal"><h2>🌱 Your body's signals</h2>
    <p style="margin:0">${names.map((x) => `<b>${esc(x)}</b>`).join(', ').replace(/, (?=[^,]*$)/, ' and ')} showed up — in your past cycles your period usually followed within about ${plural(sig.maxLead, 'day')}.</p>
    <p class="small muted" style="margin:6px 0 0">So it may arrive around ${fmt(sig.from)} – ${fmt(sig.to)}. This often beats calendar maths when cycles are irregular.</p></div>`;
}

function symptomChips(d) {
  const active = S.symptoms.filter((s) => s.active);
  const usual = usualSymptoms(S.logs).filter((id) => active.some((s) => s.id === id));
  const chip = (s) => {
    const v = d.symptoms[s.id] || 0;
    return `<button class="chip ${v ? 'sev' + v : ''}" data-act="sym" data-id="${s.id}" aria-label="${esc(s.name)} ${SEV[v]}">
      ${esc(s.name)}${v ? ` <span class="dots">${'●'.repeat(v)}</span>` : ''}</button>`;
  };
  if (!S.allSyms && usual.length >= 3) {
    const shown = active.filter((s) => usual.includes(s.id) || d.symptoms[s.id]);
    shown.sort((x, y) => (usual.indexOf(x.id) + 1 || 99) - (usual.indexOf(y.id) + 1 || 99));
    return `<h3>Your usual symptoms</h3><div class="chips">${shown.map(chip).join('')}</div>
      <button class="btn ghost sm" data-act="all-syms" style="margin-top:6px">+ Show all ${active.length} symptoms</button>`;
  }
  const byCat = {};
  active.forEach((s) => (byCat[s.category] ||= []).push(s));
  return Object.entries(byCat).map(([cat, list]) => `<h3>${esc(cat)}</h3><div class="chips">${list.map(chip).join('')}</div>`).join('')
    + (usual.length >= 3 ? `<button class="btn ghost sm" data-act="all-syms" style="margin-top:6px">Show only my usual symptoms</button>` : '')
    || '<p class="muted small">No symptoms in your list — add some in Settings.</p>';
}

const scaleHtml = (d, key, items) => `<div class="scale">${items.map(([e, l], i) =>
  `<button class="chip ${d[key] === i + 1 ? 'on' : ''}" data-act="scale" data-k="${key}" data-v="${i + 1}">${e}<small>${l}</small></button>`).join('')}</div>`;

// Small bottom panels for quick logging.
function sheetHtml(kind) {
  const d = S.draft, day = S.date === todayStr() ? 'today' : fmtLong(S.date);
  const foot = `<button class="btn primary block" data-act="sheet-save" style="margin-top:14px">Save</button>
    <button class="btn ghost block" data-act="sheet-cancel">Cancel</button>`;
  if (kind === 'flow') return `<h2>Flow ${day}</h2><div class="chips">${FLOWS.map(([v, l]) =>
    `<button class="chip big ${d.flow === v ? 'on' : ''}" data-act="flow" data-v="${v}">${l}</button>`).join('')}</div>
    <p class="small muted">Light, medium or heavy counts as a period day. Spotting is tracked but doesn't start a period.</p>${foot}`;
  if (kind === 'mood') return `<h2>Mood & energy ${day}</h2><h3>Mood</h3>${scaleHtml(d, 'mood', MOODS)}<h3>Energy</h3>${scaleHtml(d, 'energy', ENERGY)}
    <label class="field">Sleep last night (hours)<input type="number" inputmode="decimal" step="0.5" min="0" max="24" data-field="sleep_hours" value="${d.sleep_hours ?? ''}"></label>${foot}`;
  if (kind === 'sym') return `<h2>Symptoms ${day}</h2><p class="small muted" style="margin:0">Tap once for mild, twice moderate, three times severe, four to clear.</p>${symptomChips(d)}${foot}`;
  if (kind === 'bad') return `<h2>Rough day? 💗</h2><p class="muted">This logs a low mood for ${day} so it shows up in your patterns. Add anything you want to remember.</p>
    <label class="field">What's going on (optional)<textarea id="badNote" placeholder="e.g. bad cramps, no energy, stressed about exams"></textarea></label>
    <button class="btn primary block" data-act="bad-save">Log rough day</button><button class="btn ghost block" data-act="sheet-cancel">Cancel</button>`;
  return '';
}

function loggedSummary(d) {
  const n = symNames(), bits = [];
  if (d.flow && d.flow !== 'none') bits.push(`🩸 ${FLOWS.find((f) => f[0] === d.flow)[1]}`);
  if (d.mood) bits.push(`${MOODS[d.mood - 1][0]} ${MOODS[d.mood - 1][1]}`);
  if (d.energy) bits.push(`${ENERGY[d.energy - 1][0]} ${ENERGY[d.energy - 1][1]} energy`);
  Object.entries(d.symptoms).filter(([, v]) => v).forEach(([id, v]) => n[id] && bits.push(`${esc(n[id])} ${'●'.repeat(v)}`));
  if (d.sleep_hours != null) bits.push(`😴 ${d.sleep_hours}h`);
  if (d.weight_kg != null) bits.push(`⚖️ ${(+d.weight_kg).toFixed(1)} kg`);
  if (d.exercise_min) bits.push(`🏃 ${d.exercise_min} min`);
  if (d.meds_taken.length) bits.push(`💊 ${d.meds_taken.length} taken`);
  return bits;
}

function forecastCard(a) {
  const fs = forecasts(S.logs, a.periods, a).slice(0, 3), n = symNames();
  if (!fs.length) return '';
  return `<div class="card"><h2>🔮 Heads-up</h2>${fs.filter((f) => n[f.id]).map((f) => {
    const when = f.kind === 'pre' ? `usually starts ~${plural(f.lead, 'day')} before your period` : 'usually comes with your period';
    const irr = ['irregular', 'somewhat irregular'].includes(a.regularity);
    const date = irr ? `Watch for it from ~${fmt(addDays(a.windowStart, -f.lead))} (your period window is ${fmt(a.windowStart)} – ${fmt(a.windowEnd)})` : `Expected around ${fmt(f.date)}`;
    return `<div class="fc"><div><b>${esc(n[f.id])}</b> ${when}</div>
      <div class="small muted">${date} · seen in ${Math.round(f.share * 100)}% of recent cycles</div></div>`;
  }).join('')}</div>`;
}

function recapCard() {
  const r = weekRecap(S.logs), n = symNames();
  if (!r.now.days) return '';
  const arrow = (now, prev, goodUp) => (prev == null || now == null || Math.abs(now - prev) < 0.05 ? ''
    : `<span class="${(now > prev) === goodUp ? 'up' : 'down'}">${now > prev ? '▲' : '▼'}</span>`);
  const top = Object.entries(r.now.sym).sort((x, y) => y[1] - x[1]).slice(0, 3).filter(([id]) => n[id]);
  return `<div class="card"><h2>📅 This week</h2><div class="stats four">
    <div class="stat"><b>${r.now.days}/7</b><span>days logged</span></div>
    <div class="stat"><b>${r.now.rough}</b><span>rough days ${arrow(r.now.rough, r.prev.days ? r.prev.rough : null, false)}</span></div>
    <div class="stat"><b>${r.now.sleep != null ? r.now.sleep.toFixed(1) + 'h' : '–'}</b><span>avg sleep ${arrow(r.now.sleep, r.prev.sleep, true)}</span></div>
    <div class="stat"><b>${r.now.exercise}</b><span>active min</span></div></div>
    ${top.length ? `<p class="small" style="margin:10px 0 0">${top.map(([id, c]) => {
      const p = r.prev.sym[id] || 0;
      return `<b>${esc(n[id])}</b> ${plural(c, 'day')}${r.prev.days ? ` <span class="muted">(${p === c ? 'same as' : p > c ? 'down from' : 'up from'} ${p} last week)</span>` : ''}`;
    }).join(' · ')}</p>` : ''}</div>`;
}

// ------------------------------------------------------------ Rewards
const myRewards = () => rewards(S.logs, findPeriods(S.logs), todayStr(), S.journal);
const REWARD_INFO = [
  ['roses', '🌹', 'Roses', 'One for every day you log or journal.'],
  ['bouquets', '💐', 'Bouquets', 'One for every 10 roses.'],
  ['teddies', '🧸', 'Teddy bears', 'One for every 7 days logged in a row.'],
  ['blossoms', '🌸', 'Blossoms', 'One for every cycle logged on at least 80% of its days.'],
  ['berries', '🍓', 'Berries', 'One for every journal entry.'],
];

function gardenCard() {
  const r = myRewards(), ro = readOnly();
  const status = r.loggedToday ? "Today's rose collected 🌹" : ro ? 'Nothing logged yet today' : 'Log anything today to collect a rose';
  const streak = r.streak ? `🔥 ${plural(r.streak, 'day')} in a row · ${plural(r.toTeddy, 'more day')} to a teddy bear` : 'Log on 7 days in a row to earn a teddy bear';
  return `<div class="card garden tap-card" data-act="collection" role="button">
    <div class="row spread"><h2 style="margin:0">${ro ? 'Her garden' : 'My garden'}</h2><span class="small muted">See all ›</span></div>
    <div class="gcounts">${REWARD_INFO.map(([k, e, l]) => `<div><span class="ge">${e}</span><b>${r[k]}</b><small>${l}</small></div>`).join('')}</div>
    <p class="small" style="margin:8px 0 0"><b>${status}</b><br><span class="muted">${streak}</span></p></div>`;
}

function collectionHtml() {
  const r = myRewards();
  const bar = (done, total) => `<div class="bar"><i style="width:${Math.round((done / total) * 100)}%"></i></div>`;
  const shown = Math.min(r.roses, 60);
  return `<h2>${readOnly() ? 'Her' : 'My'} collection</h2>
    <div class="rosebed">${'🌹'.repeat(shown)}${r.roses > shown ? `<span class="small muted"> +${r.roses - shown}</span>` : ''}${r.roses ? '' : '<span class="muted small">Your first rose is one log away.</span>'}</div>
    ${r.bouquets + r.teddies + r.blossoms + r.berries ? `<div class="rosebed big">${[['💐', r.bouquets], ['🧸', r.teddies], ['🌸', r.blossoms], ['🍓', r.berries]].map(([e, k]) =>
      e.repeat(Math.min(k, 24)) + (k > 24 ? `<span class="small muted"> +${k - 24} </span>` : '')).join('')}</div>` : ''}
    ${REWARD_INFO.map(([k, e, l, how]) => `<div class="item"><div><div class="t1">${e} ${l}: ${r[k]}</div><div class="t2">${how}</div></div></div>`).join('')}
    <h3>Next up</h3>
    <p class="small" style="margin:4px 0">💐 Bouquet: ${plural(r.toBouquet, 'more rose')}</p>${bar(10 - r.toBouquet, 10)}
    <p class="small" style="margin:10px 0 4px">🧸 Teddy bear: ${plural(r.toTeddy, 'more day')} in a row</p>${bar(7 - r.toTeddy, 7)}
    <p class="small muted" style="margin-top:12px">Longest streak: ${plural(r.best, 'day')}. Missed a day? The streak restarts, but you keep everything you've collected. 💗</p>
    <button class="btn block" data-act="close">Close</button>`;
}

// Big pop-up when a log earns something new.
function celebrate(before, after) {
  const won = after.teddies > before.teddies ? ['🧸', 'Teddy bear earned!', '7 days in a row. Proud of you.']
    : after.blossoms > before.blossoms ? ['🌸', 'Blossom earned!', 'A whole cycle logged.']
    : after.bouquets > before.bouquets ? ['💐', 'Bouquet earned!', `${after.roses} roses collected.`]
    : after.berries > before.berries ? ['🍓', 'Berry earned!', after.roses > before.roses ? 'And today\'s rose 🌹' : 'Thanks for writing today.']
    : after.roses > before.roses ? ['🌹', 'Rose collected', after.streak > 1 ? `${after.streak} days in a row` : 'See you tomorrow'] : null;
  if (!won) return false;
  const c = $('#celebrate');
  c.innerHTML = `<div class="cbox ${won[0] === '🌹' ? '' : 'big'}"><div class="cemoji">${won[0]}</div><b>${won[1]}</b><span>${won[2]}</span></div>`;
  c.hidden = false;
  clearTimeout(celebrate.t); celebrate.t = setTimeout(() => (c.hidden = true), won[0] === '🌹' ? 1500 : 2600);
  return true;
}

function viewToday() {
  const a = analyse(S.logs, settings());
  const d = S.draft, t = todayStr(), ro = readOnly();
  const bits = loggedSummary(d);
  const quick = ro ? '' : `<div class="quick">
    <button data-act="sheet" data-k="flow"><span>🩸</span>Flow</button>
    <button data-act="sheet" data-k="mood"><span>🙂</span>Mood</button>
    <button data-act="sheet" data-k="sym"><span>✨</span>Symptoms</button>
    <button data-act="sheet" data-k="bad"><span>😣</span>Rough day</button>
    <button data-tab="journal"><span>📔</span>Journal</button></div>`;
  const flags = a.flags.length ? `<div class="card"><div class="row spread"><h2 style="margin:0">Worth noting</h2>
       <button class="btn ghost sm" data-tab="insights">See insights</button></div>
       ${a.flags.slice(0, 2).map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('')}</div>` : '';
  const activeMeds = S.meds.filter((m) => m.active);
  const full = !S.fullLog ? '' : `<fieldset ${ro ? 'disabled' : ''}>
    <h3>Flow</h3><div class="chips">${FLOWS.map(([v, l]) => `<button class="chip ${d.flow === v ? 'on' : ''}" data-act="flow" data-v="${v}">${l}</button>`).join('')}</div>
    ${symptomChips(d)}
    <h3>Mood</h3>${scaleHtml(d, 'mood', MOODS)}<h3>Energy</h3>${scaleHtml(d, 'energy', ENERGY)}
    <h3>Lifestyle</h3><div class="grid3">
      <label class="field">Sleep (hrs)<input type="number" inputmode="decimal" step="0.5" min="0" max="24" data-field="sleep_hours" value="${d.sleep_hours ?? ''}"></label>
      <label class="field">Weight (kg)<input type="number" inputmode="decimal" step="0.1" min="0" data-field="weight_kg" value="${d.weight_kg ?? ''}"></label>
      <label class="field">Exercise (min)<input type="number" inputmode="numeric" min="0" data-field="exercise_min" value="${d.exercise_min ?? ''}"></label></div>
    ${activeMeds.length ? `<h3>Medicines taken</h3><div class="chips">${activeMeds.map((m) =>
      `<button class="chip ${d.meds_taken.includes(m.id) ? 'on' : ''}" data-act="med" data-id="${m.id}">${d.meds_taken.includes(m.id) ? '✓ ' : ''}${esc(m.name)}</button>`).join('')}</div>` : ''}
    <label class="field">Notes<textarea data-field="notes" placeholder="Diet, cravings, how you felt, anything else…">${esc(d.notes)}</textarea></label></fieldset>
    ${ro ? '' : `<button class="btn primary block" data-act="save-log">Save</button>
      ${logsByDate()[S.date] ? `<button class="btn ghost block" data-act="clear-log">Clear this day</button>` : ''}`}`;

  return `${cycleRing(a)}${S.date === t ? quick : ''}
  <div class="card">
    <div class="datebar">
      <button class="iconbtn" data-act="date" data-n="-1" aria-label="Previous day">‹</button>
      <div class="label">${S.date === t ? 'Today' : fmtLong(S.date)}${S.date === t ? `<div class="small muted">${fmtLong(t)}</div>` : `<div><button class="btn ghost sm" data-act="date-today">Back to today</button></div>`}</div>
      <button class="iconbtn" data-act="date" data-n="1" ${S.date >= t ? 'disabled' : ''} aria-label="Next day">›</button>
    </div>
    ${S.date !== t && !ro ? `<div style="margin-top:10px">${quick}</div>` : ''}
    <div class="chips" style="margin-top:10px">${bits.length ? bits.map((b) => `<span class="tag">${b}</span>`).join('') : '<span class="muted small">Nothing logged for this day yet.</span>'}</div>
    ${d.notes ? `<p class="small muted" style="margin:8px 0 0">📝 ${esc(d.notes)}</p>` : ''}
    <button class="btn ${S.fullLog ? 'ghost' : ''} block" data-act="toggle-full" style="margin-top:10px">${S.fullLog ? 'Hide full log' : ro ? 'Show full log' : 'Full log (weight, exercise, medicines, notes)'}</button>
    ${full}
  </div>
  ${signalsCard(a, forecasts(S.logs, a.periods, a))}${gardenCard()}${forecastCard(a)}${recapCard()}${flags}`;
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
    const isP = lb[d] && BLEED.has(lb[d].flow);
    cells += S.editPeriods
      ? `<button class="${cls} editing${isP ? ' on' : ''}" data-act="toggle-period" data-d="${d}" ${d > t ? 'disabled' : ''} aria-pressed="${isP}">${+d.slice(8)}${isP ? '<b class="tick">✓</b>' : ''}</button>`
      : `<button class="${cls}" data-act="cal-day" data-d="${d}" ${d > t ? 'disabled' : ''}>${+d.slice(8)}</button>`;
  }
  const hist = [...a.periods].reverse().slice(0, 12).map((p) => {
    const next = a.periods[a.periods.indexOf(p) + 1];
    return `<tr><td>${fmt(p.start, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${plural(p.length, 'day')}</td>
      <td>${next ? plural(diffDays(p.start, next.start), 'day') : '<span class="muted">current</span>'}</td></tr>`;
  }).join('');
  const ro = readOnly();
  const editBar = ro ? '' : S.editPeriods
    ? `<div class="editbar"><div><b>✏️ Editing period days</b><div class="small">Tap days to mark or unmark them as period days. Use ‹ › for other months.</div></div>
        <button class="btn primary sm" data-act="edit-periods">Done</button></div>`
    : `<button class="btn block" data-act="edit-periods" style="margin-bottom:10px">✏️ Edit period days</button>`;
  return `<div class="card">${editBar}
    <div class="datebar">
      <button class="iconbtn" data-act="month" data-n="-1" aria-label="Previous month">‹</button>
      <div class="label">${fmt(first, { month: 'long', year: 'numeric' })}</div>
      <button class="iconbtn" data-act="month" data-n="1" aria-label="Next month">›</button>
    </div>
    <div class="cal" style="margin-top:10px">${cells}</div>
    <div class="legend"><span><i style="background:var(--rose)"></i>Period</span><span><i style="background:var(--spot)"></i>Spotting</span>
      ${['irregular', 'somewhat irregular'].includes(a.regularity) ? '<span><i style="background:var(--window)"></i>Likely window</span>' : '<span><i style="border:2px dashed var(--pred)"></i>Predicted</span>'}
      ${settings().showFertile ? '<span><i style="background:var(--fert)"></i>Est. fertile</span>' : ''}
      <span><i style="background:var(--muted);width:6px;height:6px"></i>Logged</span></div>
    ${S.editPeriods ? '' : '<p class="small muted">Tap a day to view or edit its log.</p>'}
  </div>
  <div class="card"><h2>Period history</h2>
    ${hist ? `<table class="t"><tr><th>Started</th><th>Lasted</th><th>Cycle length</th></tr>${hist}</table>` : '<p class="muted">No periods logged yet.</p>'}
  </div>`;
}

// -------------------------------------------------------------- Journal
// Private writing. Never shared, never in the doctor summary.
const PROMPTS = [
  'How does my body feel today?', 'What drained me, and what gave me energy?', 'What am I proud of today?',
  'What would make tomorrow easier?', 'How did I feel about food today?', 'One thing I want to tell my doctor',
  'What helped my symptoms today?', 'Something small that made me smile',
];

function cycleTag(date) {
  const periods = findPeriods(S.logs), c = cycleDayOf(date, periods);
  if (!c) return '';
  const p = periods[c.index], ph = date <= p.end ? 'period' : phaseOf(date, periods) === 'pre' ? 'week before period' : '';
  return `Cycle day ${c.day}${ph ? ' · ' + ph : ''}`;
}

function journalListHtml() {
  const q = (S.jq || '').trim().toLowerCase();
  const list = S.journal.filter((j) => !q || j.body.toLowerCase().includes(q) || (j.prompt || '').toLowerCase().includes(q));
  if (!list.length) return `<p class="muted small center pad">${q ? 'No entries match that search.' : 'Your entries will appear here.'}</p>`;
  let month = '', html = '';
  for (const j of list) {
    const m = fmt(j.entry_date, { month: 'long', year: 'numeric' });
    if (m !== month) { month = m; html += `<h3>${m}</h3>`; }
    html += `<div class="jentry" data-act="j-edit" data-id="${j.id}" role="button">
      <div class="row spread"><b>${fmt(j.entry_date, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
      <span class="small muted">${j.mood ? MOODS[j.mood - 1][0] + ' ' : ''}${cycleTag(j.entry_date)}</span></div>
      ${j.prompt ? `<div class="small jprompt">${esc(j.prompt)}</div>` : ''}
      <div class="jbody">${esc(j.body.length > 220 ? j.body.slice(0, 220) + '…' : j.body)}</div></div>`;
  }
  return html;
}

// "Last cycle on this day you wrote…": same cycle day, previous cycle.
function lastCycleCard() {
  const periods = findPeriods(S.logs), t = todayStr(), now = cycleDayOf(t, periods);
  if (!now || now.index < 1) return '';
  const prev = periods[now.index - 1], target = addDays(prev.start, now.day - 1);
  const near = S.journal.filter((j) => Math.abs(diffDays(target, j.entry_date)) <= 1 && j.entry_date < periods[now.index].start);
  if (!near.length) return '';
  const j = near[0];
  return `<div class="card memory"><h2>🕰️ Last cycle, around today</h2>
    <p class="small muted" style="margin:0 0 6px">On cycle day ${now.day} last time (${fmt(j.entry_date)}), you wrote:</p>
    ${j.prompt ? `<div class="small jprompt">${esc(j.prompt)}</div>` : ''}<div class="jbody">“${esc(j.body.length > 260 ? j.body.slice(0, 260) + '…' : j.body)}”</div></div>`;
}

function journalComposer() {
  const j = S.jdraft;
  return `<div class="card"><h2>📔 ${j.id ? 'Edit entry' : 'New entry'}</h2>
    <div class="row"><input type="date" class="input" style="margin:0;max-width:170px" data-jfield="entry_date" value="${j.entry_date}" max="${todayStr()}">
      <span class="small muted">${cycleTag(j.entry_date)}</span></div>
    <h3>Need a prompt? <span class="muted" style="text-transform:none;font-weight:400">swipe →</span></h3><div class="chips scroll">${PROMPTS.map((p) => `<button class="chip sm ${j.prompt === p ? 'on' : ''}" data-act="j-prompt" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    <h3>Mood (optional)</h3>${scaleHtml(j, 'mood', MOODS).replaceAll('data-act="scale"', 'data-act="j-mood"')}
    <textarea class="input jtext" data-jfield="body" placeholder="${esc(j.prompt || 'Write anything — this is just for you.')}">${esc(j.body)}</textarea>
    <p class="small muted" style="margin:6px 0">🔒 Only you can ever read your journal, even if you share your tracker.</p>
    <button class="btn primary block" data-act="j-save">Save entry</button>
    ${j.id ? `<button class="btn danger block" style="margin-top:8px" data-act="j-del">Delete entry</button><button class="btn ghost block" data-act="j-new">Cancel editing</button>` : ''}</div>`;
}

function newJournalDraft(date = todayStr()) { return { entry_date: date, body: '', mood: null, prompt: null }; }

function viewJournal() {
  if (readOnly()) return `<div class="card center pad"><h2>🔒 Private</h2><p class="muted">Journals are only ever visible to their owner, even when a tracker is shared.</p></div>`;
  S.jdraft ||= newJournalDraft();
  return `${journalComposer()}${lastCycleCard()}
    <div class="card"><div class="row spread"><h2 style="margin:0">My entries</h2><span class="small muted">${plural(S.journal.length, 'entry').replace('entrys', 'entries')}</span></div>
      <input class="input" id="jsearch" type="search" placeholder="Search your journal…" value="${esc(S.jq || '')}" style="margin:10px 0 4px">
      <div id="jlist">${journalListHtml()}</div></div>`;
}

// ------------------------------------------------------------- Insights
// Every chart mark carries data-tip: tapping it shows the details in the
// info bar at the bottom of the screen (phones have no hover).
const RANGES = [['3m', '3 months', 91], ['6m', '6 months', 183], ['1y', '1 year', 365], ['all', 'All', 100000]];
const rangeSince = () => addDays(todayStr(), -RANGES.find((r) => r[0] === S.range)[2]);

function cycleChart(cycles) {
  const cs = cycles.filter((c) => c.start >= rangeSince()).slice(-12);
  if (!cs.length) return '<p class="muted small">Needs at least 2 logged periods in this time range.</p>';
  const n = symNames(), lb = logsByDate();
  const W = 320, H = 150, pad = 18, max = Math.max(45, ...cs.map((c) => c.length + 5));
  const bw = (W - pad) / cs.length, y = (v) => H - 18 - (v / max) * (H - 36);
  const ref = (v) => `<line x1="${pad}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-dasharray="3 3" opacity=".3"/><text x="0" y="${y(v) + 3}">${v}</text>`;
  const bars = cs.map((c, i) => {
    const x = pad + i * bw + bw * 0.18, w = bw * 0.64, odd = c.length > 35 || c.length < 21;
    const sym = {};
    for (let d = c.start; d <= c.end; d = addDays(d, 1)) Object.entries(lb[d]?.symptoms || {}).forEach(([id, v]) => v && (sym[id] = (sym[id] || 0) + 1));
    const top = Object.entries(sym).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([id, k]) => `${n[id] || '?'} (${k}d)`).join(', ');
    const tip = `${fmt(c.start)} – ${fmt(c.end)}: ${c.length}-day cycle, ${c.periodLength}-day period${odd ? ' · outside the usual 21–35' : ''}${top ? ` · Top symptoms: ${top}` : ''}`;
    return `<g class="tap" data-tip="${esc(tip)}"><rect x="${pad + i * bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>
      <rect class="grow-bar" x="${x}" y="${y(c.length)}" width="${w}" height="${H - 18 - y(c.length)}" rx="3" fill="${odd ? 'var(--warn)' : 'var(--rose)'}"/>
      <text x="${x + w / 2}" y="${y(c.length) - 3}" text-anchor="middle">${c.length}</text>
      <text x="${x + w / 2}" y="${H - 4}" text-anchor="middle">${fmt(c.start, { month: 'short' })}</text></g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cycle lengths">${ref(21)}${ref(35)}${bars}</svg>
    <p class="small muted">Tap a bar for details. Dashed lines mark 21 and 35 days; orange bars fall outside that range.</p>`;
}

// Heatmap: rows = symptoms, columns = day of cycle. Darker = happens more often on that day.
function symptomMap(logs, a) {
  const n = symNames();
  const counts = {};
  logs.forEach((l) => Object.entries(l.symptoms || {}).forEach(([id, v]) => v && n[id] && (counts[id] = (counts[id] || 0) + 1)));
  const ids = Object.entries(counts).sort((p, q) => q[1] - p[1]).slice(0, 7).map(([id]) => id);
  if (!ids.length || a.periods.length < 2) return '<p class="muted small">Log symptoms across at least one full cycle to see when they happen.</p>';
  const m = symptomByCycleDay(logs, a.periods, ids, 45);
  const W = 320, lab = 92, rowH = 22, cw = (W - lab) / m.days, H = ids.length * rowH + 22;
  let cells = `<rect x="${lab}" y="0" width="${cw * Math.min(a.typicalPeriod, m.days)}" height="${ids.length * rowH}" fill="var(--rose)" opacity=".08"/>`;
  m.rows.forEach((r, ri) => {
    const name = n[r.id];
    cells += `<text x="0" y="${ri * rowH + 15}" class="rowlab">${esc(name.length > 15 ? name.slice(0, 14) + '…' : name)}</text>`;
    r.cells.forEach((c) => {
      const share = c.logged ? c.hits / c.logged : 0;
      cells += `<rect class="tap" x="${lab + (c.day - 1) * cw + 0.5}" y="${ri * rowH + 2}" width="${Math.max(1, cw - 1)}" height="${rowH - 4}" rx="2"
        fill="var(--rose)" fill-opacity="${c.hits ? (0.15 + 0.85 * share).toFixed(2) : 0.04}"
        data-tip="${esc(`${name} · cycle day ${c.day}: on ${c.hits} of ${plural(c.logged, 'logged day')}${c.logged ? ` (${Math.round(share * 100)}%)` : ''}`)}"/>`;
    });
  });
  for (let d = 1; d <= m.days; d += 7) cells += `<text x="${lab + (d - 0.5) * cw}" y="${H - 6}" text-anchor="middle">${d}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Symptoms by cycle day">${cells}</svg>
    <p class="small muted">Each row is a symptom, each column a day of the cycle (day 1 = first period day). Darker = more often. The tinted strip is your usual period. Tap a square for the numbers.</p>`;
}

// Mood & energy over time, with period days shaded behind.
function moodChart(logs) {
  const pts = logs.filter((l) => l.mood || l.energy).slice(-90);
  if (pts.length < 3) return '<p class="muted small">Log mood or energy on a few days to see the timeline.</p>';
  const W = 320, H = 140, t0 = pts[0].log_date, span = Math.max(1, diffDays(t0, pts[pts.length - 1].log_date));
  const x = (d) => 10 + (diffDays(t0, d) / span) * (W - 20), y = (v) => 10 + (1 - (v - 1) / 4) * (H - 34);
  const dayW = Math.max(2, (W - 20) / span);
  let g = logs.filter((l) => BLEED.has(l.flow) && l.log_date >= t0).map((l) =>
    `<rect x="${x(l.log_date) - dayW / 2}" y="6" width="${dayW}" height="${H - 26}" fill="var(--rose)" opacity=".12"/>`).join('');
  for (const v of [1, 3, 5]) g += `<line x1="10" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" opacity=".12"/>`;
  // Lines show a 7-day rolling average so the trend is readable; tap any day for its exact values.
  const line = (k, color) => {
    const p = pts.filter((l) => l[k]);
    const sm = p.map((l) => {
      const win = p.filter((q) => diffDays(q.log_date, l.log_date) >= 0 && diffDays(q.log_date, l.log_date) < 7);
      return [l.log_date, win.reduce((x, q) => x + q[k], 0) / win.length];
    });
    return `<polyline points="${sm.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" class="draw"/>`;
  };
  g += line('energy', 'var(--teal)') + line('mood', 'var(--rose)');
  g += pts.map((l) => {
    const tip = `${fmt(l.log_date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${l.mood ? 'mood ' + MOODS[l.mood - 1][1] : ''}${l.mood && l.energy ? ', ' : ''}${l.energy ? 'energy ' + ENERGY[l.energy - 1][1] : ''}${l.sleep_hours != null ? `, slept ${l.sleep_hours}h` : ''}${BLEED.has(l.flow) ? ' · period day' : ''}`;
    return `<rect class="tap" x="${x(l.log_date) - dayW / 2}" y="0" width="${Math.max(dayW, 6)}" height="${H - 20}" fill="transparent" data-tip="${esc(tip)}"/>
      ${l.mood ? `<circle cx="${x(l.log_date)}" cy="${y(l.mood)}" r="1.6" fill="var(--rose)" opacity=".35" pointer-events="none"/>` : ''}`;
  }).join('');
  g += `<text x="10" y="${H - 4}">${fmt(t0)}</text><text x="${W - 10}" y="${H - 4}" text-anchor="end">${fmt(pts[pts.length - 1].log_date)}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Mood and energy timeline">${g}</svg>
    <div class="legend"><span><i style="background:var(--rose)"></i>Mood (7-day avg)</span><span><i style="background:var(--teal)"></i>Energy (7-day avg)</span>
    <span><i style="background:var(--rose);opacity:.25"></i>Period days</span></div>`;
}

function trendChart(points, unit, color) {
  if (points.length < 2) return `<p class="muted small">Log this on at least 2 days to see a trend.</p>`;
  const W = 320, H = 110, vals = points.map((p) => p.v);
  const lo = Math.min(...vals) - 0.5, hi = Math.max(...vals) + 0.5;
  const t0 = points[0].d, span = Math.max(1, diffDays(t0, points[points.length - 1].d));
  const X = (d) => 8 + (diffDays(t0, d) / span) * (W - 16), Y = (v) => 8 + (1 - (v - lo) / (hi - lo)) * (H - 28);
  const ch = vals[vals.length - 1] - vals[0];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img">
    <polyline class="draw" points="${points.map((p) => `${X(p.d).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>
    ${points.map((p) => `<circle class="tap" cx="${X(p.d)}" cy="${Y(p.v)}" r="7" fill="transparent" data-tip="${fmt(p.d, { weekday: 'short', day: 'numeric', month: 'short' })}: ${p.v} ${unit}"/>
      <circle cx="${X(p.d)}" cy="${Y(p.v)}" r="2.2" fill="${color}" pointer-events="none"/>`).join('')}
    <text x="8" y="${H - 4}">${fmt(t0)}</text><text x="${W - 8}" y="${H - 4}" text-anchor="end">${fmt(points[points.length - 1].d)}</text></svg>
    <p class="small muted">Latest ${vals[vals.length - 1]} ${unit} · ${ch > 0 ? '+' : ''}${ch.toFixed(1)} ${unit} over this period. Tap a point for the date.</p>`;
}

function viewInsights() {
  const a = analyse(S.logs, settings());
  const since = rangeSince(), logs = S.logs.filter((l) => l.log_date >= since);
  const st = symptomStats(logs, a.periods), n = symNames();
  const top = Object.entries(st.counts).filter(([id]) => n[id]).sort((x, y) => y[1].days - x[1].days).slice(0, 8);
  const symHtml = top.length ? top.map(([id, c]) => {
    const pct = Math.round((c.days / st.totalDays) * 100);
    const rate = (ph) => (st.phaseTotals[ph] ? c[ph] / st.phaseTotals[ph] : 0);
    let hint = '';
    if (c.days >= 3) {
      if (rate('pre') > 1.5 * rate('other') && rate('pre') >= rate('period')) hint = 'more common in the week before a period';
      else if (rate('period') > 1.5 * rate('other')) hint = 'more common during periods';
    }
    return `<div class="symrow tap" data-tip="${esc(`${n[id]}: ${c.days} of ${st.totalDays} logged days (${pct}%) · during periods ${c.period}, week before ${c.pre}, other days ${c.other}`)}">
      <div class="row spread"><span>${esc(n[id])}</span><span class="small muted">${pct}% of days · usually ${SEV[Math.round(c.sevSum / c.days)]}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>${hint ? `<div class="small muted">${hint}</div>` : ''}</div>`;
  }).join('') : '<p class="muted small">Log symptoms for a few days to see patterns.</p>';

  const avgBy = (k) => {
    const out = {};
    for (const ph of ['period', 'pre', 'other']) {
      const v = logs.filter((l) => l[k] != null && phaseOf(l.log_date, a.periods) === ph).map((l) => +l[k]);
      out[ph] = v.length ? v.reduce((x, y) => x + y, 0) / v.length : null;
    }
    return out;
  };
  const phaseBars = (label, k, maxV, unit = '') => {
    const v = avgBy(k);
    return `<div class="phrow"><div class="small"><b>${label}</b></div>${[['period', 'Period'], ['pre', 'Week before'], ['other', 'Other days']].map(([ph, l]) =>
      `<div class="phcell tap" data-tip="${label} ${l.toLowerCase()}: ${v[ph] == null ? 'no data yet' : v[ph].toFixed(1) + unit}">
        <div class="bar"><i class="${ph}" style="width:${v[ph] == null ? 0 : Math.round((v[ph] / maxV) * 100)}%"></i></div>
        <span class="small muted">${l} ${v[ph] == null ? '–' : v[ph].toFixed(1) + unit}</span></div>`).join('')}</div>`;
  };
  const weights = logs.filter((l) => l.weight_kg != null).map((l) => ({ d: l.log_date, v: Math.round(l.weight_kg * 10) / 10 }));
  const sleeps = logs.filter((l) => l.sleep_hours != null).map((l) => ({ d: l.log_date, v: +l.sleep_hours }));

  return `<div class="chips rangebar">${RANGES.map(([k, l]) => `<button class="chip ${S.range === k ? 'on' : ''}" data-act="range" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="card"><h2>Your cycle</h2><div class="stats">
      <div class="stat"><b>${a.basedOn ? a.typical + 'd' : '–'}</b><span>Typical cycle (median of last ${a.basedOn || 0})</span></div>
      <div class="stat"><b>${a.basedOn ? `${a.shortest}–${a.longest}` : '–'}</b><span>Shortest–longest (days)</span></div>
      <div class="stat"><b>${a.periods.length ? a.typicalPeriod + 'd' : '–'}</b><span>Typical period length</span></div>
      <div class="stat"><b>${a.periods.length}</b><span>Periods logged</span></div></div>
      <div class="flag tap" style="background:var(--rose-soft);color:var(--ink)" data-tip="${esc(regularityTip(a))}">
        <b>${{ regular: '🟢 Regular', 'somewhat irregular': '🟡 Somewhat irregular', irregular: '🟠 Irregular', unknown: '⚪ Still learning' }[a.regularity]}</b>
        ${a.variation != null && a.basedOn >= 3 ? ` · cycles vary by ${a.variation} days · likely range ${a.winLo}–${a.winHi} days` : ' · needs 3 logged cycles'} <span class="muted">ⓘ</span></div>
      <h3>Cycle lengths</h3>${cycleChart(a.cycles)}</div>
    <div class="card"><h2>When symptoms happen</h2>${symptomMap(logs, a)}</div>
    <div class="card"><h2>Mood & energy</h2>${moodChart(logs)}</div>
    <div class="card"><h2>Worth noting</h2>
      ${a.flags.length ? a.flags.map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('') : '<p class="muted">Nothing unusual in the logged cycles.</p>'}
      <p class="small muted">These are patterns in the data to discuss with a doctor, not a diagnosis.</p></div>
    <div class="card"><h2>Most common symptoms</h2><p class="small muted">Share of the ${plural(st.totalDays, 'logged day')} in this range. Tap for the breakdown.</p>${symHtml}</div>
    <div class="card"><h2>By cycle phase</h2>${phaseBars('Mood', 'mood', 5, '/5')}${phaseBars('Energy', 'energy', 5, '/5')}${phaseBars('Sleep', 'sleep_hours', 10, 'h')}</div>
    <div class="card"><h2>Sleep</h2>${trendChart(sleeps.slice(-120), 'h', 'var(--teal)')}</div>
    <div class="card"><h2>Weight</h2>${trendChart(weights.slice(-120), 'kg', 'var(--rose)')}</div>`;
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
    <p>Generated ${fmtLong(todayStr())} from self-tracked data.${(() => {
      const p = myProfile(), age = ageFrom(p.birthday), bits = [];
      if (age != null) bits.push(`Age ${age}`);
      if (p.pcod && p.pcod !== 'private') bits.push(`PCOD/PCOS: ${{ diagnosed: 'diagnosed', suspected: 'suspected / being checked', no: 'not diagnosed' }[p.pcod]}`);
      if (p.height_cm) bits.push(`Height ${p.height_cm} cm`);
      return bits.length ? '<br>' + bits.join(' · ') : '';
    })()}</p>
    <h2>Cycle overview</h2>
    <p>Last period started: <b>${a.lastStart ? fmtLong(a.lastStart) : '—'}</b>${a.lastStart ? ` (cycle day ${a.cycleDay})` : ''}<br>
    Typical cycle: <b>${a.basedOn ? a.typical + ' days' : '—'}</b> (median of last ${a.basedOn}), range ${a.basedOn ? `${a.shortest}–${a.longest}` : '—'} days<br>
    Typical period length: <b>${a.periods.length ? a.typicalPeriod + ' days' : '—'}</b><br>
    Regularity: <b>${a.regularity}</b>${a.variation != null && a.basedOn >= 3 ? ` (cycle length varies by ${a.variation} days across the last ${a.basedOn} cycles)` : ''}</p>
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
  return `<div class="card"><div class="row" style="gap:12px;margin-bottom:6px"><div class="bigavatar">${esc((firstName()[0] || '🙂').toUpperCase())}</div>
        <div><h2 style="margin:0">My profile</h2><div class="small muted">${esc(S.profile.display_name || 'No name yet')}${ageFrom(myProfile().birthday) != null ? ' · ' + ageFrom(myProfile().birthday) : ''}${S.me?.email ? ' · ' + esc(S.me.email) : ''}</div></div></div>
      <form data-form="profile">${profileFields(false)}<button class="btn primary block">Save profile</button></form></div>

    <div class="card"><h2>Cycle & display</h2>
      <div class="grid2"><label class="field">Usual cycle (days)<input type="number" min="15" max="90" data-set="defaultCycle" value="${s.defaultCycle || 28}"></label>
      <label class="field">Usual period (days)<input type="number" min="1" max="15" data-set="defaultPeriod" value="${s.defaultPeriod || 5}"></label></div>
      <p class="small muted">Only used until 2 periods are logged; after that the app learns from your own data.</p>
      <label class="field">Colour theme<select data-set="theme">${[['rose', 'Rose'], ['lavender', 'Lavender'], ['sage', 'Sage'], ['midnight', 'Midnight (dark)']].map(([k, l]) =>
        `<option value="${k}" ${(s.theme || 'rose') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="switch"><span>Show estimated fertile window<br><span class="small muted">Ovulation is harder to predict with PCOD, so this is a rough guess.</span></span>
        <input type="checkbox" data-set="showFertile" ${s.showFertile ? 'checked' : ''}></label>
      <button class="btn primary block" data-act="save-profile">Save</button></div>

    <div class="card"><h2>My symptom list</h2>
      <p class="small muted">Rename, regroup, hide (untick) or delete. Changes save automatically.</p>
      ${symRows}
      <div class="sym-edit" style="grid-template-columns:1fr 120px auto">
        <input class="input" id="newSym" placeholder="Add a symptom…">
        <select class="input" id="newSymCat">${CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select>
        <button class="btn sm primary" data-act="sym-add">Add</button></div></div>

    <div class="card"><h2>Sharing</h2>
      ${cloud ? `<p class="small muted">Your tracker is private. Add someone's email to let them <b>view</b> (never edit) it once they sign in to BerryBloom with that email. Remove them any time.</p>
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
    <p class="small muted center">BerryBloom is open source · <a href="https://github.com/Ehaan15/berrybloom" id="srcLink" target="_blank" rel="noopener">view the code</a></p>`;
}

const PRIVACY = `<h2>Privacy & disclaimer</h2>
  <p><b>Not medical advice.</b> BerryBloom helps you record and notice patterns. Predictions are estimates, especially with PCOD (Polycystic Ovarian Disease), where cycles can be irregular. It cannot diagnose anything or be used as contraception. Talk to a doctor about any concerns.</p>
  <p><b>This device only:</b> your data stays in this browser on this phone. Clearing browser data deletes it, so export backups.</p>
  <p><b>With an account:</b> data is stored in the app's database (Supabase) and protected so only you can read it, plus anyone whose email you add under Sharing (view only). The app has no ads and no analytics, and data is never sold.</p>
  <p><b>Your control:</b> export everything any time, stop sharing any time, and "Delete my account" permanently erases your account and all its data.</p>
  <button class="btn block" data-act="close">Close</button>`;

// ---------------------------------------------------------- Auth screens
function renderWelcome() {
  $('#tabs').hidden = true; $('#gear').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card hero"><div class="big" style="font-size:30px">BerryBloom 🍓</div>
    <div class="sub">Track your cycle, symptoms and everything PCOD — your way.</div></div>
    <div class="card"><button class="btn primary block" data-act="choose-cloud">${inviteOnly ? 'Sign in' : 'Sign in / create account'}</button>
    <p class="small muted center">${inviteOnly ? 'Invite-only. Syncs across devices; you can share view-only access.' : 'Syncs across devices; you can share view-only access.'}</p>
    <button class="btn block" data-act="choose-local">Use on this device only</button>
    <p class="small muted center">No account. Data never leaves this phone.</p>
    <button class="btn ghost block" data-act="privacy">Privacy & disclaimer</button></div></div>`;
}

function renderAuth(msg = '') {
  $('#tabs').hidden = true; $('#gear').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card"><h2>Sign in to BerryBloom</h2>
    ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
    <form data-form="auth"><label class="field">Email<input type="email" name="email" required autocomplete="email"></label>
    <label class="field">Password<input type="password" name="password" required minlength="8" autocomplete="current-password"></label>
    <button class="btn primary block" name="mode" value="in">Sign in</button>
    ${inviteOnly ? '' : '<button class="btn block" style="margin-top:8px" name="mode" value="up">Create account</button>'}
    <button class="btn ghost block" name="mode" value="reset" formnovalidate>Forgot password?</button></form>
    ${inviteOnly ? '<p class="small muted center">BerryBloom is invite-only. Ask the person who sent you this app for an invite email.</p>' : ''}
    <button class="btn ghost block" data-act="choose-local">Use on this device only instead</button></div></div>`;
}

// Shown after tapping an invite or password-reset email link.
function renderSetPassword(msg = '') {
  $('#tabs').hidden = true; $('#gear').hidden = true;
  $('#view').innerHTML = `<div class="auth"><div class="card"><h2>Choose your password</h2>
    <p class="small muted">Signed in as ${esc(S.me.email)}. Pick a password for next time.</p>
    ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
    <form data-form="setpw"><label class="field">New password (8+ characters)<input type="password" name="pw" required minlength="8" autocomplete="new-password"></label>
    <label class="field">Type it again<input type="password" name="pw2" required minlength="8" autocomplete="new-password"></label>
    <button class="btn primary block">Save password</button></form></div></div>`;
}

// ----------------------------------------------------------- UI helpers
function openModal(html) { $('#sheet').innerHTML = html; $('#modal').hidden = false; }
function closeModal() {
  if (S.sheet && S.dirty) setDraft(S.date); // closing a quick-log panel without saving discards it
  S.sheet = null; $('#modal').hidden = true; $('#sheet').innerHTML = '';
}
function openSheet(kind) { S.sheet = kind; openModal(sheetHtml(kind)); }
function showTip(text) { const t = $('#tip'); t.textContent = text; t.hidden = false; }
function hideTip() { $('#tip').hidden = true; }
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
  const before = myRewards();
  if (emptyLog(d)) await store.deleteLog(d.log_date); else await store.saveLog(d);
  S.logs = await store.getLogs(S.owner);
  S.dirty = false;
  return celebrate(before, myRewards());
}
function switchDate(date) {
  if (S.dirty && !confirm('You have unsaved changes for this day. Leave without saving?')) return;
  setDraft(date); render();
}

// -------------------------------------------------------------- events
document.addEventListener('click', (e) => {
  if (e.target.id === 'modal') return closeModal();
  const tipEl = e.target.closest('[data-tip]');
  if (tipEl && !tipEl.dataset.act) return showTip(tipEl.dataset.tip);
  if (!e.target.closest('#tip')) hideTip();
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
    sheet: () => openSheet(el.dataset.k),
    'sheet-cancel': closeModal,
    'sheet-save': () => guard(async () => { const won = await saveDraft(); S.sheet = null; closeModal(); if (!won) toast('Saved ✓'); render(); }),
    collection: () => openModal(collectionHtml()),
    'j-prompt': () => { S.jdraft.prompt = S.jdraft.prompt === el.dataset.p ? null : el.dataset.p; render(); $('.jtext')?.focus(); },
    'j-mood': () => { const v = +el.dataset.v; S.jdraft.mood = S.jdraft.mood === v ? null : v; render(); },
    'j-edit': () => { S.jdraft = structuredClone(S.journal.find((x) => x.id === el.dataset.id)); render(); window.scrollTo(0, 0); },
    'j-new': () => { S.jdraft = newJournalDraft(); render(); },
    'j-save': () => guard(async () => {
      const j = S.jdraft;
      if (!j.body.trim()) return toast('Write something first ✍️');
      const before = myRewards();
      await store.saveJournal({ id: j.id || newId(), entry_date: j.entry_date, body: j.body.trim(), mood: j.mood || null, prompt: j.prompt || null });
      S.journal = await store.listJournal(); S.jdraft = newJournalDraft();
      if (!celebrate(before, myRewards())) toast('Saved ✓');
      render();
    }),
    'j-del': () => guard(async () => {
      if (!confirm('Delete this journal entry? This cannot be undone.')) return;
      await store.deleteJournal(S.jdraft.id); S.journal = await store.listJournal(); S.jdraft = newJournalDraft(); toast('Deleted'); render();
    }),
    'bad-save': () => guard(async () => {
      const note = $('#badNote').value.trim();
      d.mood = 1;
      d.notes = ['😣 Rough day' + (note ? ': ' + note : ''), d.notes].filter(Boolean).join('\n');
      const won = await saveDraft(); S.sheet = null; closeModal(); if (!won) toast('Logged. Take it easy today 💗'); render();
    }),
    'ring-day': () => { if (S.dirty && !confirm('Leave without saving changes?')) return; setDraft(el.dataset.d); S.fullLog = true; render(); },
    'toggle-full': () => { S.fullLog = !S.fullLog; render(); },
    'all-syms': () => { S.allSyms = !S.allSyms; render(); },
    range: () => { S.range = el.dataset.v; render(); },
    'save-log': () => guard(async () => { const won = await saveDraft(); S.fullLog = false; if (!won) toast('Saved ✓'); render(); window.scrollTo(0, 0); }),
    'clear-log': () => guard(async () => {
      if (!confirm('Clear everything logged for this day?')) return;
      await store.deleteLog(S.date); S.logs = await store.getLogs(S.owner); setDraft(S.date); toast('Cleared'); render();
    }),

    month: () => {
      const [y, m] = S.month.split('-').map(Number), dt = new Date(Date.UTC(y, m - 1 + +el.dataset.n, 1));
      S.month = dt.toISOString().slice(0, 7); render();
    },
    'edit-periods-open': () => { S.editPeriods = true; S.tab = 'calendar'; S.month = (analyse(S.logs, settings()).lastStart || todayStr()).slice(0, 7); render(); window.scrollTo(0, 0); },
    'edit-periods': () => {
      S.editPeriods = !S.editPeriods;
      if (!S.editPeriods) toast('Cycle updated ✓ Predictions recalculated');
      render();
    },
    'toggle-period': () => guard(async () => {
      const d = el.dataset.d, old = logsByDate()[d];
      const log = { log_date: d, symptoms: {}, meds_taken: [], notes: '', mood: null, energy: null, sleep_hours: null, weight_kg: null, exercise_min: null, ...(old || {}) };
      delete log.user_id; delete log.updated_at;
      log.flow = BLEED.has(log.flow) ? null : (old?.flow === 'spotting' ? 'light' : 'medium');
      if (emptyLog(log)) await store.deleteLog(d); else await store.saveLog(log);
      S.logs = await store.getLogs(S.owner); setDraft(S.date); render();
    }),
    'cal-day': () => { if (S.dirty && !confirm('Leave without saving changes?')) return; setDraft(el.dataset.d); S.fullLog = true; S.tab = 'today'; render(); window.scrollTo(0, 0); },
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
      S.profile.settings = { ...settings(), defaultCycle: num(get('defaultCycle').value) || 28,
        defaultPeriod: num(get('defaultPeriod').value) || 5, showFertile: get('showFertile').checked, theme: get('theme').value };
      await store.saveProfile({ display_name: S.profile.display_name, settings: S.profile.settings });
      toast('Saved ✓'); render();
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
        symptoms: S.symptoms, logs: S.logs, meds: S.meds, records: S.records, journal: S.journal }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `berrybloom-backup-${todayStr()}.json`; a.click();
    },
    signout: () => guard(async () => { await store.signOut(); setMode(null); location.reload(); }),
    'delete-account': () => guard(async () => {
      const cloud = store.mode === 'cloud';
      const word = prompt(`This permanently deletes ${cloud ? 'your account and ' : ''}all your BerryBloom data. It cannot be undone.\n\nType DELETE to confirm.`);
      if (word !== 'DELETE') return;
      await store.deleteAccount(); setMode(null); location.reload();
    }),
    'view-mine': () => guard(async () => { S.owner = S.me.id; await loadAll(); }),
  };
  actions[act]?.();
});

document.addEventListener('input', (e) => {
  if (e.target.dataset.jfield && S.jdraft) {
    S.jdraft[e.target.dataset.jfield] = e.target.value;
    if (e.target.dataset.jfield === 'entry_date') render();
    return;
  }
  if (e.target.id === 'jsearch') { S.jq = e.target.value; $('#jlist').innerHTML = journalListHtml(); return; }
  const f = e.target.dataset.field;
  if (f && S.draft) { S.draft[f] = f === 'notes' ? e.target.value : num(e.target.value); S.dirty = true; }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'goals') { t.closest('.chip').classList.toggle('on', t.checked); return; }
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
  if (t.dataset.set === 'theme') document.documentElement.dataset.theme = t.value;
  if (t.dataset.change === 'viewing') return guard(async () => { S.owner = t.value; S.tab = 'today'; await loadAll(); });
  if (t.dataset.change === 'import') {
    return guard(async () => {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== 'bloom') throw new Error('Not a BerryBloom backup file'); // id kept as 'bloom' so older backups still import
      if (!confirm(`Import ${data.logs.length} days, ${data.symptoms.length} symptoms, ${data.meds.length} medicines and ${data.records.length} records? Days already logged will be replaced by the backup.`)) return;
      const strip = ({ user_id, created_at, updated_at, ...r }) => r;
      for (const s of data.symptoms) await store.saveSymptom(strip(s));
      for (const m of data.meds) await store.saveMed(strip(m));
      for (const r of data.records) await store.saveRecord(strip(r));
      for (const l of data.logs) await store.saveLog(strip(l));
      for (const j of data.journal || []) await store.saveJournal(strip(j));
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
  if (form.dataset.form === 'profile') {
    return guard(async () => {
      const name = (fd.display_name || '').trim();
      if (!name) return toast('Please add your name');
      const profile = { birthday: fd.birthday || null, pcod: fd.pcod || null, height_cm: num(fd.height_cm),
        goals: [...form.querySelectorAll('input[name="goals"]:checked')].map((x) => x.value) };
      S.profile.display_name = name;
      S.profile.settings = { ...settings(), profile, onboarded: true };
      await store.saveProfile({ display_name: name, settings: S.profile.settings });
      toast(form.dataset.first ? `Nice to meet you, ${name.split(/\s+/)[0]} 🌸` : 'Profile saved ✓');
      S.tab = form.dataset.first ? 'today' : S.tab; render(); window.scrollTo(0, 0);
    });
  }
  if (form.dataset.form === 'firstperiod') {
    return guard(async () => {
      const len = Math.max(1, Math.min(15, +fd.len || 5)), t = todayStr();
      for (let i = 0; i < len; i++) {
        const d = addDays(fd.start, i);
        if (d > t) break;
        const old = logsByDate()[d] || { symptoms: {}, meds_taken: [] };
        await store.saveLog({ ...old, log_date: d, flow: old.flow && BLEED.has(old.flow) ? old.flow : 'medium' });
      }
      S.logs = await store.getLogs(S.owner); setDraft(S.date);
      toast('Your wheel is ready 🌸 Adjust any day by tapping it'); render();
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
