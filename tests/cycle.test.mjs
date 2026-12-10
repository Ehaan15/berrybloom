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
