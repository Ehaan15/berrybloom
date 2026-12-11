// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { findPeriods, findCycles, analyse, phaseOf, addDays } from '../js/cycle.js';

const period = (start, n, flow = 'medium') => Array.from({ length: n }, (_, i) => ({ log_date: addDays(start, i), flow }));

test('groups bleeding days into periods, allowing small gaps', () => {
  const logs = [...period('2026-01-01', 3), { log_date: '2026-01-06', flow: 'light' }, ...period('2026-02-05', 4)];
  const p = findPeriods(logs);
  assert.equal(p.length, 2);
  assert.deepEqual([p[0].start, p[0].end, p[0].length], ['2026-01-01', '2026-01-06', 6]);
});

test('spotting alone does not start a period', () => {
  assert.equal(findPeriods([{ log_date: '2026-01-01', flow: 'spotting' }]).length, 0);
});

test('cycle lengths, median prediction and PCOD-style flags', () => {
  const starts = ['2026-01-01', '2026-02-10', '2026-03-12', '2026-05-01', '2026-06-01'];
  const logs = starts.flatMap((s) => period(s, 5));
  const a = analyse(logs, {}, '2026-06-20');
  assert.deepEqual(findCycles(findPeriods(logs)).map((c) => c.length), [40, 30, 50, 31]);
  assert.equal(a.typical, 36);                      // median of 30,31,40,50 = 35.5 → 36
  assert.equal(a.cycleDay, 20);
  assert.equal(a.nextStart, '2026-07-07');
  assert.ok(a.flags.some((f) => f.text.includes('longer than 35')));
  assert.ok(a.flags.some((f) => f.text.includes('varies by 20')));
});

test('late period and 90-day absence flags', () => {
  const a = analyse(period('2026-01-01', 5), {}, '2026-04-15');
  assert.ok(a.late > 0);
  assert.equal(a.flags[0].level, 'high');
});

test('phase classification', () => {
  const p = findPeriods([...period('2026-01-01', 5), ...period('2026-01-31', 5)]);
  assert.equal(phaseOf('2026-01-02', p), 'period');
  assert.equal(phaseOf('2026-01-27', p), 'pre');
  assert.equal(phaseOf('2026-01-15', p), 'other');
});

import { symptomByCycleDay, forecasts, usualSymptoms, weekRecap, cycleDayOf } from '../js/cycle.js';

test('cycle day, symptom map and flare forecast', () => {
  const starts = ['2026-01-01', '2026-01-31', '2026-03-02', '2026-04-01'];
  const logs = starts.flatMap((s) => period(s, 4));
  // Acne 3 days before each of the last three periods
  for (const s of starts.slice(1)) logs.push({ log_date: addDays(s, -3), flow: 'none', symptoms: { acne: 2 } });
  const p = findPeriods(logs);
  assert.deepEqual(cycleDayOf('2026-02-02', p), { day: 3, index: 1 });
  const map = symptomByCycleDay(logs, p, ['acne']);
  assert.equal(map.rows[0].cells[27].hits, 3);          // day 28 of a 30-day cycle
  const a = analyse(logs, {}, '2026-04-10');
  const f = forecasts(logs, p, a, '2026-04-10');
  assert.equal(f[0].id, 'acne'); assert.equal(f[0].lead, 3); assert.equal(f[0].date, addDays(a.nextStart, -3));
});

test('usual symptoms and weekly recap', () => {
  const logs = [{ log_date: '2026-12-08', mood: 2, symptoms: { a: 1, b: 1 } }, { log_date: '2026-12-09', mood: 4, symptoms: { a: 2 } },
    { log_date: '2026-12-01', mood: 3, symptoms: { b: 1 } }];
  assert.deepEqual(usualSymptoms(logs, '2026-12-10'), ['a', 'b']);
  const r = weekRecap(logs, '2026-12-10');
  assert.equal(r.now.days, 2); assert.equal(r.now.rough, 1); assert.equal(r.prev.days, 1); assert.equal(r.now.sym.a, 2);
});

import { rewards } from '../js/cycle.js';
test('rewards: roses, bouquets, teddies, streaks, blossoms', () => {
  const logs = Array.from({ length: 15 }, (_, i) => ({ log_date: addDays('2026-12-01', i), flow: 'none' }));
  logs.push({ log_date: '2026-11-20', flow: 'none' });            // an older, separate day
  const r = rewards(logs, [], '2026-12-15');
  assert.equal(r.roses, 16); assert.equal(r.bouquets, 1); assert.equal(r.teddies, 2);
  assert.equal(r.streak, 15); assert.equal(r.toTeddy, 6); assert.equal(r.loggedToday, true);
  assert.equal(rewards(logs, [], '2026-12-20').streak, 0);        // gap resets the streak…
  assert.equal(rewards(logs, [], '2026-12-20').teddies, 2);       // …but keeps everything collected
  const full = [...period('2026-01-01', 5), ...Array.from({ length: 25 }, (_, i) => ({ log_date: addDays('2026-01-06', i), flow: 'none' })), ...period('2026-01-31', 5)];
  assert.equal(rewards(full, findPeriods(full), '2026-02-05').blossoms, 1);
});

test('journal entries count as active days and earn berries', () => {
  const logs = [{ log_date: '2026-12-01', flow: 'none' }];
  const journal = [{ entry_date: '2026-12-02', body: 'a' }, { entry_date: '2026-12-02', body: 'b' }, { entry_date: '2026-12-03', body: 'c' }];
  const r = rewards(logs, [], '2026-12-03', journal);
  assert.equal(r.roses, 3); assert.equal(r.berries, 3); assert.equal(r.streak, 3);
});

import { bodySignals } from '../js/cycle.js';
test('PCOD-aware window, regularity and body signals', () => {
  const starts = ['2026-01-01', '2026-02-10', '2026-03-12', '2026-05-01', '2026-06-01'];   // 40, 30, 50, 31
  const logs = starts.flatMap((s) => period(s, 5));
  const a = analyse(logs, {}, '2026-06-20');
  assert.equal(a.regularity, 'irregular');                 // varies by 20 days
  assert.ok(a.winLo <= a.typical && a.winHi >= a.typical);
  assert.equal(a.windowStart, addDays('2026-06-01', a.winLo));
  // Regular cycles → narrow window
  const reg = ['2026-01-01', '2026-01-29', '2026-02-27', '2026-03-27', '2026-04-24'].flatMap((s) => period(s, 5));
  assert.equal(analyse(reg, {}, '2026-05-01').regularity, 'regular');
  // Body signals: acne 3 days before each period → seen today → period expected within 3 days
  const l2 = [...reg];
  for (const s of ['2026-01-29', '2026-02-27', '2026-03-27', '2026-04-24']) l2.push({ log_date: addDays(s, -3), flow: 'none', symptoms: { acne: 1 } });
  l2.push({ log_date: '2026-05-19', flow: 'none', symptoms: { acne: 2 } });
  const a2 = analyse(l2, {}, '2026-05-19');
  const sig = bodySignals(l2, forecasts(l2, a2.periods, a2, '2026-05-19'), a2, '2026-05-19');
  assert.deepEqual(sig.ids, ['acne']); assert.equal(sig.to, '2026-05-22');
});

test('roses only for days logged on the day (or the next day)', () => {
  const logs = [
    { log_date: '2026-11-30', flow: 'medium', created_at: '2026-12-10T20:00:00' },   // back-filled → no rose
    { log_date: '2026-12-09', flow: 'none', created_at: '2026-12-10T08:00:00' },     // next morning → rose
    { log_date: '2026-12-10', flow: 'none', created_at: '2026-12-10T21:00:00' },     // same day → rose
  ];
  const r = rewards(logs, [], '2026-12-10');
  assert.equal(r.roses, 2); assert.equal(r.streak, 2); assert.equal(r.loggedToday, true);
});
