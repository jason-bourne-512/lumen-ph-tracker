/**
 * chart.js — hand-rolled SVG line chart for pH over time.
 *
 * A charting library would be ~60kB for one chart in an app that is otherwise
 * dependency-free and works offline, so this draws the SVG directly.
 */

import { PHASE } from './cycle.js';

const BAND = {
  [PHASE.MENSTRUAL]: 'rgba(253,211,227,.55)',
  [PHASE.FERTILE]: 'rgba(239,230,252,.9)',
  [PHASE.OVULATION]: 'rgba(216,199,246,.95)',
};

const DOT = { ok: '#2FA98A', watch: '#C8760F', alert: '#B03A5B' };

/**
 * @param {HTMLElement} el       container
 * @param {Array} points         [{ iso, ph, phase, level, flagged }] ascending by date
 * @param {number} height        px height of the viewBox
 */
export function renderChart(el, points, height = 150) {
  if (!points.length) {
    el.innerHTML = emptyState();
    return;
  }

  const W = 320, H = height, PL = 27, PR = 8, PT = 12, PB = 22;
  const values = points.map(p => p.ph);
  const rawLo = Math.min(...values, 4.0);
  const rawHi = Math.max(...values, 5.0);
  const pad = Math.max(0.3, (rawHi - rawLo) * 0.15);
  const lo = Math.max(3.0, Math.floor((rawLo - pad) * 2) / 2);
  const hi = Math.min(9.0, Math.ceil((rawHi + pad) * 2) / 2);

  const y = v => PT + (hi - Math.min(hi, Math.max(lo, v))) / (hi - lo) * (H - PT - PB);
  const x = i => points.length === 1
    ? (PL + W - PR) / 2
    : PL + i * (W - PL - PR) / (points.length - 1);

  const step = points.length > 1 ? (x(1) - x(0)) : 20;

  // Phase bands behind everything.
  let bands = '';
  points.forEach((p, i) => {
    const fill = BAND[p.phase];
    if (!fill) return;
    const x0 = Math.max(PL, x(i) - step / 2);
    const x1 = Math.min(W - PR, x(i) + step / 2);
    bands += `<rect x="${x0.toFixed(1)}" y="${PT}" width="${(x1 - x0).toFixed(1)}" height="${H - PT - PB}" fill="${fill}"/>`;
  });

  // Optimal 3.8–4.5 reference band, drawn over the phase shading.
  let ref = '';
  if (hi > 3.8 && lo < 4.5) {
    ref += `<rect x="${PL}" y="${y(4.5).toFixed(1)}" width="${W - PL - PR}" height="${(y(3.8) - y(4.5)).toFixed(1)}" fill="#CDEEE3" opacity=".9"/>`;
    ref += `<line x1="${PL}" y1="${y(4.5).toFixed(1)}" x2="${W - PR}" y2="${y(4.5).toFixed(1)}" stroke="#7FCBB2" stroke-width="1" stroke-dasharray="3 3"/>`;
  }

  // Gridlines at sensible 0.5 intervals.
  let grid = '';
  for (let v = Math.ceil(lo * 2) / 2; v <= hi; v += 0.5) {
    grid += `<line x1="${PL}" y1="${y(v).toFixed(1)}" x2="${W - PR}" y2="${y(v).toFixed(1)}" stroke="#F1E1E9" stroke-width="1"/>`;
    grid += `<text x="${PL - 6}" y="${(y(v) + 3.4).toFixed(1)}" font-size="8.5" fill="#94808E" text-anchor="end" font-weight="600">${v.toFixed(1)}</text>`;
  }

  // Line + area.
  let path = '';
  points.forEach((p, i) => {
    path += (i ? ' L ' : 'M ') + x(i).toFixed(1) + ' ' + y(p.ph).toFixed(1);
  });
  const area = points.length > 1
    ? `${path} L ${x(points.length - 1).toFixed(1)} ${H - PB} L ${x(0).toFixed(1)} ${H - PB} Z`
    : '';

  // Dots, coloured by how the reading was interpreted.
  let dots = '';
  points.forEach((p, i) => {
    const last = i === points.length - 1;
    const r = last ? 5 : 3;
    const stroke = last ? '#D63384' : (DOT[p.level] || '#94808E');
    dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(p.ph).toFixed(1)}" r="${r}" fill="#fff" stroke="${stroke}" stroke-width="${last ? 3 : 2}"><title>${p.iso}: pH ${p.ph.toFixed(1)}</title></circle>`;
    if (p.flagged) {
      dots += `<circle cx="${x(i).toFixed(1)}" cy="${(y(p.ph) - 9).toFixed(1)}" r="1.7" fill="#C8760F"/>`;
    }
  });

  // Date labels: first, last, and a couple in between.
  let labels = '';
  const idxs = new Set([0, points.length - 1]);
  if (points.length > 3) idxs.add(Math.floor((points.length - 1) / 3));
  if (points.length > 3) idxs.add(Math.floor(2 * (points.length - 1) / 3));
  [...idxs].sort((a, b) => a - b).forEach(i => {
    const d = points[i].iso.slice(8, 10).replace(/^0/, '');
    labels += `<text x="${x(i).toFixed(1)}" y="${H - 6}" font-size="8.5" fill="#94808E" text-anchor="middle" font-weight="600">${d}</text>`;
  });

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block" role="img" aria-label="pH readings over time">
    <defs><linearGradient id="phArea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#D63384" stop-opacity=".2"/>
      <stop offset="100%" stop-color="#D63384" stop-opacity="0"/>
    </linearGradient></defs>
    ${bands}${ref}${grid}
    ${area ? `<path d="${area}" fill="url(#phArea)"/>` : ''}
    ${points.length > 1 ? `<path d="${path}" fill="none" stroke="#D63384" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
    ${dots}${labels}
  </svg>`;
}

function emptyState() {
  return `<div class="empty" style="padding:20px 10px">
    <div class="em">◌</div>
    <b>No readings yet</b>
    <p>Log a pH reading and your trend will build here.</p>
  </div>`;
}
