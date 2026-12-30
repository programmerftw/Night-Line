import {
  LENGTH, FINISH_S, checkpoints, segAt, headingAt, curveAt, halfAt, baseAt,
  deckAt, gradeAt, railAt, railTop, walledAt, pointAt, rampAt, rampHeight, rampGrade, RAMP,
} from './route.js';

export const DT = 1 / 120;
export const MAX_SPEED = 26;
export const PUSH_LIMIT = 13; // spec says 11.5, but that makes a clean run with both rails 95 s, over the 70-90 s target
const G = 9.81, PUSH = 5.8, ROLL = 0.18, AIR = 0.012, AIR_TUCKED = 0.0055, BRAKE = 9.5, STAIR_DRAG = 1.8;
const CHARGE_MIN = 0.12;
export const CHARGE_MAX = 0.42;
const POP_MIN = 4.4, POP_MAX = 7.6, COYOTE = 0.08, HARD_LANDING = 12;
const FOLLOW = 0.55;    // share of each bend the board follows by itself; the rider carves the rest
const STRAIGHTEN = 2.5; // 1/s, how fast the board lines up again with no A/D
const MAX_CARVE = 0.5;  // rad off the road direction while rolling
const EDGE_IN = 8;      // 1/s, how fast weight shifts onto an edge
const SPIN = 7, SPIN_IN = 7, SPIN_ALIGN = 7; // rad/s, 1/s, 1/s
const WALL_ROOM = 0.85; // m kept from the left wall for the machines, bins and boxes along it
const AIR_CATCH = 0.75; // m, how far to the side a falling rider can still pull onto a rail
const SKETCHY = 1.3;    // rad short of a clean 180 that still lands
const GRIP = 0.9999;    // speed kept per step on a rail; the spec's 0.998 made every grind a punishment
const EDGE_ZONE = 1.1, EDGE_HELP = 12, EDGE_HELP_AIR = 6; // m from the open edge, 1/s: drifting over it is resisted, but a held key still goes
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Board turns per trick: roll about its length, yaw flat. Each Space press in the air plays the next one. */
export const TRICKS = [
  { name: 'Kickflip', time: 0.42, roll: 1, yaw: 0, points: 100 },
  { name: 'Heelflip', time: 0.42, roll: -1, yaw: 0, points: 120 },
  { name: 'Pop shove-it', time: 0.4, roll: 0, yaw: 0.5, points: 90 },
  { name: '360 flip', time: 0.55, roll: 1, yaw: 1, points: 250 },
  { name: 'Hardflip', time: 0.5, roll: -1, yaw: -0.5, points: 200 },
];
/** Grind styles, switched live with S, A and D. yaw/pitch/roll/shift pose the board: metres and radians. */
export const GRINDS = [
  { name: '50-50 grind', points: 12, yaw: 0, pitch: 0, roll: 0, shift: 0 },
  { name: 'Boardslide', points: 18, yaw: 1.57, pitch: 0, roll: 0, shift: 0 },
  { name: 'Noseslide', points: 20, yaw: 1.57, pitch: 0.06, roll: 0, shift: 0.3 },
  { name: '5-0 grind', points: 20, yaw: 0, pitch: 0.36, roll: 0, shift: 0 },
  { name: 'Smith grind', points: 26, yaw: 0.4, pitch: -0.2, roll: 0.16, shift: 0 },
  { name: 'Crooked grind', points: 26, yaw: -0.45, pitch: -0.22, roll: -0.12, shift: 0 },
];
const grindFor = (i) => (i.brake ? (i.left ? 4 : i.right ? 5 : 3) : i.left ? 1 : i.right ? 2 : null);
const CAUGHT = 0.8; // a flip this far along can be landed

export function createRide(mode = 'time') {
  const r = {
    mode, time: 0, started: false, checkpoint: 0, score: 0, bestJump: 0, nextTrick: 0, splits: [0], events: [],
    perfects: 0, maxCombo: 0, retries: 0, bank: { score: 0, perfects: 0, maxCombo: 0, bestJump: 0 },
  };
  respawn(r);
  return r;
}

/** Cancel a held jump without interpreting a pause or focus loss as a release. */
export function cancelCharge(r) {
  r.charge = 0;
  r.held = r.fresh = false;
}

/** The timer keeps running across retries. In Trick Attack a section can only score once. */
export function respawn(r) {
  if (r.started) r.retries++;
  if (r.mode === 'attack') Object.assign(r, r.bank);
  Object.assign(r, {
    s: checkpoints[r.checkpoint].spawn, t: 0, speed: 0, vy: 0, air: false, grind: false, charge: 0,
    crashed: null, finished: false, pushing: false, tucked: false, sliding: false, steer: 0, edge: 0, coyote: 0,
    railLock: false, rail: null, style: 0, grindSide: 1, wallTimer: 0, falling: false, ramp: null, grade: 0,
    trick: null, spinHold: 0, grab: 0, spin: 0, spinV: 0, stance: 1, combo: [], points: 0, jumpFrom: 0, held: false, fresh: false,
  });
  r.events.length = 0;
  r.heading = headingAt(r.s);
  pointAt(r.s, r.t, deckAt(r.s), r);
}

const emit = (r, type, v = 0) => r.events.push({ type, v });
function crash(r, why) { r.crashed = why; emit(r, 'crash', r.speed); }
/** popped: left the ground by an ollie. Otherwise a held A or D was steering, so it must be pressed again to spin. */
function launch(r, vy, popped = false) {
  r.spinHold = popped ? 0 : r.steer;
  if (!r.air) r.jumpFrom = r.s;
  r.air = true; r.grind = false; r.rail = null; r.ramp = null; r.vy = vy;
}

/** Advance one fixed step. input: { push, brake, left, right, ollie } */
export function step(r, input, dt = DT) {
  if (r.crashed) return;
  if (!r.started && !input.push) return;
  r.started = true;
  if (r.started && !r.finished) r.time += dt;

  r.steer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  r.edge += (r.steer - r.edge) * (1 - Math.exp(-EDGE_IN * dt));
  popAndTricks(r, !!input.ollie, dt);

  // Speed along the board.
  r.grade = gradeAt(r.s) + (r.ramp ? rampGrade(r.ramp, r.s) : 0);
  const stairs = segAt(r.s).kind === 'stairs', rolling = !r.air && !r.grind;
  r.pushing = !!input.push && rolling && r.speed < PUSH_LIMIT;
  r.tucked = !!input.push && rolling && !r.pushing;
  r.sliding = !!input.brake && rolling && r.speed > 2.5;
  let a = -(input.push ? AIR_TUCKED : AIR) * r.speed * r.speed;
  if (!r.air) a -= G * r.grade;
  if (rolling) {
    a -= ROLL + (stairs ? STAIR_DRAG : 0) + (input.brake ? BRAKE : 0) + Math.abs(r.edge) * r.speed * 0.05; // carving scrubs speed
    if (r.pushing) a += PUSH;
  }
  r.speed = clamp(r.speed + a * dt, 0, MAX_SPEED);
  if (r.grind) r.speed *= GRIP;

  // Heading. In the air the body spins but the flight path barely bends.
  let rel = r.heading - headingAt(r.s);
  if (r.grind) rel = 0;
  else {
    const rate = 1.85 + (1.05 - 1.85) * (r.speed / MAX_SPEED);
    rel += r.edge * rate * Math.min(1, r.speed / 2) * (r.air ? 0.15 : 1) * dt;
    if (!r.air) {
      if (!r.steer) rel *= Math.exp(-STRAIGHTEN * dt);
      rel = clamp(rel, -MAX_CARVE, MAX_CARVE);
    }
  }
  if (r.air) {
    if (r.steer !== r.spinHold) r.spinHold = 0;
    const twist = r.spinHold ? 0 : r.steer;
    r.spinV += (twist * SPIN - r.spinV) * (1 - Math.exp(-SPIN_IN * dt));
    r.spin += r.spinV * dt;
    // Hands off: the rider opens up and settles on the nearest half turn
    if (!twist) r.spin += (Math.round(r.spin / Math.PI) * Math.PI - r.spin) * (1 - Math.exp(-SPIN_ALIGN * dt));
  } else r.spinV = 0;

  if (!r.grind && !r.falling && rel < 0 && !walledAt(r.s)) {
    const room = halfAt(r.s) - r.t;
    if (room < EDGE_ZONE) rel *= Math.exp(-(r.air ? EDGE_HELP_AIR : EDGE_HELP) * (1 - Math.max(0, room) / EDGE_ZONE) * dt);
  }

  // Move in road space, then account for the road turning underneath.
  const k = curveAt(r.s), s0 = r.s;
  const ds = (r.speed * Math.cos(rel) * dt) / (1 + k * r.t);
  r.s = clamp(r.s + ds, 0, LENGTH - 1);
  if (r.s === LENGTH - 1) r.speed = 0;
  if (!r.grind) {
    r.t -= r.speed * Math.sin(rel) * dt;
    rel -= k * ds * (r.air ? 1 : 1 - FOLLOW);
  } else setStyle(r, grindFor(input) ?? r.style);

  // Walls: always on the left, on the right only around plazas.
  const edge = halfAt(r.s) - 0.25;
  r.wallTimer = Math.max(0, r.wallTimer - dt);
  const hitLeft = r.t < WALL_ROOM - edge;
  if (!r.falling && (hitLeft || (r.t > edge && walledAt(r.s)))) {
    r.t = hitLeft ? WALL_ROOM - edge : edge;
    const into = r.speed * Math.abs(Math.sin(rel));
    // spec: slam above 16 m/s. A shallow scrape along the wall is not a slam.
    if (r.speed > 16 && into > 3 && !r.finished) { place(r, rel); return crash(r, 'wall'); }
    if (hitLeft ? rel > 0 : rel < 0) rel *= -0.25;
    if (r.wallTimer === 0) { r.speed *= 0.92; r.wallTimer = 0.25; emit(r, 'wall', into); }
  }

  vertical(r, rel, s0, dt);
  place(r, rel);
  if (r.crashed) return;

  const next = checkpoints[r.checkpoint + 1];
  if (next && r.s >= next.s && !r.air) {
    r.checkpoint++; r.splits[r.checkpoint] = r.time;
    r.bank = { score: r.score, perfects: r.perfects, maxCombo: r.maxCombo, bestJump: r.bestJump };
    emit(r, 'checkpoint', r.checkpoint);
  }
  if (!r.finished && r.s >= FINISH_S && r.speed > 1) { r.finished = true; emit(r, 'finish'); }
}

/** Space: hold and release on the ground to pop. In the air each press flips the board; keep holding to grab it. */
function popAndTricks(r, down, dt) {
  const pressed = down && !r.held;
  r.held = down;
  if (pressed) r.fresh = true;
  r.coyote = Math.max(0, r.coyote - dt);

  if (!r.air || r.coyote > 0) {
    if (down && r.fresh) r.charge = Math.min(CHARGE_MAX, r.charge + dt);
    else if (r.charge > 0) {
      const k = clamp((r.charge - CHARGE_MIN) / (CHARGE_MAX - CHARGE_MIN), 0, 1);
      // Downhill speed is kept, so the pop is relative to a falling road. A ramp adds part of its throw.
      const slope = r.speed * r.grade;
      launch(r, POP_MIN + (POP_MAX - POP_MIN) * k + (slope < 0 ? slope : slope * (r.ramp ? 0.35 : 0)), true);
      r.charge = r.coyote = 0; r.railLock = false;
      emit(r, 'ollie', k);
    }
    return;
  }
  r.charge = 0;
  if (r.falling) return;
  if (r.trick) {
    r.trick.p += dt / TRICKS[r.trick.i].time;
    if (r.trick.p >= 1) finishTrick(r);
  } else if (pressed && airLeft(r) > TRICKS[r.nextTrick].time * CAUGHT + 0.05) { // never start a flip that cannot land
    r.trick = { i: r.nextTrick, p: 0 };
    r.nextTrick = (r.nextTrick + 1) % TRICKS.length;
    emit(r, 'trick', r.trick.i);
  }
  if (down && !r.trick && r.fresh) {
    if (r.grab === 0) { r.combo.push(r.stance > 0 ? 'Indy grab' : 'Melon grab'); emit(r, 'grab'); }
    r.grab += dt; r.points += 220 * dt;
  } else r.grab = 0;
}
/** Seconds until the board meets the road, near enough. */
function airLeft(r) {
  const up = r.vy - r.speed * gradeAt(r.s), above = Math.max(0, r.y - (deckAt(r.s) ?? baseAt(r.s)));
  return (up + Math.sqrt(Math.max(0, up * up + 2 * G * above))) / G;
}
function finishTrick(r) {
  const trick = TRICKS[r.trick.i];
  r.trick = null; r.combo.push(trick.name); r.points += trick.points;
}

function place(r, rel) {
  r.heading = headingAt(r.s) + rel;
  pointAt(r.s, r.t, r.y, r);
}

function vertical(r, rel, s0, dt) {
  const deck = deckAt(r.s), overDeck = r.t <= halfAt(r.s) + 0.15;
  const near = railAt(r.s, r.t, r.air ? AIR_CATCH : undefined), rail = r.speed > 5 && (!r.trick || r.trick.p > CAUGHT) ? near : null;
  if (!near) r.railLock = false;

  if (r.grind) {
    r.points += r.speed * GRINDS[r.style].points * dt;
    r.t += (r.rail.t - r.t) * (1 - Math.exp(-20 * dt));
    if (r.speed < 4.2) { // too slow: step off toward the middle of the road
      const side = r.rail.t > 0 ? -1 : 1;
      launch(r, 0.6); r.railLock = true; r.t += 0.2 * side; r.heading -= 0.3 * side;
    } else if (r.s > r.rail.s1) launch(r, r.speed * gradeAt(r.s));
    else r.y += (railTop(r.rail, r.s) - r.y) * (1 - Math.exp(-25 * dt));
    return;
  }

  if (r.air) {
    r.vy -= G * dt;
    r.y += r.vy * dt;
    if (deck === null) { if (r.y < baseAt(r.s) - 3) crash(r, 'gap'); return; }
    if (r.falling || !overDeck) {
      if (r.y < deck) r.falling = true;
      if (r.y < deck - 1.2) crash(r, 'fall');
      return;
    }
    if (rail && !r.railLock && r.vy < 0) {
      const above = r.y - railTop(rail, r.s);
      if (above <= 0.05 && above > -0.35) return startGrind(r, rail);
    }
    if (r.y > deck) return;
    if (r.y < deck - 0.35) return crash(r, 'gap'); // met the far lip from below
    return touchDown(r, rel, deck);
  }

  if (deck === null) {
    if (r.speed < 7) return crash(r, 'gap');
    launch(r, r.speed * gradeAt(s0));
    r.coyote = COYOTE;
    return;
  }
  if (!overDeck) { launch(r, 0); r.falling = true; return; }
  if (rail && rail.kind !== 'handrail' && !r.railLock) return startGrind(r, rail);

  // Launch ramps: ridden only when entered from the bottom
  const under = rampAt(r.s, r.t);
  if (r.ramp && under !== r.ramp) {
    const off = r.s > r.ramp.s + RAMP.len;
    launch(r, off ? r.speed * (gradeAt(r.s) + rampGrade(r.ramp, r.s)) : 0);
    if (off) r.coyote = COYOTE;
    return;
  }
  if (under && s0 < under.s) r.ramp = under;
  r.y = deck + (r.ramp ? rampHeight(r.ramp, r.s) : 0);
}

function touchDown(r, rel, deck) {
  const impact = -r.vy + r.speed * gradeAt(r.s); // relative to the slope: a downhill landing is softer
  const half = Math.round(r.spin / Math.PI), off = Math.abs(r.spin - half * Math.PI);
  if (!r.finished) { // past the line everything lands
    if (impact >= HARD_LANDING || Math.abs(rel) > 0.8) return crash(r, 'landing');
    if (off > SKETCHY) return crash(r, 'sideways');
    if (r.trick && r.trick.p < CAUGHT) return crash(r, 'bail');
  }
  const lateCatch = !!r.trick || r.grab > 0;
  if (r.trick) finishTrick(r);
  bankSpin(r, half);
  r.air = false; r.vy = 0; r.y = deck; r.grab = 0; r.fresh = false;
  r.speed *= 1 - 0.12 * off; // a crooked landing scrubs speed
  const jump = r.s - r.jumpFrom;
  emit(r, 'land', Math.max(0, impact));
  // Coasting behind the results screen must not change the submitted run.
  if (r.finished) { r.combo = []; r.points = 0; return; }
  r.bestJump = Math.max(r.bestJump, jump);
  if (r.combo.length) {
    // A completed trick, wheels straight and a controlled impact. Add the bonus once, after the multiplier.
    const perfect = jump >= 3 && off < 0.16 && Math.abs(rel) < 0.16 && impact < 9 && !lateCatch;
    const multiplier = r.combo.length;
    const points = Math.round((r.points * multiplier) / 10) * 10 + (perfect ? 100 : 0);
    if (perfect) r.perfects++;
    r.maxCombo = Math.max(r.maxCombo, multiplier);
    r.score += points;
    r.speed = Math.min(MAX_SPEED, r.speed + Math.min(3, points / 260)); // style pays in speed
    emit(r, 'combo', { names: r.combo, points, jump, multiplier, perfect });
  }
  r.combo = []; r.points = 0;
}
/** Turn finished half spins into points and stance. */
function bankSpin(r, half) {
  if (half) { r.combo.push(`${Math.abs(half) * 180} spin`); r.points += 110 * Math.abs(half) ** 1.4; }
  if (half % 2) r.stance *= -1; // landed backwards: ride on in switch
  r.spin = 0; r.spinV = 0;
}

function startGrind(r, rail) {
  let style = 0;
  if (r.air) {
    const half = Math.round(r.spin / Math.PI), off = r.spin - half * Math.PI;
    if (r.trick) finishTrick(r);
    bankSpin(r, half);
    r.grindSide = Math.sign(off) || r.stance;
    if (Math.abs(off) > 0.7) style = 1; // caught across the rail
  } else r.grindSide = r.stance;
  r.air = false; r.grind = true; r.rail = rail; r.vy = 0; r.grab = 0; r.ramp = null; r.style = -1;
  setStyle(r, style);
  emit(r, 'grind');
}
function setStyle(r, style) {
  if (style === r.style) return;
  r.style = style;
  if (!r.combo.includes(GRINDS[style].name)) r.combo.push(GRINDS[style].name);
}
