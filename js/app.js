/**
 * app.js — view rendering and event wiring.
 *
 * Deliberately framework-free: this is a small app that must run offline from
 * a static host with no build step, and plain ES modules do that in ~1000
 * lines without shipping a runtime.
 */

import * as store from './store.js';
import { GOALS } from './store.js';
import { renderChart } from './chart.js';
import {
  todayISO, toISO, parseDate, addDays, daysBetween, formatDate,
  averageCycleLength, averagePeriodLength, cycleVariation, isIrregular,
  observedCycleLengths, cycleDay, ovulationFor, phaseFor, PHASE, PHASE_LABEL,
  fertilityFor, nextPeriodStart, nextFertileWindow, interpretPH, expectedRange,
  elevatedStreak, baselinePH, isFuture,
} from './cycle.js';

const APP_VERSION = '1.0.0';
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

const TONE_BG = { mint: 'var(--mint-soft)', lilac: 'var(--lilac-soft)', rose: 'var(--rose-100)', amber: 'var(--amber-soft)', grey: '#F2ECF0' };
const TONE_FG = { mint: 'var(--mint)', lilac: 'var(--lilac-deep)', rose: 'var(--rose-700)', amber: 'var(--amber)', grey: 'var(--ink-3)' };

let calMonth = null;      // first of the displayed month, as ISO
let selectedDay = null;   // ISO
let sheetDraft = null;    // in-progress log entry

/* ===================================================== derived state ===== */

function derive() {
  const s = store.get();
  const avgLen = averageCycleLength(s.periods, s.profile.cycleLen);
  const perLen = averagePeriodLength(s.periods, s.profile.periodLen);
  const luteal = Math.min(s.profile.lutealLen, avgLen - 5);
  const periodDays = store.periodDaySet();
  return { s, avgLen, perLen, luteal, periodDays };
}

function phaseOf(iso) {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  return phaseFor(iso, s.periods, avgLen, luteal, perLen, periodDays);
}

function chipFor(tone, label) {
  return `<span class="chip ${tone}"><i></i> ${escapeHTML(label)}</span>`;
}

function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ========================================================== navigation === */

function go(tab) {
  $$('.view').forEach(v => v.classList.remove('active'));
  $('#v-' + tab).classList.add('active');
  $$('#tabbar button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  $('#viewport').scrollTop = 0;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2400);
}

function openSheet(id) {
  $('#scrim').classList.add('on');
  $('#' + id).classList.add('on');
}
function closeSheets() {
  $('#scrim').classList.remove('on');
  $$('.sheet').forEach(s => s.classList.remove('on'));
}

/* ========================================================== onboarding === */

let obState = { date: '', cycleLen: 28, periodLen: 5, goal: 'health', name: '' };
let obStep = 0;

function initOnboarding() {
  $('#onboarding').classList.remove('hidden');
  const today = todayISO();
  $('#obPeriodDate').max = today;
  $('#obPeriodDate').min = addDays(today, -120);

  $$('[data-ob-next]').forEach(b => b.addEventListener('click', () => showObStep(obStep + 1)));
  $$('[data-ob-back]').forEach(b => b.addEventListener('click', () => showObStep(obStep - 1)));

  $('#obPeriodDate').addEventListener('change', e => {
    obState.date = e.target.value;
    const ok = !!obState.date && daysBetween(obState.date, todayISO()) >= 0;
    $('#obStep1Next').disabled = !ok;
    const help = $('#obPeriodHelp');
    if (!obState.date) {
      help.textContent = 'Pick a date to continue.';
    } else if (!ok) {
      help.textContent = 'That date is in the future — pick the most recent period that has already started.';
    } else {
      const ago = daysBetween(obState.date, todayISO());
      help.textContent = ago === 0 ? 'Started today — that makes today cycle day 1.'
        : `${ago} day${ago === 1 ? '' : 's'} ago — that makes today cycle day ${ago + 1}.`;
    }
  });

  $$('[data-step-btn]').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.stepBtn;
    const delta = Number(b.dataset.delta);
    const bounds = key === 'cycleLen' ? [18, 45] : [1, 12];
    obState[key] = Math.min(bounds[1], Math.max(bounds[0], obState[key] + delta));
    $(key === 'cycleLen' ? '#obCycleLen' : '#obPeriodLen').textContent = obState[key];
  }));

  $$('#obGoal button').forEach(b => b.addEventListener('click', () => {
    obState.goal = b.dataset.goal;
    $$('#obGoal button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    $('#obGoalHelp').textContent = b.dataset.goal === 'avoid'
      ? 'Lumen is not a contraceptive method. If you are avoiding pregnancy, use it alongside a reliable method, not instead of one.'
      : b.dataset.goal === 'conceive'
        ? 'Lumen will lead with your fertile window and day-by-day conception estimates.'
        : 'Lumen will lead with cycle regularity and pH patterns over time.';
  }));

  $('#obFinish').addEventListener('click', () => {
    obState.name = $('#obName').value.trim();
    store.setProfile({
      name: obState.name,
      goal: obState.goal,
      cycleLen: obState.cycleLen,
      periodLen: obState.periodLen,
      lutealLen: 14,
      onboarded: true,
    });
    store.addPeriodStart(obState.date);
    $('#onboarding').classList.add('hidden');
    renderAll();
    toast('You\'re set up — log your first reading');
  });
}

function showObStep(n) {
  obStep = Math.max(0, Math.min(3, n));
  $$('.ob-step').forEach(s => s.classList.toggle('on', Number(s.dataset.step) === obStep));
}

/* ================================================================ HOME === */

function renderHome() {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  const today = todayISO();
  const cd = cycleDay(today, s.periods, avgLen);
  const phase = phaseOf(today);
  const name = s.profile.name;

  $('#homeDate').textContent = formatDate(today, { weekday: 'long', month: 'short', day: 'numeric' });
  $('#homeGreeting').textContent = greeting() + (name ? `, ${name}` : '');
  $('#homeAvatar').textContent = (name || 'L').charAt(0).toUpperCase();

  /* ---- alerts ---- */
  const streak = elevatedStreak(s.logs, s.periods, avgLen, luteal, perLen, periodDays);
  let alertHTML = '';
  if (streak >= 3) {
    alertHTML = banner('warn', '⚠', 'Elevated pH for ' + streak + ' days running',
      'Your readings have stayed above 4.5 outside your period and fertile window. That pattern is a common marker of bacterial vaginosis, which is treatable — worth booking a conversation with a clinician. This app can\'t diagnose anything.');
  } else if (isIrregular(s.periods)) {
    alertHTML = banner('info', '◌', 'Your cycles vary a lot',
      'Recent cycles differ by 8 days or more, so predicted ovulation and fertile windows are rough estimates at best. Keep logging — and if irregularity is new for you, mention it at your next appointment.');
  }
  $('#homeAlert').innerHTML = alertHTML;

  /* ---- hero ---- */
  const hero = $('#homeHero');
  hero.className = 'hero' + (phase === PHASE.FERTILE || phase === PHASE.OVULATION ? ' phase-fertile'
    : phase === PHASE.LUTEAL ? ' phase-luteal' : '');
  $('#heroDay').textContent = cd ?? '–';
  const arcLen = 263.9;
  $('#heroArc').style.strokeDashoffset = String(arcLen * (1 - Math.min(1, (cd || 0) / avgLen)));

  const nextP = nextPeriodStart(s.periods, avgLen);
  const toPeriod = nextP ? daysBetween(today, nextP) : null;
  const ov = ovulationFor(today, s.periods, avgLen, luteal);
  const toOv = ov ? daysBetween(today, ov) : null;
  const fert = fertilityFor(today, s.periods, avgLen, luteal);

  const heroCopy = {
    [PHASE.MENSTRUAL]: {
      pill: 'Menstrual phase',
      title: `Period · day ${cd}`,
      text: 'Estrogen is at its lowest and pH runs high while you\'re bleeding. A clean baseline reading is easier once flow ends.',
    },
    [PHASE.FOLLICULAR]: {
      pill: 'Follicular phase',
      title: toOv > 5 ? `Fertile window in ${toOv - 5} days` : 'Building toward ovulation',
      text: 'Estrogen is climbing and your pH should be at its most acidic. This is the cleanest stretch for spotting an off-baseline reading.',
    },
    [PHASE.FERTILE]: {
      pill: 'Fertile window',
      title: toOv === 1 ? 'Peak fertility — tomorrow is ovulation' : `Ovulation in ${toOv} days`,
      text: 'Cervical mucus turns alkaline and stretchy, buffering vaginal acidity so sperm can survive. A rising pH now is expected.',
    },
    [PHASE.OVULATION]: {
      pill: 'Peak fertility',
      title: 'Ovulation day',
      text: 'The egg is viable for roughly 12–24 hours, but sperm from the last few days may still be waiting.',
    },
    [PHASE.LUTEAL]: {
      pill: 'Luteal phase',
      title: toPeriod !== null ? `Period in ${toPeriod} day${toPeriod === 1 ? '' : 's'}` : 'Luteal phase',
      text: 'Progesterone leads now and pH should settle back to its acidic baseline. Readings above 4.5 from here are worth watching.',
    },
  }[phase] || { pill: 'Tracking', title: 'Log a period to begin', text: 'Lumen needs one period start date before it can place you in a cycle.' };

  $('#heroPill').innerHTML = `<i></i> <span>${escapeHTML(heroCopy.pill)}</span>`;
  $('#heroTitle').textContent = heroCopy.title;
  $('#heroText').textContent = heroCopy.text;

  const showFert = s.profile.goal !== 'avoid';
  setStat(1, showFert ? (fert ? `~${fert}%` : '<1%') : (fert ? 'High' : 'Low'), showFert ? 'Conception' : 'Fertility');
  setStat(2, toPeriod !== null ? `${toPeriod}d` : '—', 'To period');
  setStat(3, `${avgLen}d`, 'Avg cycle');

  /* ---- today's pH ---- */
  const log = s.logs[today];
  const body = $('#homePhBody');
  const chip = $('#homeChip');
  if (log && typeof log.ph === 'number') {
    const v = interpretPH(log.ph, phase);
    chip.className = 'chip ' + v.tone;
    chip.innerHTML = `<i></i> ${escapeHTML(v.label)}`;
    body.innerHTML = `
      <div class="ph-tile">
        <div class="ph-num">${log.ph.toFixed(1)}<small>pH</small></div>
        <div style="flex:1"><div style="font-size:11.6px;color:var(--ink-2);line-height:1.5">${escapeHTML(v.note)}</div></div>
      </div>
      <div class="ph-scale"><div class="ph-marker" style="left:${phPct(log.ph)}%"></div></div>
      <div class="ph-ticks"><span>3.5</span><span>4.5</span><span>5.5</span><span>6.5</span><span>7.5</span><span>8.5</span></div>`;
  } else {
    chip.className = 'chip grey';
    chip.innerHTML = '<i></i> Not logged';
    body.innerHTML = `<div class="empty" style="padding:8px 0 2px">
      <p style="margin:0 0 12px">No reading for today yet. Expected range for your ${escapeHTML(PHASE_LABEL[phase] || 'cycle').toLowerCase()}: <strong style="color:var(--ink)">${expectedRange(phase)}</strong>.</p>
      <button class="btn sm" data-act="log-today" style="margin:0">Log today's reading</button>
    </div>`;
  }

  /* ---- quick action label ---- */
  $('#qaPeriodLabel').textContent = phase === PHASE.MENSTRUAL ? 'Period ending' : 'Period started';

  /* ---- today's log list ---- */
  renderLogList(today, $('#homeLogList'));

  /* ---- insight ---- */
  const ins = insightFor(phase, s.profile.goal);
  $('#insightIcon').textContent = ins.icon;
  $('#insightTitle').textContent = ins.title;
  $('#insightBody').textContent = ins.body;

  /* ---- mini chart ---- */
  renderChart($('#miniChart'), chartPoints(21), 118);
}

function setStat(n, value, label) {
  $('#heroStat' + n).textContent = value;
  $('#heroLabel' + n).textContent = label;
}

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function phPct(ph) {
  return Math.max(0, Math.min(100, (ph - 3.5) / 5 * 100));
}

function banner(kind, icon, title, text) {
  return `<div class="banner ${kind}"><span class="ic">${icon}</span><div><b>${escapeHTML(title)}</b><p>${escapeHTML(text)}</p></div></div>`;
}

function renderLogList(iso, el) {
  const s = store.get();
  const log = s.logs[iso];
  if (!log || (!log.ph && !log.mucus?.length && !log.symptoms?.length && !log.context?.length)) {
    el.innerHTML = `<div class="empty" style="padding:14px 6px">
      <p style="margin:0">Nothing logged for this day.</p>
    </div>`;
    return;
  }
  const rows = [];
  if (typeof log.ph === 'number') {
    const v = interpretPH(log.ph, phaseOf(iso));
    rows.push(row('◉', TONE_BG[v.tone], TONE_FG[v.tone], 'pH reading', v.label, log.ph.toFixed(1), TONE_FG[v.tone]));
  }
  if (log.mucus?.length) rows.push(row('◍', 'var(--mint-soft)', 'var(--mint)', 'Cervical mucus', log.mucus.join(', ')));
  if (log.symptoms?.length) rows.push(row('✦', 'var(--rose-100)', 'var(--rose-600)', 'Symptoms', log.symptoms.join(', ')));
  if (log.context?.length) rows.push(row('!', 'var(--amber-soft)', 'var(--amber)', 'May skew this reading', log.context.join(', ')));
  el.innerHTML = rows.join('');
}

function row(icon, bg, fg, title, sub, val, valColor) {
  return `<div class="row-item">
    <div class="ic" style="background:${bg};color:${fg}">${icon}</div>
    <div class="txt"><b>${escapeHTML(title)}</b><span>${escapeHTML(sub)}</span></div>
    ${val ? `<span class="val" style="color:${valColor || 'inherit'}">${escapeHTML(val)}</span>` : ''}
  </div>`;
}

const INSIGHTS = {
  [PHASE.MENSTRUAL]: [
    { icon: '◐', title: 'Why readings run high on flow days', body: 'Menstrual blood sits around pH 7.4, close to neutral, so it pulls any vaginal reading upward. A 5.8 during your period means something very different from a 5.8 on day 22.' },
    { icon: '◉', title: 'Iron, not willpower', body: 'Heavy periods are a leading cause of iron deficiency, and the tiredness that comes with it is often written off as ordinary period fatigue. If you soak through protection hourly or pass large clots, that is worth raising with a clinician.' },
  ],
  [PHASE.FOLLICULAR]: [
    { icon: '◈', title: 'Your cleanest baseline', body: 'The follicular phase is when your pH should be at its most acidic — typically 3.8 to 4.5. Readings from these days make the most reliable personal baseline, which is exactly what Lumen uses.' },
    { icon: '✦', title: 'Estrogen is doing the work', body: 'Rising estrogen thickens the vaginal lining and feeds glycogen to your lactobacilli, which produce the lactic acid that keeps pH low. Acidity is a sign the system is working.' },
  ],
  [PHASE.FERTILE]: [
    { icon: '◈', title: 'Mucus beats maths', body: 'Clear, stretchy, egg-white mucus is one of the most reliable at-home signs that ovulation is close — often more reliable than a calendar prediction, because ovulation shifts with stress, illness and travel.' },
    { icon: '◉', title: 'The five-day corridor', body: 'Sperm can survive up to about five days in fertile-quality cervical mucus. That is why the window opens well before ovulation itself, and why timing does not have to be perfect.' },
  ],
  [PHASE.OVULATION]: [
    { icon: '◈', title: 'Temperature confirms, it does not predict', body: 'Basal body temperature rises after ovulation, not before, so it is useful for confirming a cycle in hindsight but useless for timing this one. pH and mucus are the forward-looking signals.' },
  ],
  [PHASE.LUTEAL]: [
    { icon: '◑', title: 'Back to baseline', body: 'Progesterone leads the luteal phase and pH should settle back toward 4.0–4.5. This is the stretch where a reading above 4.5 is most informative — there is no menstrual blood or fertile mucus to explain it away.' },
    { icon: '!', title: 'Elevated pH is not the same as yeast', body: 'Yeast infections usually leave pH normal. Elevated pH with thin grey discharge and a fishy odour points toward bacterial vaginosis instead, which antifungals will not fix.' },
  ],
};

function insightFor(phase, goal) {
  const list = INSIGHTS[phase] || INSIGHTS[PHASE.FOLLICULAR];
  const idx = new Date().getDate() % list.length;
  return list[idx];
}

/* ============================================================== pH VIEW == */

function chartPoints(limit) {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  return Object.keys(s.logs)
    .filter(d => typeof s.logs[d].ph === 'number')
    .sort()
    .slice(-limit)
    .map(iso => {
      const phase = phaseFor(iso, s.periods, avgLen, luteal, perLen, periodDays);
      const v = interpretPH(s.logs[iso].ph, phase);
      return {
        iso, ph: s.logs[iso].ph, phase,
        level: v ? v.level : 'ok',
        flagged: !!(s.logs[iso].context && s.logs[iso].context.length),
      };
    });
}

function renderPH() {
  const { s } = derive();
  const dates = Object.keys(s.logs).filter(d => typeof s.logs[d].ph === 'number').sort();

  /* latest reading */
  const latestEl = $('#phLatest');
  if (!dates.length) {
    latestEl.innerHTML = `<div class="card"><div class="empty">
      <div class="em">◌</div>
      <b>No readings yet</b>
      <p>Log your first pH reading and Lumen will start scoring it against your cycle phase.</p>
      <button class="btn" data-act="log-today" style="margin:0">Log a reading</button>
    </div></div>`;
  } else {
    const iso = dates[dates.length - 1];
    const ph = s.logs[iso].ph;
    const phase = phaseOf(iso);
    const v = interpretPH(ph, phase);
    const cd = cycleDay(iso, s.periods, derive().avgLen);
    const when = iso === todayISO() ? 'Today' : formatDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });
    latestEl.innerHTML = `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <div style="font-size:11px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;color:var(--ink-3);margin-bottom:5px">Latest · ${escapeHTML(when)}</div>
          <div class="ph-num">${ph.toFixed(1)}<small>pH</small></div>
        </div>
        ${chipFor(v.tone, v.label)}
      </div>
      <div class="ph-scale"><div class="ph-marker" style="left:${phPct(ph)}%"></div></div>
      <div class="ph-ticks"><span>3.5</span><span>4.5</span><span>5.5</span><span>6.5</span><span>7.5</span><span>8.5</span></div>
      <div style="font-size:12px;color:var(--ink-2);line-height:1.58;margin-top:11px;padding-top:11px;border-top:1px solid var(--line)">
        <strong style="color:var(--ink)">Cycle day ${cd} · ${escapeHTML(PHASE_LABEL[phase])}.</strong>
        Expected range ${expectedRange(phase)}. ${escapeHTML(v.note)}
      </div>
    </div>`;
  }

  /* trend */
  const pts = chartPoints(30);
  $('#phTrendRange').textContent = pts.length
    ? `${formatDate(pts[0].iso, { month: 'short', day: 'numeric' })} – ${formatDate(pts[pts.length - 1].iso, { month: 'short', day: 'numeric' })}`
    : '';
  renderChart($('#bigChart'), pts, 165);

  /* history */
  const hist = $('#phHistory');
  if (!dates.length) {
    hist.innerHTML = `<div class="empty" style="padding:16px 6px"><p style="margin:0">Your logged readings will appear here.</p></div>`;
  } else {
    hist.innerHTML = dates.slice().reverse().slice(0, 20).map(iso => {
      const ph = s.logs[iso].ph;
      const phase = phaseOf(iso);
      const v = interpretPH(ph, phase);
      const cd = cycleDay(iso, s.periods, derive().avgLen);
      const label = iso === todayISO() ? 'Today'
        : iso === addDays(todayISO(), -1) ? 'Yesterday'
        : formatDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });
      const flags = s.logs[iso].context?.length ? ` · ${escapeHTML(s.logs[iso].context.join(', '))}` : '';
      return `<button class="row-item btn-row" data-edit="${iso}">
        <span class="ic" style="background:${TONE_BG[v.tone]};color:${TONE_FG[v.tone]}">${v.level === 'ok' ? '✓' : '!'}</span>
        <span class="txt"><b>${escapeHTML(label)}</b><span>Day ${cd} · ${escapeHTML(v.label)}${flags}</span></span>
        <span class="val" style="color:${TONE_FG[v.tone]}">${ph.toFixed(1)}</span>
      </button>`;
    }).join('');
  }
}

/* ============================================================ CALENDAR === */

function renderCalendar() {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  if (!calMonth) calMonth = todayISO().slice(0, 8) + '01';
  if (!selectedDay) selectedDay = todayISO();

  const first = parseDate(calMonth);
  const y = first.getFullYear(), m = first.getMonth();
  $('#calTitle').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  $('#calEyebrow').textContent = `Cycle ${Math.max(1, s.periods.length)} · ${avgLen}-day average`;

  const startPad = new Date(y, m, 1).getDay();
  const nDays = new Date(y, m + 1, 0).getDate();
  const today = todayISO();

  let html = '';
  for (let i = 0; i < startPad; i++) html += '<div class="day blank"></div>';
  for (let d = 1; d <= nDays; d++) {
    const iso = toISO(new Date(y, m, d));
    const phase = phaseFor(iso, s.periods, avgLen, luteal, perLen, periodDays);
    const future = isFuture(iso);
    const cls = ['day'];
    if (phase === PHASE.MENSTRUAL) cls.push(periodDays.has(iso) ? 'period' : (future ? 'pred-period' : 'period'));
    else if (phase === PHASE.OVULATION) cls.push('ovulation');
    else if (phase === PHASE.FERTILE) cls.push('fertile');
    else if (future) cls.push('future');
    if (iso === today) cls.push('today');
    if (iso === selectedDay) cls.push('sel');
    const dot = s.logs[iso] && typeof s.logs[iso].ph === 'number' ? '<span class="pd"></span>' : '';
    html += `<button class="${cls.join(' ')}" data-day="${iso}" aria-label="${escapeHTML(formatDate(iso))}">${d}${dot}</button>`;
  }
  $('#calGrid').innerHTML = html;

  renderDayCard();
  renderCycleStats();
}

function renderDayCard() {
  const { s, avgLen, luteal } = derive();
  const iso = selectedDay;
  const phase = phaseOf(iso);
  const cd = cycleDay(iso, s.periods, avgLen);
  const fert = fertilityFor(iso, s.periods, avgLen, luteal);
  const log = s.logs[iso];
  const future = isFuture(iso);

  const toneMap = {
    [PHASE.MENSTRUAL]: 'rose', [PHASE.FOLLICULAR]: 'mint',
    [PHASE.FERTILE]: 'lilac', [PHASE.OVULATION]: 'lilac', [PHASE.LUTEAL]: 'mint',
  };
  const label = (future && phase === PHASE.MENSTRUAL) ? 'Predicted period' : PHASE_LABEL[phase];

  let phRow;
  if (log && typeof log.ph === 'number') {
    const v = interpretPH(log.ph, phase);
    phRow = row('◉', TONE_BG[v.tone], TONE_FG[v.tone], 'pH reading', v.label, log.ph.toFixed(1), TONE_FG[v.tone]);
  } else {
    phRow = row('◌', '#F2ECF0', 'var(--ink-3)', 'pH reading', future ? 'Not logged yet' : 'No reading for this day', '—', 'var(--ink-3)');
  }

  const showFert = s.profile.goal !== 'avoid';

  $('#dayCard').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:8px">
      <b style="font-size:14.5px;letter-spacing:-.3px">${escapeHTML(formatDate(iso))}</b>
      ${chipFor(toneMap[phase] || 'grey', label)}
    </div>
    ${row('◷', 'var(--rose-100)', 'var(--rose-600)', 'Cycle day', `Day ${cd} of ~${avgLen}`)}
    ${showFert ? row('◈', 'var(--lilac-soft)', 'var(--lilac-deep)', 'Conception estimate',
      fert >= 30 ? 'Peak — highest of the cycle' : fert >= 15 ? 'High — prime days' : fert > 0 ? 'Rising — window opening' : 'Outside the fertile window',
      fert ? fert + '%' : '<1%') : ''}
    ${phRow}
    ${showFert ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
      <div style="display:flex;justify-content:space-between;font-size:11.4px;font-weight:640;color:var(--ink-2)">
        <span>Fertility probability</span><span>${fert ? fert + '%' : '<1%'}</span>
      </div>
      <div class="bar"><span style="width:${(fert / 30 * 100).toFixed(0)}%"></span></div>
      <p style="font-size:10.6px;color:var(--ink-3);margin:8px 0 0;line-height:1.45">Estimated chance of conception from intercourse on this day, based on published day-specific fertility data. An estimate, not a guarantee.</p>
    </div>` : ''}
    <div class="btn-row2" style="margin-top:13px">
      <button class="btn sm outline" data-act="log-day" data-iso="${iso}" style="margin:0">${log && typeof log.ph === 'number' ? 'Edit reading' : 'Log reading'}</button>
      <button class="btn sm outline" data-act="period-day" data-iso="${iso}" style="margin:0">Period start</button>
    </div>`;
}

function renderCycleStats() {
  const { s, avgLen, perLen } = derive();
  const variation = cycleVariation(s.periods);
  const lens = observedCycleLengths(s.periods);

  $('#calStats').innerHTML = `
    <div><b>${avgLen}</b><span>Avg cycle</span></div>
    <div><b>${perLen}</b><span>Avg period</span></div>
    <div><b>${lens.length ? '±' + variation + 'd' : '—'}</b><span>Variation</span></div>`;

  const el = $('#cycleHistory');
  if (s.periods.length < 2) {
    el.innerHTML = `<div class="empty" style="padding:16px 6px">
      <p style="margin:0">Log a second period start and Lumen will replace your estimates with your real cycle length.</p>
    </div>`;
    return;
  }
  const starts = s.periods.map(p => p.start).sort().reverse();
  el.innerHTML = starts.slice(0, 8).map((start, i) => {
    const prev = starts[i + 1];
    const len = prev ? daysBetween(prev, start) : null;
    const p = s.periods.find(x => x.start === start);
    const plen = p.end ? daysBetween(p.start, p.end) + 1 : null;
    return `<button class="row-item btn-row" data-period="${start}">
      <span class="ic" style="background:var(--rose-100);color:var(--rose-600)">◑</span>
      <span class="txt"><b>${escapeHTML(formatDate(start, { month: 'short', day: 'numeric', year: 'numeric' }))}</b>
        <span>${plen ? plen + '-day period' : 'End date not logged'}</span></span>
      <span class="val">${len ? len + 'd' : '—'}</span>
    </button>`;
  }).join('');
}

/* ============================================================= PROFILE === */

function renderProfile() {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  const name = s.profile.name || 'You';
  $('#profAv').textContent = name.charAt(0).toUpperCase();
  $('#profName').textContent = name;
  $('#profGoal').textContent = `${GOALS[s.profile.goal]} · ${s.periods.length} cycle${s.periods.length === 1 ? '' : 's'} logged`;

  const phCount = Object.values(s.logs).filter(l => typeof l.ph === 'number').length;
  const base = baselinePH(s.logs, s.periods, avgLen, luteal, perLen, periodDays);
  $('#profStats').innerHTML = `
    <div><b>${s.periods.length}</b><span>Cycles</span></div>
    <div><b>${phCount}</b><span>Readings</span></div>
    <div><b>${base !== null ? base.toFixed(1) : '—'}</b><span>Baseline</span></div>`;

  const derivedNote = observedCycleLengths(s.periods).length
    ? 'Calculated from your logged periods'
    : 'Your estimate — replaced once you log 2+ periods';

  $('#profSettings').innerHTML =
    row('◷', 'var(--rose-100)', 'var(--rose-600)', 'Average cycle length', derivedNote, avgLen + 'd') +
    row('◔', 'var(--rose-100)', 'var(--rose-600)', 'Average period length', s.periods.some(p => p.end) ? 'From your logged periods' : 'Your estimate', perLen + 'd') +
    row('◈', 'var(--lilac-soft)', 'var(--lilac-deep)', 'Luteal phase', 'Used to estimate ovulation', s.profile.lutealLen + 'd') +
    row('◉', 'var(--mint-soft)', 'var(--mint)', 'Baseline pH', base !== null ? 'Median of your follicular readings' : 'Log follicular-phase readings to build this', base !== null ? base.toFixed(1) : '—');

  const rem = [
    ['remindTest', '◉', 'Daily pH test', 'A nudge to log at the same time each day'],
    ['remindFertile', '◈', 'Fertile window opening', 'Two days before it starts'],
    ['remindAlerts', '!', 'Out-of-range alerts', 'After 3 flagged readings in a row'],
    ['remindPeriod', '◑', 'Period forecast', 'Three days ahead'],
  ];
  $('#profReminders').innerHTML = rem.map(([key, icon, title, sub]) => `
    <div class="row-item">
      <div class="ic" style="background:var(--rose-100);color:var(--rose-600)">${icon}</div>
      <div class="txt"><b>${title}</b><span>${sub}</span></div>
      <button class="toggle" role="switch" aria-checked="${!!s.settings[key]}" data-setting="${key}" aria-label="${title}"></button>
    </div>`).join('') +
    `<p style="font-size:10.6px;color:var(--ink-3);line-height:1.5;margin:11px 0 0">Reminders are preferences stored on this device. A browser-based app can't send notifications while it's closed — installing Lumen to your home screen and opening it daily is the reliable habit.</p>`;

  $('#versionLine').textContent = `v${APP_VERSION} · all data stored on this device`;
  $('#storageBanner').style.display = store.isStorageAvailable() ? 'none' : 'flex';
}

/* =============================================================== SHEETS == */

function openLogSheet(iso) {
  const s = store.get();
  const target = iso || todayISO();
  const existing = s.logs[target] || {};
  sheetDraft = {
    iso: target,
    ph: typeof existing.ph === 'number' ? existing.ph : 4.5,
    mucus: [...(existing.mucus || [])],
    symptoms: [...(existing.symptoms || [])],
    context: [...(existing.context || [])],
  };

  $('#logDate').value = target;
  $('#logDate').max = todayISO();
  $('#slider').value = String(Math.round(sheetDraft.ph * 10));
  $('#logDelete').style.display = s.logs[target] ? '' : 'none';
  $('#logSheetTitle').textContent = s.logs[target] ? 'Edit reading' : 'Log pH reading';

  syncTags();
  updateSheetContext();
  openSheet('logSheet');
}

function syncTags() {
  $$('#logSheet .tagrow').forEach(rowEl => {
    const key = rowEl.dataset.tags;
    rowEl.querySelectorAll('.tag').forEach(tag => {
      tag.setAttribute('aria-pressed', String(sheetDraft[key].includes(tag.dataset.v)));
    });
  });
}

function updateSheetContext() {
  const { s, avgLen } = derive();
  const iso = sheetDraft.iso;
  const phase = phaseOf(iso);
  const cd = cycleDay(iso, s.periods, avgLen);
  $('#logSheetSub').textContent =
    `${formatDate(iso, { weekday: 'long', month: 'short', day: 'numeric' })} · cycle day ${cd} · ${PHASE_LABEL[phase].toLowerCase()}`;
  updateReadout();
}

function updateReadout() {
  const ph = Number($('#slider').value) / 10;
  sheetDraft.ph = ph;
  const phase = phaseOf(sheetDraft.iso);
  const v = interpretPH(ph, phase);
  const val = $('#slVal');
  val.textContent = ph.toFixed(1);
  val.style.color = TONE_FG[v.tone];
  const stat = $('#slStat');
  stat.textContent = v.label;
  stat.style.background = TONE_BG[v.tone];
  stat.style.color = TONE_FG[v.tone];
  $('#slHint').textContent = `Expected for ${PHASE_LABEL[phase].toLowerCase()}: ${expectedRange(phase)}`;
}

function openPeriodSheet(iso) {
  const s = store.get();
  const target = iso || todayISO();
  const existing = s.periods.find(p => p.start === target);
  $('#periodStart').value = target;
  $('#periodStart').max = todayISO();
  $('#periodEnd').value = existing?.end || '';
  $('#periodEnd').max = todayISO();
  $('#periodDelete').style.display = existing ? '' : 'none';
  openSheet('periodSheet');
}

function openSettingsSheet() {
  const s = store.get();
  $('#setName').value = s.profile.name || '';
  $('#setCycleLen').textContent = s.profile.cycleLen;
  $('#setPeriodLen').textContent = s.profile.periodLen;
  $('#setLutealLen').textContent = s.profile.lutealLen;
  $$('#setGoal button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.goal === s.profile.goal)));
  openSheet('settingsSheet');
}

/* ========================================================= data actions == */

function exportBackup() {
  const blob = new Blob([store.exportJSON()], { type: 'application/json' });
  downloadBlob(blob, `lumen-backup-${todayISO()}.json`);
  toast('Backup downloaded');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildClinicianReport() {
  const { s, avgLen, perLen, luteal, periodDays } = derive();
  const base = baselinePH(s.logs, s.periods, avgLen, luteal, perLen, periodDays);
  const lens = observedCycleLengths(s.periods);
  const dates = Object.keys(s.logs).filter(d => typeof s.logs[d].ph === 'number').sort().reverse();

  const rows = dates.slice(0, 60).map(iso => {
    const phase = phaseOf(iso);
    const v = interpretPH(s.logs[iso].ph, phase);
    const l = s.logs[iso];
    return `<tr>
      <td>${iso}</td>
      <td>${cycleDay(iso, s.periods, avgLen)}</td>
      <td>${PHASE_LABEL[phase]}</td>
      <td><b>${s.logs[iso].ph.toFixed(1)}</b></td>
      <td>${v.label}</td>
      <td>${[...(l.symptoms || []), ...(l.context || [])].join(', ') || '—'}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Lumen summary — ${todayISO()}</title>
<style>
body{font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;color:#2E1F2A;max-width:760px;margin:32px auto;padding:0 22px}
h1{font-size:21px;margin:0 0 4px}h2{font-size:14px;margin:26px 0 8px;border-bottom:1px solid #eee;padding-bottom:5px}
.sub{color:#666;font-size:12px;margin:0 0 20px}
table{width:100%;border-collapse:collapse;font-size:11.5px}
th{text-align:left;background:#FDF2F7;padding:6px 8px;font-size:11px}
td{padding:5px 8px;border-top:1px solid #eee}
.kv{display:grid;grid-template-columns:repeat(2,1fr);gap:6px 20px;font-size:12.5px}
.kv div{display:flex;justify-content:space-between;border-bottom:1px dotted #ddd;padding:3px 0}
.note{background:#FDF2F7;padding:12px 14px;border-radius:8px;font-size:11.5px;color:#555;margin-top:24px}
@media print{body{margin:0}}
</style></head><body>
<h1>Lumen cycle &amp; pH summary</h1>
<p class="sub">Generated ${new Date().toLocaleString()}${s.profile.name ? ' · ' + escapeHTML(s.profile.name) : ''}</p>

<h2>Cycle overview</h2>
<div class="kv">
  <div><span>Average cycle length</span><b>${avgLen} days</b></div>
  <div><span>Average period length</span><b>${perLen} days</b></div>
  <div><span>Cycles recorded</span><b>${s.periods.length}</b></div>
  <div><span>Observed cycle lengths</span><b>${lens.length ? lens.join(', ') : 'insufficient data'}</b></div>
  <div><span>Cycle variation</span><b>±${cycleVariation(s.periods)} days</b></div>
  <div><span>Follicular baseline pH (median)</span><b>${base !== null ? base.toFixed(1) : 'insufficient data'}</b></div>
  <div><span>pH readings recorded</span><b>${dates.length}</b></div>
  <div><span>Tracking goal</span><b>${GOALS[s.profile.goal]}</b></div>
</div>

<h2>pH readings (most recent 60)</h2>
<table><thead><tr><th>Date</th><th>Cycle day</th><th>Phase</th><th>pH</th><th>Interpretation</th><th>Symptoms / context</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6">No readings recorded.</td></tr>'}</tbody></table>

<h2>Period start dates</h2>
<p style="font-size:12px">${s.periods.map(p => p.start + (p.end ? ` → ${p.end}` : '')).join(' · ') || 'None recorded.'}</p>

<div class="note"><b>About this summary.</b> Self-reported data from Lumen, a consumer wellness app. pH values are from at-home test strips and are
not laboratory measurements. Phase labels are derived from predicted ovulation (cycle length minus a ${luteal}-day luteal phase) and are estimates.
Not a diagnostic record.</div>
</body></html>`;
}

function openReport() {
  const html = buildClinicianReport();
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    downloadBlob(blob, `lumen-summary-${todayISO()}.html`);
    toast('Summary downloaded');
  } else {
    toast('Summary opened in a new tab');
  }
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}

/* ================================================================ EVENTS = */

function wireEvents() {
  /* tabs */
  $('#tabbar').addEventListener('click', e => {
    const btn = e.target.closest('button[data-tab]');
    if (btn) go(btn.dataset.tab);
  });
  $('#homeAvatar').addEventListener('click', () => go('profile'));
  $('#homeSeeAll').addEventListener('click', () => go('ph'));
  $('#homeEditLog').addEventListener('click', () => openLogSheet(todayISO()));

  /* quick actions */
  $('#qaLogPh').addEventListener('click', () => openLogSheet(todayISO()));
  $('#qaPeriod').addEventListener('click', () => openPeriodSheet(todayISO()));
  $('#phLogBtn').addEventListener('click', () => openLogSheet(todayISO()));
  $('#phLogNew').addEventListener('click', () => openLogSheet(todayISO()));

  /* delegated actions */
  document.addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const kind = act.dataset.act;
      if (kind === 'log-today') openLogSheet(todayISO());
      if (kind === 'log-day') openLogSheet(act.dataset.iso);
      if (kind === 'period-day') openPeriodSheet(act.dataset.iso);
      return;
    }
    const edit = e.target.closest('[data-edit]');
    if (edit) { openLogSheet(edit.dataset.edit); return; }

    const per = e.target.closest('[data-period]');
    if (per) { openPeriodSheet(per.dataset.period); return; }

    const day = e.target.closest('[data-day]');
    if (day) { selectedDay = day.dataset.day; renderCalendar(); return; }

    const toggle = e.target.closest('[data-setting]');
    if (toggle) {
      const key = toggle.dataset.setting;
      const next = toggle.getAttribute('aria-checked') !== 'true';
      toggle.setAttribute('aria-checked', String(next));
      store.setSetting(key, next);
      return;
    }
  });

  /* calendar nav */
  $('#calPrev').addEventListener('click', () => { calMonth = shiftMonth(calMonth, -1); renderCalendar(); });
  $('#calNext').addEventListener('click', () => { calMonth = shiftMonth(calMonth, 1); renderCalendar(); });
  $('#calToday').addEventListener('click', () => {
    calMonth = todayISO().slice(0, 8) + '01';
    selectedDay = todayISO();
    renderCalendar();
  });

  /* learn accordions + categories */
  $('#learnList').addEventListener('click', e => {
    const btn = e.target.closest('.acc > button');
    if (!btn) return;
    const acc = btn.parentElement;
    const open = acc.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
  $('#learnCats').addEventListener('click', e => {
    const btn = e.target.closest('button[data-cat]');
    if (!btn) return;
    $$('#learnCats button').forEach(b => b.classList.toggle('on', b === btn));
    const cat = btn.dataset.cat;
    $$('#learnList .acc').forEach(a => {
      a.style.display = (cat === 'all' || a.dataset.cat === cat) ? '' : 'none';
    });
  });

  /* log sheet */
  $('#slider').addEventListener('input', updateReadout);
  $('#logDate').addEventListener('change', e => {
    const v = e.target.value;
    if (!v) return;
    sheetDraft.iso = v;
    const existing = store.get().logs[v] || {};
    if (typeof existing.ph === 'number') {
      $('#slider').value = String(Math.round(existing.ph * 10));
      sheetDraft.mucus = [...(existing.mucus || [])];
      sheetDraft.symptoms = [...(existing.symptoms || [])];
      sheetDraft.context = [...(existing.context || [])];
      syncTags();
    }
    $('#logDelete').style.display = store.get().logs[v] ? '' : 'none';
    updateSheetContext();
  });
  $('#logSheet').addEventListener('click', e => {
    const tag = e.target.closest('.tag');
    if (!tag) return;
    const key = tag.closest('.tagrow').dataset.tags;
    const val = tag.dataset.v;
    const idx = sheetDraft[key].indexOf(val);
    if (idx >= 0) sheetDraft[key].splice(idx, 1);
    else sheetDraft[key].push(val);
    tag.setAttribute('aria-pressed', String(idx < 0));
  });
  $('#logSave').addEventListener('click', () => {
    store.saveLog(sheetDraft.iso, {
      ph: sheetDraft.ph,
      mucus: sheetDraft.mucus.length ? sheetDraft.mucus : null,
      symptoms: sheetDraft.symptoms.length ? sheetDraft.symptoms : null,
      context: sheetDraft.context.length ? sheetDraft.context : null,
      time: new Date().toTimeString().slice(0, 5),
    });
    closeSheets();
    const v = interpretPH(sheetDraft.ph, phaseOf(sheetDraft.iso));
    toast(v.level === 'ok' ? `Logged ${sheetDraft.ph.toFixed(1)} · ${v.label}` : `Logged ${sheetDraft.ph.toFixed(1)} · flagged for review`);
  });
  $('#logCancel').addEventListener('click', closeSheets);
  $('#logDelete').addEventListener('click', () => {
    store.deleteLog(sheetDraft.iso);
    closeSheets();
    toast('Entry deleted');
  });

  /* period sheet */
  $('#periodSave').addEventListener('click', () => {
    const start = $('#periodStart').value;
    const end = $('#periodEnd').value;
    if (!start) { toast('Pick a start date'); return; }
    if (end && daysBetween(start, end) < 0) { toast('End date is before the start date'); return; }
    store.addPeriodStart(start);
    if (end) store.setPeriodEnd(start, end);
    closeSheets();
    toast('Period saved — predictions updated');
  });
  $('#periodCancel').addEventListener('click', closeSheets);
  $('#periodDelete').addEventListener('click', () => {
    store.removePeriod($('#periodStart').value);
    closeSheets();
    toast('Period removed');
  });

  /* settings sheet */
  $('#profEdit').addEventListener('click', openSettingsSheet);
  $$('[data-set-btn]').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.setBtn;
    const el = $('#set' + key.charAt(0).toUpperCase() + key.slice(1));
    const bounds = key === 'cycleLen' ? [18, 45] : key === 'periodLen' ? [1, 12] : [9, 17];
    const next = Math.min(bounds[1], Math.max(bounds[0], Number(el.textContent) + Number(b.dataset.delta)));
    el.textContent = next;
  }));
  $('#setGoal').addEventListener('click', e => {
    const b = e.target.closest('button[data-goal]');
    if (!b) return;
    $$('#setGoal button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('#settingsSave').addEventListener('click', () => {
    store.setProfile({
      name: $('#setName').value.trim(),
      cycleLen: Number($('#setCycleLen').textContent),
      periodLen: Number($('#setPeriodLen').textContent),
      lutealLen: Number($('#setLutealLen').textContent),
      goal: $('#setGoal button[aria-pressed="true"]')?.dataset.goal || 'health',
    });
    closeSheets();
    toast('Settings saved');
  });
  $('#settingsCancel').addEventListener('click', closeSheets);

  /* data */
  $('#dataExport').addEventListener('click', exportBackup);
  $('#dataImport').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        store.importJSON(String(reader.result));
        toast('Backup restored');
        renderAll();
      } catch (err) {
        toast('Could not read that file');
        console.warn(err);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });
  $('#dataReport').addEventListener('click', openReport);
  $('#dataWipe').addEventListener('click', () => {
    const ok = window.confirm('Delete all Lumen data on this device? Your cycles, readings and settings will be permanently erased. This cannot be undone.');
    if (!ok) return;
    store.clearAll();
    location.reload();
  });

  /* scrim + escape */
  $('#scrim').addEventListener('click', closeSheets);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSheets();
  });
}

function shiftMonth(iso, n) {
  const d = parseDate(iso);
  d.setMonth(d.getMonth() + n, 1);
  return toISO(d);
}

/* ================================================================= BOOT == */

function renderAll() {
  const s = store.get();
  if (!s.profile.onboarded) return;
  renderHome();
  renderPH();
  renderCalendar();
  renderProfile();
}

function init() {
  store.load();
  store.subscribe(renderAll);
  wireEvents();
  initOnboarding();

  const s = store.get();
  if (s.profile.onboarded && s.periods.length) {
    $('#onboarding').classList.add('hidden');
    renderAll();
  } else {
    $('#onboarding').classList.remove('hidden');
    showObStep(0);
  }

  // Re-render if the tab is left open across midnight.
  let lastDay = todayISO();
  setInterval(() => {
    if (todayISO() !== lastDay) { lastDay = todayISO(); renderAll(); }
  }, 60000);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
    });
  }
}

document.addEventListener('DOMContentLoaded', init);
