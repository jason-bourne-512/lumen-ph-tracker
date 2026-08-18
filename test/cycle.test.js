import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseDate, toISO, addDays, daysBetween,
  observedCycleLengths, averageCycleLength, averagePeriodLength,
  cycleVariation, isIrregular,
  cycleStartFor, cycleDay, ovulationFor, phaseFor, PHASE,
  fertilityFor, nextPeriodStart, nextFertileWindow,
  interpretPH, expectedRange, elevatedStreak, baselinePH,
} from '../js/cycle.js';

/* A tidy 28-day history: period starts every 28 days, 5-day bleeds. */
const periods = [
  { start: '2026-05-01', end: '2026-05-05' },
  { start: '2026-05-29', end: '2026-06-02' },
  { start: '2026-06-26', end: '2026-06-30' },
  { start: '2026-07-24', end: '2026-07-28' },
];
const AVG = 28, LUTEAL = 14, PLEN = 5;
const periodDays = new Set();
for (const p of periods) {
  let d = p.start;
  while (d <= p.end) { periodDays.add(d); d = addDays(d, 1); }
}

/* ------------------------------------------------------------------ dates */

test('ISO parsing survives timezones without shifting a day', () => {
  for (const iso of ['2026-01-01', '2026-03-08', '2026-08-18', '2026-11-01', '2026-12-31']) {
    assert.equal(toISO(parseDate(iso)), iso);
  }
});

test('daysBetween and addDays are inverses across a month boundary', () => {
  assert.equal(daysBetween('2026-07-30', '2026-08-02'), 3);
  assert.equal(addDays('2026-07-30', 3), '2026-08-02');
  assert.equal(daysBetween('2026-08-02', '2026-07-30'), -3);
});

test('daysBetween is stable across a DST transition', () => {
  // US DST starts 2026-03-08; a naive UTC diff can return 29.958 days here.
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 30);
});

/* ------------------------------------------------------------- statistics */

test('observed cycle lengths come from gaps between period starts', () => {
  assert.deepEqual(observedCycleLengths(periods), [28, 28, 28]);
});

test('implausible gaps are discarded rather than averaged in', () => {
  const messy = [{ start: '2026-01-01' }, { start: '2026-01-03' }, { start: '2026-01-31' }];
  assert.deepEqual(observedCycleLengths(messy), [28]); // the 2-day gap is dropped
});

test('averageCycleLength falls back until there is history', () => {
  assert.equal(averageCycleLength([], 30), 30);
  assert.equal(averageCycleLength([{ start: '2026-05-01' }], 30), 30);
  assert.equal(averageCycleLength(periods, 30), 28); // real data wins over the estimate
});

test('averageCycleLength rounds a mixed history', () => {
  const mixed = [
    { start: '2026-01-01' }, { start: '2026-01-28' }, // 27
    { start: '2026-02-27' },                          // 30
  ];
  assert.equal(averageCycleLength(mixed, 28), 29);    // (27+30)/2 = 28.5 -> 29
});

test('averagePeriodLength uses logged end dates', () => {
  assert.equal(averagePeriodLength(periods, 9), 5);
  assert.equal(averagePeriodLength([{ start: '2026-05-01', end: null }], 9), 9);
});

test('variation and irregularity reflect spread', () => {
  assert.equal(cycleVariation(periods), 0);
  assert.equal(isIrregular(periods), false);

  const irregular = [
    { start: '2026-01-01' }, { start: '2026-01-23' }, // 22
    { start: '2026-02-27' }, { start: '2026-03-27' }, // 35, 28
  ];
  assert.equal(isIrregular(irregular), true);
  assert.equal(cycleVariation(irregular), 7);         // (35-22)/2 = 6.5 -> 7
});

/* --------------------------------------------------------- cycle position */

test('cycleStartFor picks the most recent period start', () => {
  assert.equal(cycleStartFor('2026-07-25', periods), '2026-07-24');
  assert.equal(cycleStartFor('2026-06-25', periods), '2026-05-29');
  assert.equal(cycleStartFor('2026-04-01', periods), null); // before all history
});

test('cycle day counts from 1 on the first day of bleeding', () => {
  assert.equal(cycleDay('2026-07-24', periods, AVG), 1);
  assert.equal(cycleDay('2026-07-28', periods, AVG), 5);
  assert.equal(cycleDay('2026-08-06', periods, AVG), 14);
});

test('cycle day wraps into predicted future cycles', () => {
  // 2026-08-21 is 28 days after the last logged start, so a new cycle begins.
  assert.equal(cycleDay('2026-08-21', periods, AVG), 1);
  assert.equal(cycleDay('2026-09-03', periods, AVG), 14);
});

test('ovulation is counted back from the next period, not forward', () => {
  // Last start 2026-07-24, 28-day cycle, 14-day luteal -> ovulation 2026-08-07.
  assert.equal(ovulationFor('2026-07-25', periods, AVG, LUTEAL), '2026-08-07');
  // A longer cycle pushes ovulation later while the luteal phase stays put.
  assert.equal(ovulationFor('2026-07-25', periods, 35, LUTEAL), '2026-08-14');
});

test('phases run period -> follicular -> fertile -> ovulation -> luteal', () => {
  const ph = iso => phaseFor(iso, periods, AVG, LUTEAL, PLEN, periodDays);
  assert.equal(ph('2026-07-24'), PHASE.MENSTRUAL);   // day 1
  assert.equal(ph('2026-07-28'), PHASE.MENSTRUAL);   // day 5, logged bleed
  assert.equal(ph('2026-07-30'), PHASE.FOLLICULAR);  // day 7
  assert.equal(ph('2026-08-03'), PHASE.FERTILE);     // ovulation − 4
  assert.equal(ph('2026-08-06'), PHASE.FERTILE);     // ovulation − 1
  assert.equal(ph('2026-08-07'), PHASE.OVULATION);
  assert.equal(ph('2026-08-08'), PHASE.LUTEAL);
  assert.equal(ph('2026-08-20'), PHASE.LUTEAL);      // day 28
});

test('the fertile window is six days long and ends on ovulation day', () => {
  const days = [];
  for (let i = 0; i < 28; i++) {
    const iso = addDays('2026-07-24', i);
    const p = phaseFor(iso, periods, AVG, LUTEAL, PLEN, periodDays);
    if (p === PHASE.FERTILE || p === PHASE.OVULATION) days.push(iso);
  }
  assert.equal(days.length, 6);
  assert.equal(days[0], '2026-08-02');
  assert.equal(days[5], '2026-08-07');
});

/* ------------------------------------------------------------- fertility  */

test('conception odds peak the day before ovulation, not on it', () => {
  const dayBefore = fertilityFor('2026-08-06', periods, AVG, LUTEAL);
  const ovDay = fertilityFor('2026-08-07', periods, AVG, LUTEAL);
  assert.equal(dayBefore, 30);
  assert.equal(ovDay, 22);
  assert.ok(dayBefore > ovDay, 'day −1 should exceed ovulation day');
});

test('fertility is zero outside the six-day window', () => {
  assert.equal(fertilityFor('2026-08-01', periods, AVG, LUTEAL), 0); // −6
  assert.equal(fertilityFor('2026-08-08', periods, AVG, LUTEAL), 0); // +1
});

test('next period and next fertile window are in the future', () => {
  const np = nextPeriodStart(periods, AVG);
  assert.ok(daysBetween(new Date().toISOString().slice(0, 10), np) > 0);

  const fw = nextFertileWindow(periods, AVG, LUTEAL);
  assert.ok(fw);
  assert.equal(daysBetween(fw.start, fw.ovulation), 5);
  assert.equal(fw.end, fw.ovulation);
});

/* ------------------------------------------------------------------ pH   */

test('the same pH is read differently depending on phase', () => {
  assert.equal(interpretPH(5.4, PHASE.LUTEAL).level, 'alert');
  assert.equal(interpretPH(5.4, PHASE.FERTILE).level, 'ok');
  assert.equal(interpretPH(5.4, PHASE.MENSTRUAL).level, 'ok');
});

test('the healthy acidic range is ok in every non-bleeding phase', () => {
  for (const p of [PHASE.FOLLICULAR, PHASE.LUTEAL, PHASE.FERTILE, PHASE.OVULATION]) {
    assert.equal(interpretPH(4.2, p).level, 'ok', `4.2 should be ok in ${p}`);
  }
});

test('off-window elevation escalates as it climbs', () => {
  assert.equal(interpretPH(4.5, PHASE.LUTEAL).level, 'ok');
  assert.equal(interpretPH(4.8, PHASE.LUTEAL).level, 'watch');
  assert.equal(interpretPH(5.2, PHASE.LUTEAL).level, 'alert');
});

test('interpretPH rejects non-numbers instead of guessing', () => {
  assert.equal(interpretPH(undefined, PHASE.LUTEAL), null);
  assert.equal(interpretPH(NaN, PHASE.LUTEAL), null);
});

test('expected ranges widen for bleeding and fertile phases', () => {
  assert.equal(expectedRange(PHASE.LUTEAL), '3.8 – 4.5');
  assert.equal(expectedRange(PHASE.MENSTRUAL), '4.5 – 6.5');
  assert.equal(expectedRange(PHASE.OVULATION), '3.8 – 6.5');
});

test('elevatedStreak counts consecutive off-window highs and stops at a normal day', () => {
  const logs = {
    '2026-08-12': { ph: 5.2 },
    '2026-08-13': { ph: 5.4 },
    '2026-08-14': { ph: 5.1 },
  };
  assert.equal(elevatedStreak(logs, periods, AVG, LUTEAL, PLEN, periodDays), 3);

  logs['2026-08-14'] = { ph: 4.2 };
  assert.equal(elevatedStreak(logs, periods, AVG, LUTEAL, PLEN, periodDays), 0);
});

test('elevatedStreak ignores the fertile window entirely', () => {
  const logs = {
    '2026-08-05': { ph: 5.6 }, // fertile — expected
    '2026-08-06': { ph: 5.8 }, // fertile — expected
  };
  assert.equal(elevatedStreak(logs, periods, AVG, LUTEAL, PLEN, periodDays), 0);
});

test('baseline pH is the median of follicular readings only', () => {
  const logs = {
    '2026-07-29': { ph: 4.2 },  // follicular
    '2026-07-30': { ph: 4.4 },  // follicular
    '2026-07-31': { ph: 4.0 },  // follicular
    '2026-08-06': { ph: 6.0 },  // fertile — must not drag the baseline up
    '2026-07-25': { ph: 6.4 },  // menstrual — likewise
  };
  assert.equal(baselinePH(logs, periods, AVG, LUTEAL, PLEN, periodDays), 4.2);
  assert.equal(baselinePH({}, periods, AVG, LUTEAL, PLEN, periodDays), null);
});
