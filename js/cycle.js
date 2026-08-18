/**
 * cycle.js — pure cycle + pH math.
 *
 * No DOM, no storage, no side effects. Everything here is a pure function of
 * its inputs so it can be unit-tested in isolation (see test/cycle.test.js).
 *
 * Dates are handled as 'YYYY-MM-DD' strings throughout the app and parsed to
 * local-noon Date objects internally, which avoids the classic UTC/DST
 * off-by-one where `new Date('2026-08-18')` lands on Aug 17 in the Americas.
 */

export const MS_DAY = 86400000;

/* ------------------------------------------------------------------ dates */

/** 'YYYY-MM-DD' -> Date at local noon. */
export function parseDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

/** Date -> 'YYYY-MM-DD' in local time. */
export function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today as 'YYYY-MM-DD' in the user's local timezone. */
export function todayISO() {
  return toISO(new Date());
}

/** Whole days from a to b (both ISO). Positive when b is later. */
export function daysBetween(aISO, bISO) {
  return Math.round((parseDate(bISO) - parseDate(aISO)) / MS_DAY);
}

/** Shift an ISO date by n days. */
export function addDays(iso, n) {
  const d = parseDate(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function formatDate(iso, opts = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return parseDate(iso).toLocaleDateString(undefined, opts);
}

/* ------------------------------------------------------- cycle statistics */

/**
 * Observed cycle lengths, in order, from the gaps between period start dates.
 * Gaps outside 15–60 days are dropped as data-entry noise rather than being
 * allowed to poison the average.
 */
export function observedCycleLengths(periods) {
  const starts = periods.map(p => p.start).sort();
  const out = [];
  for (let i = 1; i < starts.length; i++) {
    const gap = daysBetween(starts[i - 1], starts[i]);
    if (gap >= 15 && gap <= 60) out.push(gap);
  }
  return out;
}

/**
 * Average cycle length: mean of the last `window` observed cycles, rounded.
 * Falls back to the user's stated value until enough history exists.
 */
export function averageCycleLength(periods, fallback = 28, window = 6) {
  const lens = observedCycleLengths(periods).slice(-window);
  if (!lens.length) return fallback;
  return Math.round(lens.reduce((a, b) => a + b, 0) / lens.length);
}

/** Average recorded period length, or the stated fallback. */
export function averagePeriodLength(periods, fallback = 5, window = 6) {
  const lens = periods
    .filter(p => p.end)
    .slice(-window)
    .map(p => daysBetween(p.start, p.end) + 1)
    .filter(n => n >= 1 && n <= 14);
  if (!lens.length) return fallback;
  return Math.round(lens.reduce((a, b) => a + b, 0) / lens.length);
}

/** Half the spread of recent cycles, as a ± day figure. 0 when regular. */
export function cycleVariation(periods, window = 6) {
  const lens = observedCycleLengths(periods).slice(-window);
  if (lens.length < 2) return 0;
  return Math.round((Math.max(...lens) - Math.min(...lens)) / 2);
}

/** True when recent cycles vary by 8+ days, the common clinical threshold. */
export function isIrregular(periods, window = 6) {
  const lens = observedCycleLengths(periods).slice(-window);
  if (lens.length < 3) return false;
  return Math.max(...lens) - Math.min(...lens) >= 8;
}

/* --------------------------------------------------------- cycle position */

/**
 * The period start that begins the cycle containing `iso`.
 * Returns null when the date precedes all recorded history.
 */
export function cycleStartFor(iso, periods) {
  const starts = periods.map(p => p.start).sort();
  let found = null;
  for (const s of starts) {
    if (daysBetween(s, iso) >= 0) found = s;
    else break;
  }
  return found;
}

/**
 * Cycle day for a date (1-indexed). For dates after the last recorded period
 * this keeps counting forward, and for future dates beyond one predicted
 * cycle it wraps using the average length.
 */
export function cycleDay(iso, periods, avgLen) {
  const start = cycleStartFor(iso, periods);
  if (!start) return null;
  const diff = daysBetween(start, iso);
  // Later starts already handled by cycleStartFor; only future wrap remains.
  return (diff % avgLen) + 1;
}

/**
 * Predicted ovulation date for the cycle containing `iso`.
 * Ovulation is estimated as (cycle length − luteal phase length) days in,
 * because the luteal phase is the more stable half of the cycle.
 */
export function ovulationFor(iso, periods, avgLen, luteal) {
  const start = cycleStartFor(iso, periods);
  if (!start) return null;
  const diff = daysBetween(start, iso);
  const cyclesForward = Math.floor(diff / avgLen);
  const thisStart = addDays(start, cyclesForward * avgLen);
  return addDays(thisStart, avgLen - luteal);
}

export const PHASE = {
  MENSTRUAL: 'menstrual',
  FOLLICULAR: 'follicular',
  FERTILE: 'fertile',
  OVULATION: 'ovulation',
  LUTEAL: 'luteal',
};

export const PHASE_LABEL = {
  menstrual: 'Period',
  follicular: 'Follicular',
  fertile: 'Fertile window',
  ovulation: 'Ovulation',
  luteal: 'Luteal',
};

/**
 * Which phase a date falls in.
 * `actualPeriodDays` is the set of dates the user explicitly logged as bleeding,
 * which takes precedence over the predicted period length.
 */
export function phaseFor(iso, periods, avgLen, luteal, periodLen, actualPeriodDays) {
  const cd = cycleDay(iso, periods, avgLen);
  if (cd === null) return null;

  if (actualPeriodDays && actualPeriodDays.has(iso)) return PHASE.MENSTRUAL;
  if (cd <= periodLen && !isFutureBeyondLogged(iso, periods)) return PHASE.MENSTRUAL;
  if (cd <= periodLen) return PHASE.MENSTRUAL; // predicted period

  const ov = ovulationFor(iso, periods, avgLen, luteal);
  if (ov) {
    const off = daysBetween(ov, iso);
    if (off === 0) return PHASE.OVULATION;
    if (off >= -5 && off < 0) return PHASE.FERTILE;
    if (off < -5) return PHASE.FOLLICULAR;
    return PHASE.LUTEAL;
  }
  return cd < avgLen - luteal ? PHASE.FOLLICULAR : PHASE.LUTEAL;
}

function isFutureBeyondLogged(iso, periods) {
  const last = periods.map(p => p.start).sort().pop();
  return last ? daysBetween(last, iso) >= 0 && daysBetween(todayISO(), iso) > 0 : false;
}

/** True when the date is later than today. */
export function isFuture(iso) {
  return daysBetween(todayISO(), iso) > 0;
}

/* -------------------------------------------------------- fertility odds  */

/**
 * Approximate probability of conception from a single act of intercourse on a
 * given day relative to ovulation (day 0). These are the widely cited
 * day-specific estimates from prospective fertility studies; peak falls the
 * day *before* ovulation, not on it. Rounded, and intentionally presented as
 * estimates rather than guarantees.
 */
export const FERTILITY_BY_OFFSET = {
  '-5': 4, '-4': 8, '-3': 15, '-2': 25, '-1': 30, '0': 22,
};

export function fertilityFor(iso, periods, avgLen, luteal) {
  const ov = ovulationFor(iso, periods, avgLen, luteal);
  if (!ov) return 0;
  return FERTILITY_BY_OFFSET[String(daysBetween(ov, iso))] ?? 0;
}

/** Next predicted period start strictly after today. */
export function nextPeriodStart(periods, avgLen) {
  const starts = periods.map(p => p.start).sort();
  if (!starts.length) return null;
  let d = starts[starts.length - 1];
  const today = todayISO();
  let guard = 0;
  while (daysBetween(today, d) <= 0 && guard++ < 200) d = addDays(d, avgLen);
  return d;
}

/** Next fertile window [start, end] beginning today or later. */
export function nextFertileWindow(periods, avgLen, luteal) {
  const today = todayISO();
  let probe = today;
  for (let i = 0; i < 400; i++) {
    const ov = ovulationFor(probe, periods, avgLen, luteal);
    if (ov && daysBetween(today, ov) >= 0) {
      return { start: addDays(ov, -5), end: ov, ovulation: ov };
    }
    probe = addDays(probe, 1);
  }
  return null;
}

/* --------------------------------------------------------------- pH logic */

/**
 * Interpret a pH reading in the context of the cycle phase it was taken in.
 *
 * The whole premise: a flat "normal is under 4.5" rule produces false alarms
 * during menstruation and the fertile window, when an elevated reading is
 * physiologically expected. Reference ranges below reflect standard clinical
 * teaching for reproductive-age adults.
 *
 * Returns { level, tone, label, note } where level is ok | watch | alert.
 */
export function interpretPH(ph, phase) {
  if (typeof ph !== 'number' || Number.isNaN(ph)) return null;

  if (phase === PHASE.MENSTRUAL) {
    if (ph <= 6.5) {
      return {
        level: 'ok', tone: 'rose', label: 'Menstrual range',
        note: 'Menstrual blood is close to neutral (about pH 7.4), so readings run high on flow days. Expected.',
      };
    }
    return {
      level: 'watch', tone: 'amber', label: 'Higher than usual',
      note: 'Above the usual menstrual range. Retest once flow ends — that is a much cleaner baseline.',
    };
  }

  if (phase === PHASE.FERTILE || phase === PHASE.OVULATION) {
    if (ph <= 4.5) {
      return {
        level: 'ok', tone: 'mint', label: 'Optimal',
        note: 'Still in the healthy acidic range. Not everyone shows a large pH swing at ovulation — cross-check cervical mucus.',
      };
    }
    if (ph <= 6.5) {
      return {
        level: 'ok', tone: 'lilac', label: 'Ovulatory shift',
        note: 'A mid-cycle rise is expected. Alkaline cervical mucus buffers vaginal acidity so sperm can survive. Nothing to act on.',
      };
    }
    return {
      level: 'watch', tone: 'amber', label: 'Very alkaline',
      note: 'Higher than the usual fertile-window range. Semen and some lubricants push readings up — retest at least 12 hours after sex.',
    };
  }

  // Follicular and luteal: the phases where the strict reference range applies.
  if (ph < 3.8) {
    return {
      level: 'watch', tone: 'amber', label: 'Below baseline',
      note: 'More acidic than the typical range. Rarely a concern by itself, but worth noting if it persists alongside symptoms.',
    };
  }
  if (ph <= 4.5) {
    return {
      level: 'ok', tone: 'mint', label: 'Optimal',
      note: 'Within the healthy acidic range of 3.8–4.5. Your protective lactobacilli are doing their job.',
    };
  }
  if (ph <= 5.0) {
    return {
      level: 'watch', tone: 'amber', label: 'Slightly elevated',
      note: 'Above 4.5 outside your fertile window. One reading is not a pattern — retest tomorrow before drawing conclusions.',
    };
  }
  return {
    level: 'alert', tone: 'amber', label: 'Elevated',
    note: 'Above 4.5 outside your fertile window. Sustained for several days, especially with unusual discharge or odour, this is worth a clinician\'s review — it is a common marker of bacterial vaginosis.',
  };
}

/** Expected pH range for a phase, for display. */
export function expectedRange(phase) {
  switch (phase) {
    case PHASE.MENSTRUAL: return '4.5 – 6.5';
    case PHASE.FERTILE:
    case PHASE.OVULATION: return '3.8 – 6.5';
    default: return '3.8 – 4.5';
  }
}

/**
 * Scan recent readings for a run of elevated off-window results.
 * Three consecutive days above 4.5 outside menstruation and the fertile
 * window is the threshold this app surfaces as "worth a conversation".
 */
export function elevatedStreak(logs, periods, avgLen, luteal, periodLen, actualPeriodDays) {
  const dates = Object.keys(logs).filter(d => typeof logs[d].ph === 'number').sort().reverse();
  let streak = 0;
  for (const d of dates) {
    const phase = phaseFor(d, periods, avgLen, luteal, periodLen, actualPeriodDays);
    if (phase === PHASE.MENSTRUAL || phase === PHASE.FERTILE || phase === PHASE.OVULATION) break;
    if (logs[d].ph > 4.5) streak++;
    else break;
  }
  return streak;
}

/** Median pH across follicular-phase readings — the user's personal baseline. */
export function baselinePH(logs, periods, avgLen, luteal, periodLen, actualPeriodDays) {
  const vals = Object.keys(logs)
    .filter(d => typeof logs[d].ph === 'number')
    .filter(d => phaseFor(d, periods, avgLen, luteal, periodLen, actualPeriodDays) === PHASE.FOLLICULAR)
    .map(d => logs[d].ph)
    .sort((a, b) => a - b);
  if (!vals.length) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
}
