// The one table that drives road, camera, checkpoints, rails, gaps and stairs.
// Positive turn = left (three.js +rotation.y). Forward = (-sin h, 0, -cos h). Lateral t is positive to the right.
const ROWS = [
  [28, 0, 0.0, 'plaza', 'start'],
  [70, 0, -0.16, 'road', 'drop1'],
  [36, 18, -0.12, 'road', 'bendL1'],
  [42, 0, -0.28, 'stairs', 'stairs1'],
  [80, -32, -0.1, 'road', 'sweepR1'],
  [22, 0, 0.08, 'road', 'kicker1'],
  [9, 0, -0.18, 'gap', 'gap1'],
  [40, 0, -0.22, 'road', 'land1'],
  [64, 24, -0.08, 'rail', 'rail1'],
  [55, -40, -0.14, 'road', 'sweepL1'],
  [48, 0, -0.26, 'stairs', 'stairs2'],
  [26, 0, 0.1, 'road', 'kicker2'],
  [11, 0, -0.2, 'gap', 'gap2'],
  [44, 12, -0.18, 'road', 'land2'],
  [90, -18, -0.09, 'road', 'canyon'],
  [72, 8, -0.07, 'rail', 'rail2'],
  [50, 55, -0.11, 'road', 'hairpin'],
  [38, -20, -0.13, 'road', 'alley'],
  [24, 0, 0.09, 'road', 'kicker3'],
  [12, 0, -0.16, 'gap', 'gap3'],
  [58, 0, -0.15, 'road', 'land3'],
  [86, 14, -0.06, 'road', 'final'],
  [45, 0, 0.0, 'plaza', 'finish'],
];
const D = 0.25;
const START_Y = 186;
const HALF = { road: 3.4, rail: 3.4, gap: 3.4, stairs: 3.0, plaza: 8.0 };
const TREAD = 0.34, RISE = 0.17, STEPS = 8;
export const RAIL_H = 0.42;

let acc = 0;
export const segs = ROWS.map(([len, turn, slope, kind, tag]) => {
  const g = { len, turn, slope, kind, tag, s0: acc, s1: (acc += len) };
  if (kind === 'rail') { g.rail0 = g.s0 + len * 0.15; g.rail1 = g.s1 - len * 0.15; }
  return g;
});
export const LENGTH = acc; // 1050 m: what the rows really sum to (the spec text says 1420)
export const seg = (tag) => segs.find((g) => g.tag === tag);
export const FINISH_S = seg('finish').s0 + 10;
/** The spec's four, plus two so that no crash costs more than about ten seconds. */
export const checkpoints = [['start', 'Plaza'], ['land1', 'First gap'], ['sweepL1', 'The bend'], ['land2', 'Canyon'], ['hairpin', 'Hairpin'], ['land3', 'Last gap']].map(([tag, name]) => ({
  tag, name, s: seg(tag).s0, spawn: seg(tag).s0 + (tag === 'start' ? 9 : 4),
}));

const N = LENGTH / D;
const segOf = [], run = [];
for (let i = 0, k = 0, r = 0; i < N; i++) {
  while ((i + 0.5) * D > segs[k].s1) {
    const hard = (g) => g.kind === 'stairs' || g.kind === 'gap';
    if (hard(segs[k]) || hard(segs[k + 1])) r++;
    k++;
  }
  segOf.push(segs[k]); run.push(r);
}
// Box filter. With `split`, never blends across a stairs or gap edge.
const smooth = (get, width, split) => segOf.map((_, i) => {
  const w = Math.round(width / D / 2);
  let sum = 0, n = 0;
  for (let j = Math.max(0, i - w); j <= Math.min(N - 1, i + w); j++) {
    if (split && run[j] !== run[i]) continue;
    sum += get(segOf[j]); n++;
  }
  return sum / n;
});
const curve = smooth((g) => (g.turn * Math.PI) / 180 / g.len, 3);
const slope = smooth((g) => g.slope, 2.5, true);
const half = smooth((g) => HALF[g.kind], 5);

const X = [0], Y = [START_Y], Z = [0], H = [0];
for (let i = 0; i < N; i++) {
  const h = H[i] + (curve[i] * D) / 2;
  X.push(X[i] - Math.sin(h) * D);
  Z.push(Z[i] - Math.cos(h) * D);
  Y.push(Y[i] + slope[i] * D);
  H.push(H[i] + curve[i] * D);
}

const cell = (s) => Math.min(N - 1, Math.max(0, Math.floor(s / D)));
const lerpAt = (a, s) => {
  const i = cell(s), f = Math.min(1, Math.max(0, s / D - i));
  return a[i] + (a[i + 1] - a[i]) * f;
};
export const segAt = (s) => segOf[cell(s)];
export const headingAt = (s) => lerpAt(H, s);
export const curveAt = (s) => curve[cell(s)];
export const halfAt = (s) => half[cell(s)];
export const baseAt = (s) => lerpAt(Y, s);
/** Plazas and their funnels have a parapet on the right; everywhere else the right side is open. */
export const walledAt = (s) => halfAt(s) > 3.45;

/** World point at distance s, lateral t, absolute height y. Extrapolates straight past both ends. */
export function pointAt(s, t, y, out = {}) {
  const h = headingAt(s), over = s - Math.min(LENGTH, Math.max(0, s));
  out.x = lerpAt(X, s) + Math.cos(h) * t - Math.sin(h) * over;
  out.z = lerpAt(Z, s) - Math.sin(h) * t - Math.cos(h) * over;
  out.y = y;
  return out;
}

// Spec rise/tread is steeper than the stairs' slope, so flights of 8 steps alternate with flat landings.
export function stairInfo(g) {
  const drop = -g.slope * g.len, flights = Math.round(drop / (STEPS * RISE));
  const period = g.len / flights;
  return { flights, period, rise: drop / flights / STEPS, landing: period - STEPS * TREAD, tread: TREAD, steps: STEPS, y0: baseAt(g.s0) };
}
for (const g of segs) if (g.kind === 'stairs') g.stairs = stairInfo(g);

/** Only the first kicker has the spec's 0.55 m lift: with it, the later gaps could be cleared without jumping.
 * Height the wheels ride at. On stairs this is the line across the step noses. Null over a gap. */
export function deckAt(s, g = segAt(s)) {
  if (g.kind === 'gap') return null;
  if (g.stairs) {
    const { period, landing, rise, tread, steps, y0, flights } = g.stairs;
    const f = Math.min(flights - 1, Math.max(0, Math.floor((s - g.s0) / period)));
    const u = s - g.s0 - f * period - landing;
    return y0 - rise * (f * steps + Math.min(steps, Math.max(0, u / tread)));
  }
  let y = baseAt(s);
  if (g.tag === 'kicker1') y += 0.55 * Math.max(0, (s - g.s1 + 8) / 8) ** 2;
  return y;
}
/** Rise over run felt by the wheels; stairs use their average slope. */
export function gradeAt(s) {
  const g = segAt(s);
  let v = slope[cell(s)];
  if (g.tag === 'kicker1') v += (0.55 * 2 * Math.max(0, s - g.s1 + 8)) / 64;
  return v;
}
/** Plywood launch ramps: [distance, lateral]. Curved, so they throw the rider up. */
export const RAMP = { len: 3.4, width: 2, height: 0.72 };
export const ramps = [[62, 0.4], [208, -0.8], [430, 0.6], [606, 0.8], [655, -0.8], [888, 0.2], [958, 0]].map(([s, t]) => ({ s, t }));
export const rampHeight = (ramp, s) => RAMP.height * Math.min(1, Math.max(0, (s - ramp.s) / RAMP.len)) ** 2;
export const rampGrade = (ramp, s) => (2 * RAMP.height * Math.min(1, Math.max(0, (s - ramp.s) / RAMP.len))) / RAMP.len;
export const rampAt = (s, t) => ramps.find((p) => s >= p.s && s <= p.s + RAMP.len && Math.abs(t - p.t) < RAMP.width / 2) ?? null;
/** Everything the board can grind: centre rails, stair handrails (reached by jumping) and concrete ledges. */
export const rails = [
  ...segs.filter((g) => g.kind === 'rail').map((g) => ({ kind: 'rail', s0: g.rail0, s1: g.rail1, t: 0, h: RAIL_H })),
  ...segs.filter((g) => g.kind === 'stairs').map((g) => ({ kind: 'handrail', s0: g.s0 + 1.5, s1: g.s1 - 1, t: 1.4, h: 0.95 })),
  ...[[80, 16, -2.1], [225, 16, 2.1], [304, 14, -2.1], [398, 14, 2.1], [548, 16, -2.1], [622, 18, 2.1], [746, 14, -2.1], [905, 18, 2.1], [978, 16, -2.1]]
    .map(([s, len, t]) => ({ kind: 'ledge', s0: s, s1: s + len, t, h: 0.4 })),
];
/** Handrails follow the straight fall of the stairs, not the steps. */
export const railTop = (rail, s) => (rail.kind === 'handrail' ? baseAt(s) : deckAt(s)) + rail.h;
export const railAt = (s, t, reach = 0.38) => rails.find((r) => s >= r.s0 && s <= r.s1 && Math.abs(t - r.t) < reach) ?? null;
