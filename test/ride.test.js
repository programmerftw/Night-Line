import test from 'node:test';
import assert from 'node:assert/strict';
import { headingAt, rails, railTop, segs, LENGTH, deckAt, seg, checkpoints } from '../src/route.js';
import { cancelCharge, createRide, step, respawn } from '../src/skate.js';
import { evaluateRun } from '../src/results.js';
import { bot } from './bot.js';

function run(control, { until = () => false, ride = createRide(), max = 200 } = {}) {
  const seen = [];
  for (let i = 0; i < max * 120 && !ride.finished && !ride.crashed && !until(ride); i++) {
    step(ride, control(ride));
    for (const e of ride.events.splice(0)) seen.push({ ...e, s: ride.s, tag: segs.find((g) => ride.s <= g.s1).tag });
  }
  return { ride, seen };
}
const at = (tag, extra = 2) => Object.assign(createRide(), { s: seg(tag).s0 + extra, heading: headingAt(seg(tag).s0 + extra), y: deckAt(seg(tag).s0 + extra), speed: 11, started: true });

test('deck is continuous except at gaps and kicker lips', () => {
  for (const [i, g] of segs.entries()) {
    const n = segs[i + 1];
    if (!n || g.kind === 'gap' || n.kind === 'gap') continue;
    assert.ok(Math.abs(deckAt(g.s1, g) - deckAt(n.s0, n)) < 0.01, `${g.tag} -> ${n.tag}`);
  }
  assert.equal(LENGTH, 1050);
});
test('holding only W reaches the first stairs on the road', () => {
  const { ride } = run(() => ({ push: true }), { until: (r) => r.s > seg('stairs1').s0 + 5 });
  assert.equal(ride.crashed, null);
});
test('repeated ollies before the first push cannot generate free speed or points', () => {
  const ride = createRide(), start = ride.s;
  for (let i = 0; i < 3600; i++) step(ride, { ollie: i % 250 < 52 || i % 250 === 60 || i % 250 === 115 });
  assert.deepEqual([ride.s, ride.score, ride.speed, ride.time, ride.charge], [start, 0, 0, 0, 0]);
  step(ride, { push: true });
  assert.ok(ride.time > 0 && ride.speed > 0);
});
test('cancelling a charged ollie on pause does not pop on resume', () => {
  const ride = createRide();
  for (let i = 0; i < 60; i++) step(ride, { push: true, ollie: true });
  assert.ok(ride.charge > 0);
  cancelCharge(ride);
  step(ride, {});
  assert.equal(ride.charge, 0);
  assert.ok(!ride.air && !ride.events.some((e) => e.type === 'ollie'));
});
test('Trick Attack restores banked points and stats, not the section just replayed', () => {
  const ride = createRide('attack');
  run((r) => bot(r, { tricks: true }), { ride, until: (r) => r.checkpoint === 1 });
  assert.ok(ride.checkpoint === 1 && ride.score > 0);
  const saved = [ride.score, ride.perfects, ride.maxCombo, ride.bestJump];
  ride.score += 500; ride.perfects++; ride.maxCombo++; ride.bestJump++;
  respawn(ride);
  assert.deepEqual([ride.score, ride.perfects, ride.maxCombo, ride.bestJump], saved);
  assert.equal(ride.retries, 1);
  assert.equal(ride.mode, 'attack');
});
test('Trick Attack rewards higher scores once; only Time Trial rewards faster times', () => {
  const { ride } = run((r) => bot(r, { tricks: true }), { ride: createRide('attack') });
  assert.ok(ride.finished && ride.score >= 5000);
  const result = evaluateRun(ride, 100, []);
  assert.ok(result.record && result.best === ride.score);
  const ids = result.earned.map((a) => a.id);
  assert.deepEqual(ids, ['harbor', 'perfect', 'combo', 'clean', 'attack']);
  assert.deepEqual(evaluateRun(ride, ride.score, ids), { record: false, best: ride.score, earned: [] });
  const fast = { ...ride, time: 72, retries: 1 };
  assert.ok(!evaluateRun(fast, null, []).earned.some((a) => a.id === 'gold' || a.id === 'clean'));
  const race = { ...fast, mode: 'time' };
  assert.deepEqual(evaluateRun(race, 75, ids).earned.map((a) => a.id), ['gold']);
  assert.equal(evaluateRun(race, 71, []).best, 71);
  assert.equal(evaluateRun(race, 75, []).best, 72);
});
for (const [lane, tricks] of [[0, false], [1.5, false], [0, true]]) test(`full run, lane ${lane}, tricks ${tricks}`, () => {
  const { ride, seen } = run((r) => bot(r, { lane, tricks }));
  console.log('time', ride.time.toFixed(1), 'score', ride.score, seen.map((e) => `${e.type}@${e.tag}`).join(' '));
  assert.ok(ride.finished, `stopped at ${ride.s} ${ride.crashed}`);
  assert.ok(ride.time >= 70 && ride.time <= 90, `${ride.time}s`);
  for (const l of ['land1', 'land2', 'land3']) assert.ok(seen.some((e) => e.type === 'land' && e.tag === l), l);
  if (!lane) assert.ok(seen.some((e) => e.type === 'grind' && e.tag === 'rail1'));
});
const flat = () => Object.assign(at('final', 20), { speed: 12 });
const jump = (air, ride = flat(), charge = 50) => {
  const seen = [];
  const go = (input, n = 1) => { for (let i = 0; i < n; i++) { step(ride, input); seen.push(...ride.events.splice(0)); } };
  go({ ollie: true }, charge); go({});
  for (let i = 0; ride.air && !ride.crashed && i < 400; i++) go(air(i, ride));
  return { ride, seen, combo: seen.find((e) => e.type === 'combo')?.v };
};
test('each Space press in the air flips the board to the next trick', () => {
  const { ride, combo } = jump((i) => ({ ollie: i === 5 || i === 75 }));
  assert.equal(ride.crashed, null);
  assert.deepEqual(combo.names, ['Kickflip', 'Heelflip']);
  assert.equal(combo.multiplier, 2);
  assert.equal(combo.perfect, true);
  assert.equal(ride.score, (100 + 120) * 2 + 100);
  assert.equal(ride.perfects, 1);
});
test('holding Space in the air grabs, and the landing does not pop again', () => {
  const { ride, combo } = jump(() => ({ ollie: true }));
  assert.ok(combo.names.includes('Kickflip') && combo.names.includes('Indy grab'), combo.names.join());
  assert.equal(combo.perfect, false);
  for (let i = 0; i < 60; i++) step(ride, { ollie: true });
  step(ride, {});
  assert.ok(!ride.air);
});
test('a half spin lands in switch', () => {
  const half = jump((i) => ({ left: i < 65 }));
  assert.equal(half.ride.crashed, null);
  assert.equal(half.ride.stance, -1);
  assert.ok(half.combo.names.includes('180 spin'));
});
test('landing sideways crashes, except past the finish line', () => {
  const across = (finished) => { const r = Object.assign(at('final', 20), { air: true, y: deckAt(seg('final').s0 + 20) + 0.02, vy: -3, spin: 1.5, finished }); step(r, { left: true }); return r.crashed; };
  assert.equal(across(false), 'sideways');
  assert.equal(across(true), null);
});
test('a flip with no time to land is refused, so mashing Space survives', () => {
  assert.equal(jump((i, r) => ({ ollie: r.vy < -6 })).ride.crashed, null);
  const { ride } = run((r) => ({ push: true, ollie: Math.floor(r.time * 9) % 2 === 0 }), { until: (r) => r.s > 120 });
  assert.equal(ride.crashed, null);
});
test('a key still held when a rail or ledge ends does not spin the rider into a crash', () => {
  for (const rail of rails) for (const key of ['left', 'right']) {
    const s = rail.s1 - 3, ride = Object.assign(createRide(), { s, t: rail.t, heading: headingAt(s), speed: 11, started: true, grind: true, rail, y: railTop(rail, s) });
    while (ride.grind) step(ride, { [key]: true });
    for (let i = 0; i < 200 && ride.air && !ride.crashed; i++) step(ride, { [key]: true });
    assert.equal(ride.crashed, null, `${rail.kind} at ${rail.s0}, ${key}`);
  }
});
test('the second and third gap need a jump', () => {
  for (const n of [2, 3]) assert.equal(run(() => ({ push: true }), { ride: at(`kicker${n}`), until: (r) => r.s > seg(`land${n}`).s0 + 5 }).ride.crashed, 'gap');
});
test('every ledge can be ridden onto and every handrail jumped onto', () => {
  for (const rail of rails) {
    const jumped = rail.kind === 'handrail', s = rail.s0 + (jumped ? 4 : -1);
    const ride = Object.assign(createRide(), { s, t: rail.t, heading: headingAt(s), speed: 12, started: true, air: jumped, vy: jumped ? -5 : 0, y: jumped ? railTop(rail, s) + 0.4 : deckAt(s) });
    for (let i = 0; i < 60 && !ride.grind; i++) step(ride, {});
    assert.ok(ride.grind && ride.rail === rail, `${rail.kind} at ${rail.s0}`);
    while (ride.grind) step(ride, {});
    for (let i = 0; i < 120 && ride.air; i++) step(ride, {});
    assert.equal(ride.crashed, null, `${rail.kind} at ${rail.s0}`);
  }
});
test('S, A and D change the grind style and stack in one combo', () => {
  const { ride } = run(() => ({}), { ride: at('rail1', 5), until: (r) => r.grind });
  const hold = (input) => { for (let i = 0; i < 20; i++) step(ride, input); };
  for (const input of [{ left: true }, { right: true }, { brake: true }, { brake: true, left: true }, { brake: true, right: true }]) hold(input);
  assert.deepEqual(ride.combo, ['50-50 grind', 'Boardslide', 'Noseslide', '5-0 grind', 'Smith grind', 'Crooked grind']);
});
test('ramps launch the rider', () => {
  const ride = Object.assign(createRide(), { s: 58, t: 0.4, speed: 13, started: true });
  let top = 0;
  for (let i = 0; i < 200 && !ride.crashed; i++) { step(ride, {}); if (ride.air) top = Math.max(top, ride.y - deckAt(ride.s)); }
  assert.ok(top > 1.2 && !ride.crashed, `${top}`);
});
test('ollie leaves the rail', () => {
  const { ride } = run((r) => bot(r), { ride: at('rail1'), until: (r) => r.grind });
  assert.ok(ride.grind);
  for (let i = 0; i < 40; i++) step(ride, { ollie: true });
  step(ride, {});
  assert.ok(ride.air && !ride.grind && ride.vy > 4);
});
test('a gap without speed crashes, and R returns to the checkpoint with the timer kept', () => {
  const ride = Object.assign(at('kicker2', 24), { speed: 5, checkpoint: 2, time: 30 });
  run(() => ({}), { ride });
  assert.equal(ride.crashed, 'gap');
  respawn(ride);
  assert.equal(ride.s, checkpoints[2].spawn);
  assert.ok(ride.speed === 0 && !ride.crashed && ride.time >= 30);
});
test('carving off the open side falls; the left wall holds', () => {
  assert.equal(run(() => ({ push: true, right: true }), { ride: at('drop1', 20) }).ride.crashed, 'fall');
  const { ride } = run(() => ({ push: true, left: true }), { ride: at('drop1', 20), until: (r) => r.s > seg('drop1').s1 });
  assert.equal(ride.crashed, null);
});
test('a full-charge ollie off every kicker is survivable', () => {
  for (const k of [1, 2, 3]) {
    const { ride } = run((r) => ({ ...bot(r), ollie: !r.air && r.s < seg(`gap${k}`).s0 - 0.3 }), { ride: at(`kicker${k}`), until: (r) => r.s > seg(`land${k}`).s0 + 25 });
    assert.equal(ride.crashed, null, `gap${k}`);
  }
});
