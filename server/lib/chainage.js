/**
 * Chainage interval algebra.
 *
 * Chainage is the distance along a road, written km+m ("12+300" = 12,300 m).
 * Every stretch in this system is a half-open integer interval of metres
 * [fromM, toM). All maths is done on integers so overlaps are exact.
 */

const CHAINAGE_RE = /^\s*(\d{1,3})\s*\+\s*(\d{1,3})\s*$/;

/** Parse "12+300", "0+000" or a plain metre count ("12300") into metres. */
export function parseChainage(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  const m = CHAINAGE_RE.exec(text);
  if (m) {
    const metres = Number(m[2]);
    if (metres >= 1000) return NaN;
    return Number(m[1]) * 1000 + metres;
  }
  if (/^\d+$/.test(text)) return Number(text);
  return NaN;
}

/** Format metres as "12+300" (km + zero padded metres). */
export function fmtChainage(metres) {
  const sign = metres < 0 ? '-' : '';
  const abs = Math.abs(Math.round(metres));
  const km = Math.floor(abs / 1000);
  const m = abs % 1000;
  return `${sign}${km}+${String(m).padStart(3, '0')}`;
}

/** Format metres as kilometres with three decimals, e.g. 12.300. */
export function fmtKm(metres) {
  return (Math.round(metres) / 1000).toFixed(3);
}

/** "12+000 to 12+500" with an en dash for prose. */
export function fmtRange(fromM, toM) {
  return `${fmtChainage(fromM)}–${fmtChainage(toM)}`;
}

function norm(intervals) {
  const out = [];
  for (const iv of intervals) {
    if (!iv) continue;
    const a = Number(Array.isArray(iv) ? iv[0] : iv.fromM);
    const b = Number(Array.isArray(iv) ? iv[1] : iv.toM);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    out.push([Math.round(a), Math.round(b)]);
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

/** Merge overlapping/adjacent intervals into the minimal covering set. */
export function union(intervals) {
  const sorted = norm(intervals);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Total covered metres, counting overlaps once. */
export function coveredLength(intervals) {
  return union(intervals).reduce((sum, [a, b]) => sum + (b - a), 0);
}

/** True when the union of `intervals` fully covers [fromM, toM). */
export function covers(intervals, fromM, toM) {
  return subtract([fromM, toM], intervals).length === 0;
}

/** Parts of [fromM, toM) that are NOT covered by `intervals`. */
export function subtract(range, intervals) {
  let [start, end] = Array.isArray(range) ? range : [range.fromM, range.toM];
  if (end <= start) return [];
  const holes = union(intervals);
  const gaps = [];
  for (const [a, b] of holes) {
    if (b <= start) continue;
    if (a >= end) break;
    if (a > start) gaps.push([start, Math.min(a, end)]);
    start = Math.max(start, b);
    if (start >= end) break;
  }
  if (start < end) gaps.push([start, end]);
  return gaps;
}

/** Intersection of a list of interval sets and a window. */
export function clip(intervals, fromM, toM) {
  const out = [];
  for (const [a, b] of norm(intervals)) {
    const s = Math.max(a, fromM);
    const e = Math.min(b, toM);
    if (e > s) out.push([s, e]);
  }
  return out;
}

/** Every overlapping pair between two interval lists. */
export function overlaps(a, b) {
  const out = [];
  for (const [x1, x2] of norm(a)) {
    for (const [y1, y2] of norm(b)) {
      const s = Math.max(x1, y1);
      const e = Math.min(x2, y2);
      if (e > s) out.push([s, e]);
    }
  }
  return out;
}

/** Build the complement of approved stretches inside a package, for the strip view. */
export function gapsWithin(startM, endM, intervals) {
  return subtract([startM, endM], intervals);
}
