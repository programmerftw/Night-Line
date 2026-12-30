import { headingAt, segs } from '../src/route.js';

/** Simple autopilot: holds W, steers to the centre, ollies every gap. */
export function bot(r, { tricks = false, ollie = true, lane = 0 } = {}) {
  const rel = r.heading - headingAt(r.s);
  const want = Math.max(-0.3, Math.min(0.3, (r.t - lane) * 0.15));
  const gap = segs.find((g) => g.kind === 'gap' && g.s0 > r.s);
  const d = gap ? gap.s0 - r.s : Infinity;
  return {
    push: true, brake: tricks && r.grind && r.time % 2 > 1, left: !r.air && want - rel > 0.03, right: !r.air && want - rel < -0.03,
    ollie: r.air ? tricks && r.vy > 0 && !r.trick && Math.floor(r.time * 20) % 2 === 0 : ollie && d < 5 && d > 0.6,
  };
}
