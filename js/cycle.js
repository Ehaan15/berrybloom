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

  const last = periods[periods.length - 1] || null;
  const res = {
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
  if (a.nextStart && date >= a.nextStart && date < addDays(a.nextStart, a.typicalPeriod) && date > todayStr())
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
