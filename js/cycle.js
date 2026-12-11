// Cycle maths. Pure functions only (no screen or storage code), so they
// can be unit-tested in Node.js. Dates are 'YYYY-MM-DD' strings.

export const BLEED = new Set(['light', 'medium', 'heavy']);

const DAY = 86400000;
export const toUTC = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY); // b - a
export const addDays = (d, n) => new Date(toUTC(d) + n * DAY).toISOString().slice(0, 10);
export const todayStr = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sd = (xs) => {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
};

/**
 * Group bleeding days into periods. Light/medium/heavy flow counts as
 * bleeding; spotting does not start a period. Gaps of up to 2 days
 * inside a period are allowed (e.g. a light day you forgot to log).
 * Returns [{ start, end, length }] sorted oldest → newest.
 */
export function findPeriods(logs, maxGap = 2) {
  const days = logs.filter((l) => BLEED.has(l.flow)).map((l) => l.log_date).sort();
  const periods = [];
  for (const d of days) {
    const last = periods[periods.length - 1];
    if (last && diffDays(last.end, d) <= maxGap + 1) last.end = d;
    else periods.push({ start: d, end: d });
  }
  periods.forEach((p) => (p.length = diffDays(p.start, p.end) + 1));
  return periods;
}

/** Cycles = time from one period start to the next. */
export function findCycles(periods) {
  const cycles = [];
  for (let i = 1; i < periods.length; i++) {
    cycles.push({
      start: periods[i - 1].start,
      end: addDays(periods[i].start, -1),
      length: diffDays(periods[i - 1].start, periods[i].start),
      periodLength: periods[i - 1].length,
    });
  }
  return cycles;
}

/**
 * Overall statistics, prediction and flags.
 * Uses the MEDIAN of the last 6 cycles, which is less thrown off by one
 * unusually long cycle (common with PCOD) than an average would be.
 */
export function analyse(logs, settings = {}, today = todayStr()) {
  const periods = findPeriods(logs);
  const cycles = findCycles(periods);
  const recent = cycles.slice(-6).map((c) => c.length);
  const defaultCycle = Number(settings.defaultCycle) || 28;
  const defaultPeriod = Number(settings.defaultPeriod) || 5;
  const luteal = Number(settings.lutealDays) || 14;

  const typical = recent.length ? Math.round(median(recent)) : defaultCycle;
  const spread = recent.length >= 2 ? Math.max(2, Math.round(sd(recent))) : 4;
  const typicalPeriod = periods.length ? Math.round(median(periods.slice(-6).map((p) => p.length))) : defaultPeriod;

  // PCOD-aware: cycles can swing a lot, so besides the median we keep a
  // "likely window" from her own range of recent cycle lengths (roughly the
  // middle 60% of them), and a regularity label from how much they vary.
  const sorted = [...recent].sort((x, y) => x - y);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))];
  const winLo0 = sorted.length >= 2 ? Math.min(typical, pick(0.2)) : typical - 4;
  const winHi0 = sorted.length >= 2 ? Math.max(typical, pick(0.8)) : typical + 4;
  const variation = sorted.length >= 2 ? sorted[sorted.length - 1] - sorted[0] : null;
  const regularity = variation == null || sorted.length < 3 ? 'unknown' : variation <= 7 ? 'regular' : variation <= 14 ? 'somewhat irregular' : 'irregular';
  // Don't be falsely precise: irregular cycles get at least a week-wide window.
  let winLo = winLo0, winHi = winHi0;
  const minWidth = regularity === 'irregular' ? 9 : regularity === 'somewhat irregular' ? 7 : 4;
  for (let k = 0; winHi - winLo < minWidth; k++) k % 2 ? winLo-- : winHi++;

  const last = periods[periods.length - 1] || null;
  const res = {
    regularity, variation, winLo, winHi, windowStart: null, windowEnd: null, inWindow: false, pastWindow: 0,
    periods, cycles, typical, spread, typicalPeriod,
    basedOn: recent.length,
    shortest: recent.length ? Math.min(...recent) : null,
    longest: recent.length ? Math.max(...recent) : null,
    lastStart: last ? last.start : null,
    cycleDay: null, nextStart: null, daysUntil: null, late: 0,
    inPeriod: false, fertile: null, flags: [],
  };
  if (!last) return res;

  res.cycleDay = diffDays(last.start, today) + 1;
  res.inPeriod = today >= last.start && today <= last.end;
  res.nextStart = addDays(last.start, typical);
  res.daysUntil = diffDays(today, res.nextStart);
  if (res.daysUntil < 0) res.late = -res.daysUntil;
  res.windowStart = addDays(last.start, winLo);
  res.windowEnd = addDays(last.start, winHi);
  res.inWindow = !res.inPeriod && today >= res.windowStart && today <= res.windowEnd;
  res.pastWindow = Math.max(0, diffDays(res.windowEnd, today));
  const ov = addDays(res.nextStart, -luteal);
  res.fertile = { start: addDays(ov, -5), end: addDays(ov, 1), ovulation: ov };

  // ---- Flags: patterns worth mentioning to a doctor (not a diagnosis) ----
  const f = res.flags;
  const longOnes = cycles.slice(-6).filter((c) => c.length > 35);
  const shortOnes = cycles.slice(-6).filter((c) => c.length < 21);
  if (res.cycleDay > 90 && !res.inPeriod)
    f.push({ level: 'high', text: `No period logged for ${res.cycleDay - 1} days (over 3 months).` });
  if (longOnes.length)
    f.push({ level: 'mid', text: `${longOnes.length} of the last ${Math.min(6, cycles.length)} cycles were longer than 35 days.` });
  if (shortOnes.length)
    f.push({ level: 'mid', text: `${shortOnes.length} recent cycle(s) were shorter than 21 days.` });
  if (recent.length >= 3 && res.longest - res.shortest > 9)
    f.push({ level: 'mid', text: `Cycle length varies by ${res.longest - res.shortest} days (irregular is usually > 7–9 days).` });
  const longPeriods = periods.slice(-6).filter((p) => p.length > 7);
  if (longPeriods.length)
    f.push({ level: 'mid', text: `${longPeriods.length} recent period(s) lasted more than 7 days.` });
  const heavyDays = logs.filter((l) => l.flow === 'heavy' && diffDays(l.log_date, today) <= 180).length;
  if (heavyDays >= 10)
    f.push({ level: 'mid', text: `${heavyDays} heavy-flow days in the last 6 months.` });
  return res;
}

/** Status of a given date for the calendar. */
export function dayStatus(date, a, logsByDate, showFertile) {
  const log = logsByDate[date];
  if (log && BLEED.has(log.flow)) return 'period';
  if (log && log.flow === 'spotting') return 'spotting';
  const irregular = a.regularity === 'irregular' || a.regularity === 'somewhat irregular';
  if (irregular && a.windowStart && date >= a.windowStart && date <= a.windowEnd && date > todayStr()) return 'window';
  if (!irregular && a.nextStart && date >= a.nextStart && date < addDays(a.nextStart, a.typicalPeriod) && date > todayStr())
    return 'predicted';
  if (showFertile && a.fertile && date >= a.fertile.start && date <= a.fertile.end && date >= todayStr())
    return 'fertile';
  return '';
}

/**
 * Which part of the cycle a logged day fell in:
 *   'period'  – a bleeding day
 *   'pre'     – the 7 days before the next period started (completed cycles only)
 *   'other'   – everything else
 */
export function phaseOf(date, periods) {
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (date >= p.start && date <= p.end) return 'period';
    if (date < p.start && diffDays(date, p.start) <= 7) return 'pre';
  }
  return 'other';
}

/** How often each symptom appears, overall and by phase. */
export function symptomStats(logs, periods) {
  const counts = {}, phaseTotals = { period: 0, pre: 0, other: 0 };
  for (const l of logs) {
    const ph = phaseOf(l.log_date, periods);
    phaseTotals[ph]++;
    for (const [id, sev] of Object.entries(l.symptoms || {})) {
      if (!sev) continue;
      const c = (counts[id] ??= { days: 0, sevSum: 0, period: 0, pre: 0, other: 0 });
      c.days++; c.sevSum += sev; c[ph]++;
    }
  }
  return { counts, phaseTotals, totalDays: logs.length };
}

// ======================= Turning raw logs into information =======================

/** Which cycle a date belongs to and which day of it (1 = first period day). */
export function cycleDayOf(date, periods) {
  for (let i = periods.length - 1; i >= 0; i--) {
    if (date >= periods[i].start) return { day: diffDays(periods[i].start, date) + 1, index: i };
  }
  return null;
}

/**
 * Symptom map by cycle day: for each symptom, on what share of logged days
 * at cycle day N was it present? Answers "when in my cycle does acne show up?"
 * Returns { days, rows: [{ id, cells: [{ day, hits, logged }] }] }.
 */
export function symptomByCycleDay(logs, periods, ids, maxDay = 40) {
  const logged = Array(maxDay + 1).fill(0);
  const hits = Object.fromEntries(ids.map((id) => [id, Array(maxDay + 1).fill(0)]));
  for (const l of logs) {
    const c = cycleDayOf(l.log_date, periods);
    if (!c || c.day > maxDay) continue;
    logged[c.day]++;
    for (const id of ids) if (l.symptoms?.[id]) hits[id][c.day]++;
  }
  let days = maxDay;
  while (days > 1 && !logged[days]) days--;
  return {
    days,
    rows: ids.map((id) => ({ id, cells: Array.from({ length: days }, (_, i) => ({ day: i + 1, hits: hits[id][i + 1], logged: logged[i + 1] })) })),
  };
}

/**
 * Flare forecasts. For each symptom, look at completed cycles: did it show up
 * in the 10 days before the next period, or during the period? If it did in at
 * least half of the cycles (and at least 2), predict it for the coming cycle.
 */
export function forecasts(logs, periods, a, today = todayStr()) {
  if (!a.nextStart || periods.length < 3) return [];
  const recent = periods.slice(-7);
  const byDate = Object.fromEntries(logs.map((l) => [l.log_date, l]));
  const ids = new Set(logs.flatMap((l) => Object.keys(l.symptoms || {})));
  const out = [];
  for (const id of ids) {
    const perDay = Array(11).fill(0); // cycles where it appeared exactly k days before the period
    let periodHits = 0;
    for (let i = 1; i < recent.length; i++) {
      const start = recent[i].start;
      for (let k = 1; k <= 10; k++) if (byDate[addDays(start, -k)]?.symptoms?.[id]) perDay[k]++;
      let hit = false;
      for (let d = recent[i - 1].start; d <= recent[i - 1].end; d = addDays(d, 1)) if (byDate[d]?.symptoms?.[id]) hit = true;
      if (hit) periodHits++;
    }
    const n = recent.length - 1;
    // Onset = the earliest day-before-period on which it shows up in at least half the cycles.
    // Requiring consistency stops one random early day from skewing the forecast.
    let lead = 0;
    for (let k = 10; k >= 1; k--) if (perDay[k] >= 2 && perDay[k] / n >= 0.5) { lead = k; break; }
    if (lead) {
      out.push({ id, kind: 'pre', lead, date: addDays(a.nextStart, -lead), share: Math.max(...perDay.slice(1, lead + 1)) / n });
    } else if (periodHits >= 2 && periodHits / n >= 0.5) {
      out.push({ id, kind: 'period', lead: 0, date: a.nextStart, share: periodHits / n });
    }
  }
  return out.filter((f) => f.date >= today || a.late).sort((x, y) => x.date.localeCompare(y.date) || y.share - x.share);
}

/** Symptoms she logs most in the last 90 days (for "usual symptoms first"). */
export function usualSymptoms(logs, today = todayStr(), n = 8) {
  const since = addDays(today, -90), c = {};
  for (const l of logs) if (l.log_date >= since) for (const [id, v] of Object.entries(l.symptoms || {})) if (v) c[id] = (c[id] || 0) + 1;
  return Object.entries(c).sort((x, y) => y[1] - x[1]).slice(0, n).map(([id]) => id);
}

/** This week vs last week. */
export function weekRecap(logs, today = todayStr()) {
  const win = (from, to) => logs.filter((l) => l.log_date > from && l.log_date <= to);
  const sum = (ls) => {
    const sym = {};
    ls.forEach((l) => Object.entries(l.symptoms || {}).forEach(([id, v]) => v && (sym[id] = (sym[id] || 0) + 1)));
    const moods = ls.filter((l) => l.mood).map((l) => l.mood);
    const sleeps = ls.filter((l) => l.sleep_hours != null).map((l) => +l.sleep_hours);
    const avg = (xs) => (xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : null);
    return { days: ls.length, rough: ls.filter((l) => l.mood && l.mood <= 2).length, sym, mood: avg(moods), sleep: avg(sleeps),
      exercise: ls.reduce((p, l) => p + (+l.exercise_min || 0), 0) };
  };
  return { now: sum(win(addDays(today, -7), today)), prev: sum(win(addDays(today, -14), addDays(today, -7))) };
}

/**
 * Rewards for logging (never for symptoms, weight or anything about her body):
 *   🌹 rose      – every day with something logged
 *   💐 bouquet   – every 10 roses
 *   🧸 teddy     – every 7 days in a row
 *   🌸 blossom   – every cycle logged on at least 80% of its days
 *   🍓 berry     – every journal entry
 * A day counts if she logged OR journaled. Missing a day only resets the
 * streak; nothing collected is ever lost.
 */
// A day only earns a rose if it was logged ON that day (or the next day, in
// case she forgets at night). Filling in older days — like the period days
// entered on the setup screen — saves the data but earns nothing.
// Rows without a timestamp (very old local data) still count.
export const localDateOf = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function loggedOnTime(date, ts) {
  if (!ts) return true;
  const lag = diffDays(date, localDateOf(ts));
  return lag >= 0 && lag <= 1;
}

export function rewards(logs, periods, today = todayStr(), journal = []) {
  const onTime = [
    ...logs.filter((l) => loggedOnTime(l.log_date, l.created_at || l.updated_at)).map((l) => l.log_date),
    ...journal.filter((j) => loggedOnTime(j.entry_date, j.created_at)).map((j) => j.entry_date),
  ];
  const dates = [...new Set(onTime)].filter((d) => d <= today).sort();
  let teddies = 0, run = 0, best = 0, prev = null;
  for (const d of dates) {
    run = prev && diffDays(prev, d) === 1 ? run + 1 : 1;
    if (run % 7 === 0) teddies++;
    best = Math.max(best, run); prev = d;
  }
  const streak = prev && diffDays(prev, today) <= 1 ? run : 0;
  const set = new Set(dates);
  let blossoms = 0;
  for (const c of findCycles(periods)) {
    let k = 0;
    for (let d = c.start; d <= c.end; d = addDays(d, 1)) if (set.has(d)) k++;
    if (k / c.length >= 0.8) blossoms++;
  }
  const roses = dates.length;
  return { roses, bouquets: Math.floor(roses / 10), teddies, blossoms, berries: journal.filter((j) => j.entry_date <= today).length, streak, best,
    loggedToday: set.has(today), toTeddy: 7 - (streak % 7), toBouquet: 10 - (roses % 10) };
}

/**
 * Body signals (PCOD-friendly prediction). Calendar maths alone struggles with
 * irregular cycles, so we also watch for her own usual pre-period signs. If
 * symptoms that usually come before her period showed up in the last 3 days,
 * her period has historically followed within about `lead` days.
 */
export function bodySignals(logs, fs, a, today = todayStr()) {
  if (!a.lastStart || a.inPeriod || a.cycleDay < 12) return null;
  const pre = fs.filter((f) => f.kind === 'pre');
  if (!pre.length) return null;
  const byDate = Object.fromEntries(logs.map((l) => [l.log_date, l]));
  const seen = pre.filter((f) => [0, 1, 2].some((k) => byDate[addDays(today, -k)]?.symptoms?.[f.id]));
  if (!seen.length || (seen.length < 2 && seen[0].share < 0.75)) return null;
  const maxLead = Math.max(...seen.map((f) => f.lead));
  return { ids: seen.map((f) => f.id), from: addDays(today, 1), to: addDays(today, maxLead), maxLead };
}
