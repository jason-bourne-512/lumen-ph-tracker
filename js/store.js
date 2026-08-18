/**
 * store.js — persistence.
 *
 * Everything lives in localStorage under a single key. There is no server, no
 * account, and no network call anywhere in this app: reproductive health data
 * is about as sensitive as personal data gets, and the safest place for it is
 * the user's own device. Export/import exists so the user can move or back up
 * their data deliberately rather than having it synced somewhere by default.
 */

const KEY = 'lumen.v1';
const SCHEMA_VERSION = 1;

export const GOALS = {
  conceive: 'Trying to conceive',
  avoid: 'Avoiding pregnancy',
  health: 'General cycle health',
};

function defaultState() {
  return {
    version: SCHEMA_VERSION,
    profile: {
      name: '',
      goal: 'health',
      cycleLen: 28,
      periodLen: 5,
      lutealLen: 14,
      onboarded: false,
      createdAt: new Date().toISOString(),
    },
    // [{ start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' | null }] sorted by start
    periods: [],
    // { 'YYYY-MM-DD': { ph, time, mucus[], symptoms[], context[], notes } }
    logs: {},
    settings: {
      remindTest: true,
      remindFertile: true,
      remindAlerts: true,
      remindPeriod: false,
    },
  };
}

let state = defaultState();
let available = true;
const listeners = new Set();

/* ------------------------------------------------------------- lifecycle */

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = migrate(parsed);
    }
  } catch (err) {
    // Private browsing, disabled storage, or corrupt JSON. The app still runs,
    // it just cannot persist — surfaced to the user rather than failing quietly.
    console.warn('Lumen: storage unavailable, running in memory only.', err);
    available = false;
  }
  return state;
}

function migrate(data) {
  if (!data || typeof data !== 'object') return defaultState();
  const base = defaultState();
  // Future schema bumps get their transforms here, keyed off data.version.
  return {
    ...base,
    ...data,
    version: SCHEMA_VERSION,
    profile: { ...base.profile, ...(data.profile || {}) },
    settings: { ...base.settings, ...(data.settings || {}) },
    periods: Array.isArray(data.periods) ? data.periods : [],
    logs: data.logs && typeof data.logs === 'object' ? data.logs : {},
  };
}

function persist() {
  if (!available) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Lumen: could not save.', err);
    available = false;
  }
}

export function isStorageAvailable() {
  return available;
}

export function get() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function commit() {
  persist();
  listeners.forEach(fn => fn(state));
}

/* --------------------------------------------------------------- mutators */

export function setProfile(patch) {
  state.profile = { ...state.profile, ...patch };
  commit();
}

export function setSetting(key, value) {
  state.settings[key] = value;
  commit();
}

/** Add a period start, keeping the list sorted and de-duplicated. */
export function addPeriodStart(iso) {
  if (state.periods.some(p => p.start === iso)) return;
  state.periods.push({ start: iso, end: null });
  state.periods.sort((a, b) => a.start.localeCompare(b.start));
  commit();
}

export function setPeriodEnd(startISO, endISO) {
  const p = state.periods.find(x => x.start === startISO);
  if (p) {
    p.end = endISO;
    commit();
  }
}

export function removePeriod(startISO) {
  state.periods = state.periods.filter(p => p.start !== startISO);
  commit();
}

/** Merge a log entry for a date. Passing null for a field clears it. */
export function saveLog(iso, entry) {
  const existing = state.logs[iso] || {};
  const merged = { ...existing, ...entry, updatedAt: new Date().toISOString() };
  Object.keys(merged).forEach(k => {
    if (merged[k] === null || merged[k] === undefined) delete merged[k];
  });
  state.logs[iso] = merged;
  commit();
}

export function deleteLog(iso) {
  delete state.logs[iso];
  commit();
}

/** Every date the user has explicitly recorded as a bleeding day. */
export function periodDaySet() {
  const set = new Set();
  for (const p of state.periods) {
    if (!p.start) continue;
    const start = p.start;
    const end = p.end || p.start;
    let cur = start;
    let guard = 0;
    while (cur <= end && guard++ < 20) {
      set.add(cur);
      const d = new Date(cur + 'T12:00:00');
      d.setDate(d.getDate() + 1);
      cur = d.toISOString().slice(0, 10);
    }
  }
  return set;
}

/* ------------------------------------------------------------ import/export */

export function exportJSON() {
  return JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2);
}

export function importJSON(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('Not a Lumen backup file.');
  if (!parsed.profile && !parsed.logs && !parsed.periods) {
    throw new Error('This file does not look like a Lumen backup.');
  }
  state = migrate(parsed);
  commit();
  return state;
}

export function clearAll() {
  state = defaultState();
  try {
    localStorage.removeItem(KEY);
  } catch (_) { /* already unavailable */ }
  commit();
}
