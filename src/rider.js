import * as THREE from 'three';
import { frame } from './human.js';
import { createCloth, LOOSE } from './fabric.js';
import { createActor, FACE } from './motion.js';
import { CHARGE_MAX, GRINDS, TRICKS } from './skate.js';
import { gradeAt, segAt, deckAt, halfAt, pointAt } from './route.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const X = V(1), UP = V(0, 1), Z = V(0, 0, 1);
const DECK = 0.115; // deck surface above the ground
const MAX_LEAN = (27 * Math.PI) / 180; // spec says 18, which barely shows from behind
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (k) => k * k * (3 - 2 * k);

/** Two-bone IK. Returns the middle joint; `end` is pulled in when out of reach. */
function solve(a, end, l1, l2, pole) {
  const dir = end.clone().sub(a), max = (l1 + l2) * 0.997;
  let d = dir.length();
  if (d > max) { end.copy(a).addScaledVector(dir, max / d); d = max; }
  dir.normalize();
  const x = clamp((l1 * l1 - l2 * l2 + d * d) / (2 * d), -l1, l1);
  const bend = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  return a.clone().addScaledVector(dir, x).addScaledVector(bend, Math.sqrt(Math.max(0, l1 * l1 - x * x)));
}

function buildBoard() {
  const board = new THREE.Group(), wheels = [];
  const mat = (color, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const art = document.createElement('canvas'), g = art.getContext('2d');
  art.width = 128; art.height = 512;
  g.fillStyle = '#f2a900'; g.fillRect(0, 0, 128, 512); g.fillStyle = '#14141a'; g.fillRect(0, 0, 128, 74); g.fillRect(0, 438, 128, 74);
  g.fillStyle = '#0b0a1c'; g.save(); g.translate(64, 256); g.rotate(-Math.PI / 2);
  g.font = '800 92px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('NIGHT LINE', 0, 4, 420); g.restore();
  const print = new THREE.CanvasTexture(art); print.colorSpace = THREE.SRGBColorSpace;
  const mats = {
    ply: mat('#e0a869', 0.5), art: mat('#ffffff', 0.35, { map: print, emissive: '#ffffff', emissiveMap: print, emissiveIntensity: 0.25 }), grip: mat('#0c0d12', 0.95),
    metal: mat('#c5ccda', 0.25, { metalness: 1 }), wheel: mat('#dffcff', 0.4, { emissive: '#3cf0ff', emissiveIntensity: 0.7 }),
  };
  const part = (geometry, material, parent = board, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  // Popsicle deck: rounded tips, kicked nose and tail, slight dish. Rows crowd together at the tips.
  const ROWS = 44, COLS = 6, half = (z) => 0.104 * Math.sqrt(Math.max(0, 1 - Math.max(0, (Math.abs(z) - 0.3) / 0.11) ** 2.2)), at = (r, c, lift) => {
    const z = -Math.cos((r / ROWS) * Math.PI) * 0.41, x = (c / COLS * 2 - 1) * half(z), over = Math.max(0, Math.abs(z) - 0.26);
    return [x, DECK - 0.014 + lift + over * over * 2.6 + x * x * 0.7, z];
  };
  const sheet = (lift, flip) => {
    const g = new THREE.BufferGeometry(), p = [], uv = [], ix = [];
    for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) { const q = at(r, c, lift); p.push(...q); uv.push(q[0] / 0.21 + 0.5, 0.5 - q[2] / 0.82); if (r < ROWS && c < COLS) { const i = r * (COLS + 1) + c, k = i + COLS + 1; ix.push(...(flip ? [i, i + 1, k, k, i + 1, k + 1] : [i, k, i + 1, i + 1, k, k + 1])); } }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
    return g;
  };
  part(sheet(0.014, false), mats.grip); part(sheet(0, true), mats.art);
  const rimAt = [], rim = new THREE.BufferGeometry(), rix = [];
  for (const c of [0, COLS]) for (let r = 0; r <= ROWS; r++) { const n = rimAt.length / 3; rimAt.push(...at(r, c, 0), ...at(r, c, 0.014)); if (r < ROWS) rix.push(n, n + 1, n + 2, n + 2, n + 1, n + 3); }
  rim.setAttribute('position', new THREE.Float32BufferAttribute(rimAt, 3)); rim.setIndex(rix); rim.computeVertexNormals(); mats.ply.side = THREE.DoubleSide;
  part(rim, mats.ply);
  for (const z of [-0.21, 0.21]) {
    part(new THREE.BoxGeometry(0.05, 0.035, 0.07), mats.metal, board, 0, DECK - 0.034, z);
    part(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8).rotateZ(Math.PI / 2), mats.metal, board, 0, 0.032, z);
    for (const x of [-0.085, 0.085]) {
      const w = part(new THREE.CylinderGeometry(0.031, 0.031, 0.034, 16).rotateZ(Math.PI / 2), mats.wheel, board, x, 0.031, z);
      part(new THREE.BoxGeometry(0.036, 0.02, 0.02), mats.metal, w); // hub, so the spin is visible
      wheels.push(w);
    }
  }
  return { board, wheels };
}

const WAITING = ['neutral', 'lookLeft', 'shift', 'hair', 'breathe', 'lookRight', 'shake', 'roll', 'stretch', 'dust'], PARTY = ['cheer2', 'dance', 'wave', 'cheer3', 'laugh', 'cheer1'];
const BODY = ['Hips', 'Spine1', 'Spine2', 'Neck', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'Head'];
const LEGS = ['Left', 'Right'];

/** motion: captured clips for standing, celebrating and the small movements nobody can fake. */
export function createRider(scene, human, motion) {
  const root = new THREE.Group(), { board, wheels } = buildBoard();
  root.add(human.model, board);
  scene.add(root);
  const { thigh: THIGH, shin: SHIN, upper: UPPER, fore: FORE, ankle: ANKLE, state: S } = human;

  // Soft contact shadow, which also shows where a jump will land
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { k: { value: 1 } },
    vertexShader: 'varying vec2 v; void main(){ v=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 v; uniform float k; void main(){ float a=max(0.,1.-length(v)); gl_FragColor=vec4(0.,0.,0.,a*k); }',
  }));
  blob.renderOrder = 3; blob.layers.set(1);
  scene.add(blob);

  // The flannel shirt and ponytail hang on rest-pose points: the waist is a measured ring, angles from the front
  const WAIST = [0.099, 0.103, 0.142, 0.156, 0.16, 0.16, 0.136, 0.158, 0.16, 0.156, 0.142, 0.103];
  const ring = (angle, out) => {
    const u = ((((angle / (Math.PI * 2)) % 1) + 1) % 1) * 12, i = Math.floor(u), rad = WAIST[i % 12] + (WAIST[(i + 1) % 12] - WAIST[i % 12]) * (u - i) + out;
    return V(Math.sin(angle) * rad, 0.985, Math.cos(angle) * rad);
  };
  const cloth = createCloth(scene, { ring, tie: V(0, 1.69, -0.172), place: (bone, p) => human.carry(bone, p).applyQuaternion(root.quaternion).add(root.position) });

  const a = {}; // animation state
  const reset = () => Object.assign(a, {
    hip: 0.78, hipV: 0, pitch: 0, pop: 1, phase: 0, push: 0, air: 0, grind: 0, crouch: 0, tuck: 0, slide: 0, grab: 0, flip: 0, idle: 1, reach: 0, stairs: 0,
    gy: 0, gp: 0, gr: 0, gs: 0, lastY: null, time: 0, soft: {}, springs: {}, arms: null, speed: null, force: V(), wind: 0, off: 0, role: null,
  });
  reset();

  /** Follow target like a weight on a spring: hz is how quick, loose below 1 overshoots and settles. */
  function spring(name, target, hz, loose, dt) {
    const s = (a.springs[name] ??= { x: target, v: 0 }), w = hz * 6.2832, n = Math.max(1, Math.ceil(dt * 180)), h = dt / n;
    for (let i = 0; i < n; i++) { s.v += ((target - s.x) * w * w - 2 * loose * w * s.v) * h; s.x += s.v * h; }
    return s.x;
  }
  const kick = (name, v) => { if (a.springs[name]) a.springs[name].v += v; };
  /** Slow, never quite repeating drift, about -1..1. */
  const drift = (seed, rate) => Math.sin(a.time * rate + seed) * 0.6 + Math.sin(a.time * rate * 1.73 + seed * 2.1) * 0.4;

  // Off the board she is a recorded person: waiting on the plaza, or celebrating at the harbor
  const inTurn = (list) => (was) => list[(list.indexOf(was) + 1) % list.length];
  const waiting = createActor(motion, inTurn(WAITING)), party = createActor(motion, inTurn(PARTY));
  let blinkAt = 2, lidded = 0;
  function actOut(dt, r) {
    const how = r.showing ? 'wait' : r.finished && r.speed < 0.8 ? 'party' : null;
    if (how) { if (a.role !== how) { a.role = how; (how === 'party' ? party : waiting).cut(how === 'party' ? 'cheer1' : 'neutral'); } }
    a.off = how === 'wait' ? 1 : damp(a.off, how ? 1 : 0, how ? 3.2 : 12, dt);
    if (a.off < 0.004) return;
    const actor = a.role === 'party' ? party : waiting, f = r.stance, turn = FACE(f), back = turn.clone().invert(), w = a.off * a.off * (3 - 2 * a.off), q = Q();
    actor.update(dt);
    const want = (bone) => turn.clone().multiply(actor.turn(bone, q)).multiply(back).multiply(turn).multiply(human.restQ(bone)), was = {};
    for (const n of [...BODY, 'Spine', ...LEGS.flatMap((k) => [`${k}UpLeg`, `${k}Leg`, `${k}Foot`, `${k}Toe`])]) was[n] = S[n].q.clone();
    // She has stepped off toward the way she faces; one foot rests on the board while she waits
    const spot = actor.sway(V()).applyQuaternion(turn).add(V(f * (a.role === 'party' ? 0.42 : -0.1), 0.925, a.role === 'party' ? 0 : 0.17));
    human.moveHips(S.Hips.p.clone().lerp(spot, w));
    human.set('Hips', was.Hips.slerp(want('Hips'), w)); human.set('Spine', was.Spine.slerp(turn.clone().multiply(actor.turn('Hips', q)).multiply(human.restQ('Spine')), w));
    for (const n of BODY.slice(1)) human.set(n, was[n].slerp(want(n), w));
    for (const k of LEGS) {
      for (const part of ['UpLeg', 'Leg', 'Foot']) human.set(k + part, was[k + part].slerp(want(k + part), w));
      human.set(`${k}Toe`, was[`${k}Toe`].slerp(turn.clone().multiply(human.restQ(`${k}Toe`)), w));
    }
    if (a.role === 'wait') {
      const k = f > 0 ? 'Left' : 'Right', socket = human.at(`${k}UpLeg`), ankle = V(f * 0.16, DECK + ANKLE + 0.004, -0.1), pole = V(f, 0.15, -0.35), knee = solve(socket, ankle, THIGH, SHIN, pole), toe = V(f, 0, -0.42).normalize();
      human.aim(`${k}UpLeg`, `${k}Leg`, knee.clone().sub(socket), pole); human.aim(`${k}Leg`, `${k}Foot`, ankle.clone().sub(human.at(`${k}Leg`)), pole);
      human.turn(`${k}Foot`, frame(UP, toe)); human.turn(`${k}Toe`, frame(UP, toe));
      board.position.set(f * 0.2, 0, -0.02); board.rotation.set(0, 0.06 * f, 0);
    }
  }
  function blink(dt) {
    blinkAt -= dt;
    if (blinkAt < -0.17) blinkAt = 1.2 + Math.random() * 3.8;
    const shut = blinkAt < 0 ? Math.sin(Math.min(1, -blinkAt / 0.17) * Math.PI) : 0;
    if (shut !== lidded) { lidded = shut; human.blink(shut); }
  }

  // Posed looking down -Z (travel). f = +1 rides left foot first facing +X, -1 is switch: everything mirrors.
  function pose(dt, r, view, height) {
    a.time += dt;
    const f = r.stance, side = (x) => x * f, grade = r.grade, onStairs = segAt(r.s).kind === 'stairs' && !r.air && !r.grind, fast = clamp(r.speed / 8, 0, 1.3);
    const ease2 = (name, on, rate) => (a[name] = damp(a[name], on ? 1 : 0, rate, dt));
    ease2('push', r.pushing && r.charge === 0, 7); ease2('air', r.air, 11); ease2('grind', r.grind, 11); ease2('tuck', r.tucked && r.charge === 0, 3.5); ease2('slide', r.sliding, 9);
    ease2('grab', r.grab > 0, 15); ease2('flip', r.trick, r.trick ? 30 : 14); ease2('stairs', onStairs, 8); ease2('idle', r.speed < 0.6 && !r.air && !r.pushing, 3);
    a.crouch = damp(a.crouch, r.charge / CHARGE_MAX, 16, dt);
    // Legs reach for the ground just before it arrives
    ease2('reach', r.air && r.vy < 0 && !r.trick && r.grab === 0 && height < -r.vy * 0.24 + 0.15, 16);
    a.pop += dt;
    const old = a.phase;
    a.phase = a.push > 0.05 ? (a.phase + dt / 0.92) % 1 : 0.6;
    const cycle = r.pushing && old < 0.08 && a.phase >= 0.08; // foot plants: one push sound
    const P = a.phase, down = P < 0.44, sweep = down ? P / 0.44 : (P - 0.44) / 0.56, drive = down ? Math.sin(sweep * Math.PI) * a.push : 0, stride = Math.sin(P * 6.2832 - 0.35) * a.push;

    // Grind style eases in and out
    const grind = GRINDS[r.style] ?? GRINDS[0], on = r.grind ? 1 : 0;
    a.gy = damp(a.gy, on * grind.yaw * r.grindSide, 10, dt); a.gp = damp(a.gp, on * grind.pitch, 10, dt); a.gr = damp(a.gr, on * grind.roll * f, 10, dt); a.gs = damp(a.gs, on * grind.shift, 10, dt);
    const across0 = Math.abs(Math.sin(a.gy)), wobble = a.grind * (0.6 + 0.4 * drift(3, 2.1)); // 1 when the board lies across the rail; how hard balance is fought for
    // Lean: the board tips first, hips follow, shoulders last
    const wantLean = r.grind ? drift(1, 6.5) * 0.06 + a.gr : r.edge * MAX_LEAN * clamp(r.speed / 6, 0.15, 1) * (r.air ? 0.5 : 1);
    const edge = spring('edge', wantLean, 3.4, 0.8, dt), lean = spring('lean', wantLean, 2.2, 0.62, dt), lag = spring('lag', wantLean, 1.5, 0.55, dt);
    const extra = r.spin + f * 1.25 * a.slide + a.gy; // whole body yaw away from travel: air spins, powerslides
    root.rotation.y = view.heading + extra;
    root.translateZ(a.gs); root.position.y -= 0.085 * across0; // slides sit on the wood, not the wheels

    // Board: follows the ground, noses up on the pop, flips under the feet
    const popping = a.pop < 0.22 ? Math.sin((a.pop / 0.22) * Math.PI) * 0.85 : 0;
    a.pitch = damp(a.pitch, r.air ? popping + clamp(r.vy * 0.03, -0.25, 0.22) : Math.atan(grade) * Math.cos(extra) + (r.grind ? drift(5, 5) * 0.03 + a.gp : 0), r.air ? 26 : 16, dt);
    const rattle = (onStairs ? 0.035 : 0.003) * fast * (r.air || r.grind ? 0 : 1);
    board.rotation.set(a.pitch + Math.sin(a.time * 61) * rattle, 0, edge * (r.air ? 0.5 : 0.8) + Math.sin(a.time * 47) * rattle * 0.8);
    let flick = 0;
    const steady = board.quaternion.clone(), lift = Math.abs(Math.sin(a.time * 53)) * rattle * 0.6 + 0.3 * a.grab;
    if (r.trick) {
      const t = TRICKS[r.trick.i], k = ease(Math.min(1, r.trick.p));
      flick = Math.sin(Math.min(1, r.trick.p) * Math.PI);
      board.quaternion.multiply(Q().setFromAxisAngle(UP, f * t.yaw * 2 * Math.PI * k)).multiply(Q().setFromAxisAngle(Z, f * t.roll * 2 * Math.PI * k));
    }
    const pivot = V(0, 0.08 * (1 - Math.min(1, Math.abs(a.gp) * 5)), clamp(a.gp * 5, -1, 1) * 0.21); // turns about its middle, or the truck that is on the rail
    board.position.copy(pivot).add(V(0, lift - 0.03 * flick, 0)).sub(pivot.clone().applyQuaternion(board.quaternion));
    wheels.forEach((w) => { w.rotation.x -= (r.grind || r.sliding ? 0 : r.speed / 0.031) * dt * 0.25; });

    // Hips ride on a damped spring; the ground moving under the board loads it
    const y = view.y, moved = a.lastY === null ? 0 : y - a.lastY, expected = r.air ? moved : r.speed * grade * dt;
    a.lastY = y;
    if (!r.air && Math.abs(moved) < 0.4) a.hip -= (moved - expected) * 0.7;
    const hangOn = clamp((a.pop - 0.15) / 0.3, 0, 1);
    const launchUp = r.air && a.pop < 0.13 ? 1 : 0; // the jump straightens the legs, then the knees come up
    const rest = 0.8 - 0.2 * a.tuck - 0.27 * a.crouch - (launchUp ? -0.08 : (0.17 + 0.08 * hangOn) * a.air * (1 - 0.8 * a.reach)) - 0.11 * a.grind - 0.06 * across0 - 0.14 * a.slide - 0.1 * a.grab - 0.06 * a.flip
      - 0.12 * a.stairs - 0.35 * Math.abs(lean) - 0.075 * drive - 0.07 * a.push + 0.03 * a.idle + drift(2, 1.1) * 0.008 + wobble * drift(7, 3.3) * 0.02;
    const n = Math.max(1, Math.ceil(dt * 240)), soft = r.air ? 200 : 235;
    for (let i = 0; i < n; i++) { a.hipV += ((rest - a.hip) * soft - a.hipV * 17) * (dt / n); a.hip += a.hipV * (dt / n); }
    a.hip = clamp(a.hip, 0.37, 0.91);
    const low = clamp((0.84 - a.hip) / 0.46, 0, 1); // how folded the body is

    const up = V(-Math.sin(lean), Math.cos(lean), 0);
    if (a.slide > 0.01) up.add(V(side(-0.2) * a.slide, 0, 0)).normalize(); // sit back against the slide
    // Shoulders open toward travel and wind up into spins; the hips trail them
    const twist = spring('twist', 0.55 + 0.55 * a.push + 0.28 * stride + 0.4 * a.tuck + 0.2 * a.grind - 0.55 * a.slide + 0.25 * a.idle * drift(4, 0.5) - f * r.edge * 0.32 + clamp(f * r.spinV * 0.1, -0.7, 0.7) - 0.25 * a.crouch, 1.9, 0.6, dt);
    const hipTwist = spring('hipTwist', 0.24 + 0.32 * a.push - 0.2 * stride + 0.15 * a.tuck - f * r.edge * 0.12 + clamp(f * r.spinV * 0.05, -0.35, 0.35), 2.6, 0.7, dt);
    const dirAt = (angle) => V(side(Math.cos(angle)), 0, -Math.sin(angle)), face = dirAt(twist), hipFace = dirAt(hipTwist);
    // Weight sits over the front foot while the back leg pushes, and shifts from foot to foot at rest
    const shift = spring('shift', -0.1 * a.push - 0.05 * drive + 0.3 * a.gp + 0.05 * a.idle * drift(6, 0.7) - 0.05 * a.tuck + 0.04 * a.crouch, 2.4, 0.7, dt);
    const hip = V(0, DECK, 0.03 + shift).addScaledVector(up, a.hip).add(V(side(-0.19 * low + 0.035 * stride - 0.03 * a.idle), lift - 0.26 * a.grab, 0)).addScaledVector(V(-1, 0, 0), (lean - lag) * 0.35);
    const fold = spring('fold', 0.1 + 0.66 * low + 0.95 * a.grab + 0.12 * a.tuck - 0.1 * a.reach, 2.7, 0.55, dt); // chest dips a beat after the knees
    const spine = up.clone().addScaledVector(hipFace, fold).add(V(-(lag - lean) * 0.9, 0, -0.05 - 0.36 * a.tuck - 0.34 * a.push - 0.1 * drive + 0.08 * a.crouch)).normalize();
    const tilt = Q().setFromAxisAngle(hipFace, 0.15 * stride + 0.4 * lean + 0.05 * a.idle * drift(6, 0.7) + wobble * drift(8, 4) * 0.05);
    const hipsR = tilt.clone().multiply(frame(up.clone().lerp(spine, 0.4), hipFace)), breath = Math.sin(a.time * (1.7 + 1.6 * fast)) * (0.014 + 0.012 * a.push);
    const chestR = tilt.clone().invert().slerp(Q(), 0.35).multiply(frame(spine.clone().addScaledVector(face, -breath).normalize(), face));
    // A recorded person's restlessness, laid lightly over the riding pose
    const alive = (bone, k) => motion.turn('neutral', bone, a.time * 1.15, Q()).slerp(Q(), 1 - k);
    chestR.premultiply(alive('Spine2', 0.5 * (1 - 0.6 * a.air)));
    human.moveHips(hip);
    human.turn('Hips', hipsR);
    human.turn('Spine', hipsR); // the thighs hang from this bone
    human.turn('Spine1', hipsR.clone().slerp(chestR, 0.5));
    human.turn('Spine2', chestR);
    // Eyes stay on the road ahead as far as the neck allows; at rest she looks around
    const glance = spring('glance', a.idle * drift(9, 0.33) * 0.75 + 0.25 * r.edge * (1 - a.idle), 1.3, 0.8, dt), gaze = -extra - glance;
    const look = V(-Math.sin(gaze), 0, -Math.cos(gaze)), turnTo = clamp(face.dot(look), -1, 1);
    if (turnTo < 0.15) look.addScaledVector(face, 0.9 - turnTo).normalize();
    look.y = spring('nod', -0.06 - 0.16 * a.air - 0.22 * a.flip - 0.12 * a.grind + 0.05 * a.tuck, 2.4, 0.5, dt);
    const headR = frame(spine.clone().lerp(UP, 0.72).add(V((lag - lean) * 0.4, 0, 0)), look).premultiply(alive('Head', 0.45));
    human.turn('Neck', chestR.clone().slerp(headR, 0.2)); // carries the collarbones, so it turns only a little
    human.turn('Head', headR);

    // Feet: over the bolts and on the tail. The back foot sweeps the road, rolls off its toes and swings through; both lift for flips.
    const names = f > 0 ? ['Left', 'Right'] : ['Right', 'Left'];
    const deckMove = new THREE.Matrix4().compose(pivot.clone().add(V(0, lift, 0)).sub(pivot.clone().applyQuaternion(steady)), steady, V(1, 1, 1)), boardUp = UP.clone().applyQuaternion(steady);
    const feet = [V(side(-0.02), DECK, -0.21), V(side(-0.02), DECK, 0.27)].map((p) => p.applyMatrix4(deckMove)), toes = [V(side(1), 0, -0.45 - 0.5 * a.push), V(side(1), 0, 0.12)];
    let planted = 0, heel = 0;
    if (a.push > 0.02) {
      const k = ease(sweep), arc = Math.sin(k * Math.PI);
      const road = V(side(0.2 + (down ? 0 : 0.05 * arc)), down ? 0 : arc * 0.2 + 0.03, down ? -0.24 + sweep * 0.84 : 0.6 - k * 0.84);
      heel = down ? clamp((sweep - 0.55) / 0.45, 0, 1) : 1 - k; // toe-off, relaxing through the swing
      road.y += heel * 0.06 - road.z * Math.tan(a.pitch);
      feet[1].lerp(road, a.push);
      toes[1].lerp(V(side(0.1), -heel * 0.95 + (down ? 0 : 0.25 * arc * k), -1), a.push);
      planted = a.push;
    }
    if (a.flip > 0.01) {
      feet[0].add(V(side(-0.15) * flick, 0.2 * a.flip + 0.08 * flick, -0.09 * flick)); feet[1].add(V(side(0.04) * flick, 0.24 * a.flip, 0.06 * flick));
      toes[0].y -= 0.5 * flick; toes[1].y -= 0.2 * flick;
    }
    names.forEach((n0, i) => {
      const socket = human.at(`${n0}UpLeg`), ankle = feet[i].clone().addScaledVector(i ? boardUp.clone().lerp(UP, planted) : boardUp, ANKLE), toe = toes[i].normalize();
      const pole = toe.clone().setY(0).multiplyScalar(0.8).add(V(side(0.35 + 0.3 * lean * f), 0.15, (i ? 0.32 + 0.12 * low : -0.45 - 0.1 * low) * (1 - (i ? planted : 0))));
      const knee = solve(socket, ankle, THIGH, SHIN, pole);
      human.aim(`${n0}UpLeg`, `${n0}Leg`, knee.clone().sub(socket), pole);
      human.aim(`${n0}Leg`, `${n0}Foot`, ankle.clone().sub(human.at(`${n0}Leg`)), pole);
      human.turn(`${n0}Foot`, frame(V().crossVectors(toe, V().crossVectors(i ? UP : boardUp, toe)).normalize(), toe));
      const flat = toe.clone().setY(toe.y * (i ? 1 - 0.8 * heel * planted : 1)).normalize(); // toes stay on the ground as the heel lifts
      human.turn(`${n0}Toe`, frame(V().crossVectors(flat, V().crossVectors(UP, flat)).normalize(), flat));
    });

    // Arms: weights on springs that throw, trail and catch the balance, or a hand on the board
    const across = V().crossVectors(UP, face).multiplyScalar(-f); // front shoulder -> back shoulder is +across
    const hang = a.air * clamp((a.pop - 0.3) / 0.35, 0, 1); // once she is up, the arms come down and in, and paddle for balance
    const throwUp = r.air && a.pop < 0.35 ? Math.sin(Math.min(1, a.pop / 0.35) * Math.PI) : 0;
    names.forEach((n0, i) => {
      const out = i ? 1 : -1, back = i === 1, left = n0 === 'Left';
      const shrug = 0.12 * a.air + 0.1 * a.grind + breath * 2 + 0.12 * throwUp;
      human.turn(`${n0}Shoulder`, chestR.clone().multiply(Q().setFromAxisAngle(Z, (left ? 1 : -1) * shrug)));
      const shoulder = human.at(`${n0}Arm`), swing = -out * stride * 0.3;
      const spread = 0.13 + 0.07 * (1 - a.idle) + 0.06 * a.crouch + 0.15 * a.grind + 0.2 * a.air * (1 - 0.35 * a.flip) - 0.13 * hang + hang * drift(20 + i * 7, 4.2) * 0.05 + 0.18 * a.slide + 0.04 * fast - 0.06 * a.push + wobble * drift(10 + i * 5, 3.1) * 0.08;
      const rise = -0.4 + 0.06 * (1 - a.idle) + 0.24 * a.air + 0.16 * throwUp - hang * (back ? 0.12 : 0.24) + hang * drift(24 + i * 5, 4.7) * 0.07 - 0.1 * a.reach + (back ? 0.02 : 0.2) * a.grind + (back ? 0.12 : 0.34) * a.slide - 0.08 * a.crouch - out * lag * 1.0 * f + wobble * drift(12 + i * 3, 3.7) * 0.2 + 0.1 * flick;
      const hand = shoulder.clone().addScaledVector(across, out * spread).addScaledVector(face, 0.1 + 0.05 * a.idle + swing - 0.22 * a.crouch + 0.04 * a.air).add(V(0, Math.min(0.2, rise + Math.abs(swing) * 0.35), 0));
      if (a.tuck > 0.01) hand.lerp(back ? hip.clone().add(V(side(-0.2), 0.1, 0.12)) : shoulder.clone().add(V(side(0.12), -0.2, -0.42)), a.tuck * 0.85 * (1 - a.air)); // one hand forward, one behind her back
      const holding = a.grab > 0.01 && back === (r.nextTrick % 2 === 1);
      if (holding) hand.lerp(V(side(back ? 0.12 : -0.12), DECK + lift + 0.02, 0.03), a.grab); // indy or melon
      const s = ((a.arms ??= [])[i] ??= { x: hand.clone(), v: V() }), w = (holding ? 5 : 2.3 + 0.5 * i * (1 - a.push)) * 6.2832, m = Math.max(1, Math.ceil(dt * 180)), h = dt / m;
      for (let q = 0; q < m; q++) { s.v.addScaledVector(V().subVectors(hand, s.x), w * w * h).addScaledVector(s.v, -2 * 0.5 * w * h).addScaledVector(a.force, holding ? 0 : -0.16 * h); s.x.addScaledVector(s.v, h); }
      const reach = s.x.clone(), pole = V(0, -0.8, 0).addScaledVector(face, -0.7).addScaledVector(across, out * 0.5);
      const elbow = solve(shoulder, reach, UPPER, FORE, pole);
      human.aim(`${n0}Arm`, `${n0}ForeArm`, elbow.clone().sub(shoulder), pole);
      const wrist = human.aim(`${n0}ForeArm`, `${n0}Hand`, reach.clone().sub(human.at(`${n0}ForeArm`)), pole);
      const flop = clamp(-s.v.y * 0.16, -0.5, 0.5); // the hand trails the forearm
      human.turn(`${n0}Hand`, Q().setFromAxisAngle(V().crossVectors(UP, V().subVectors(reach, elbow).normalize()).normalize(), -flop).multiply(wrist));
    });
    return cycle;
  }

  // Chunky flat soles turn the dress boots into something to skate in
  const soles = Object.fromEntries(['Left', 'Right'].map((n) => {
    const shape = new THREE.Shape(), w = 0.047, l = 0.142;
    shape.moveTo(-w * 0.8, -l + w); shape.absarc(0, -l + w * 0.8, w * 0.8, Math.PI, 0, false); shape.lineTo(w, l - w); shape.absarc(0, l - w, w, 0, Math.PI, false); shape.lineTo(-w * 0.8, -l + w);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.036, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -0.018).rotateX(Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#17171b', roughness: 0.85 })); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m);
    return [n, m];
  }));
  const solids = { legs: [], head: [], trunk: [] };
  let hung = false; // cloth and hair start out hanging straight
  /** Loose tissue, fabric, shirt and hair follow whatever the skeleton just did, posed or ragdoll. */
  function dress(dt) {
    root.updateMatrixWorld();
    const turn = root.quaternion, world = (name) => S[name].p.clone().applyQuaternion(turn).add(root.position), first = !a.speed;
    for (const [region, bone, stiff, drag, most] of LOOSE) {
      const b = (a.soft[region] ??= { at: null, v: V(), x: V(), u: V() }), now = world(bone);
      if (dt <= 0 || !b.at || b.at.distanceTo(now) > 3) { b.at = now; b.v.set(0, 0, 0); b.fresh = true; continue; }
      const v = now.clone().sub(b.at).divideScalar(dt), pull = b.fresh ? V() : b.v.clone().sub(v).divideScalar(dt).clampLength(0, 48);
      b.fresh = false; b.at = now; b.v.copy(v);
      if (region === 'hips') a.force.lerp(pull.clone().negate().applyQuaternion(turn.clone().invert()), 0.35);
      const local = turn.clone().multiply(S[bone].q).multiply(human.restQ(bone).invert()).invert();
      if (region[0] === 'l' || region === 'hood') pull.addScaledVector(v, -0.9); // cloth also streams back in the wind
      pull.applyQuaternion(local);
      if (region === 'chest' || region === 'hips') pull.multiply(V(0.4, 1, 0.45)); // mostly up and down
      b.calm = (b.calm ??= V()).lerp(pull, 1 - Math.exp(-3.5 * dt)); pull.addScaledVector(b.calm, -0.8); // a long free fall settles instead of pinning the spring
      const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
      for (let i = 0; i < n; i++) { b.u.addScaledVector(pull, h).addScaledVector(b.x, -stiff * h).multiplyScalar(1 - drag * h); b.x.addScaledVector(b.u, h); }
      const far = b.x.length();
      human.soft.offsets[region].copy(b.x).multiplyScalar(1 / (1 + far / most)); // eases toward its reach, never hits it
    }
    const flow = a.soft.hips.v.length();
    a.speed = flow; if (first) a.wind = 0;
    a.wind = damp(a.wind, clamp(flow / 13, 0.05, 1.25), 4, dt);
    human.soft.wind.value = a.wind; human.soft.time.value = a.time += doll ? dt : 0;
    const cap = (name, r0) => ({ a: world(name[0]), b: world(name[1]), r: r0 });
    solids.legs = [cap(['LeftUpLeg', 'RightUpLeg'], 0.125), ...['Left', 'Right'].flatMap((n) => [cap([`${n}UpLeg`, `${n}Leg`], 0.098), cap([`${n}Leg`, `${n}Foot`], 0.07)])];
    solids.trunk = [...solids.legs, { a: world('Hips'), b: world('Spine2'), r: 0.142 }];
    for (const n of ['Left', 'Right']) { // rubber soles go where the feet go
      const x = n === 'Left' ? 0.134 : -0.134;
      soles[n].position.copy(human.carry(`${n}Foot`, V(x, 0.017, 0.012))).applyQuaternion(turn).add(root.position);
      soles[n].quaternion.copy(turn).multiply(S[`${n}Foot`].q).multiply(human.restQ(`${n}Foot`).invert()).multiply(Q().setFromAxisAngle(UP, Math.sign(x) * 0.2));
    }
    const skull = human.carry('Head', V(0, 1.62, -0.05)).applyQuaternion(turn).add(root.position);
    solids.head = [{ a: skull, b: skull, r: 0.112 }, { a: world('Spine2'), b: world('Neck'), r: 0.135 }, { a: world('Neck'), b: skull, r: 0.066 }];
    if (!hung) { hung = true; cloth.drape(); }
    cloth.update(Math.min(dt, 0.05), solids);
  }

  // Ragdoll parts, and which part carries each bone
  const CARRY = { Hips: 'hips', Spine: 'hips', Spine1: 'chest', Spine2: 'chest', Neck: 'chest', Head: 'head', LeftShoulder: 'chest', RightShoulder: 'chest' };
  for (const n of ['Left', 'Right']) Object.assign(CARRY, { [`${n}Arm`]: `${n}Upper`, [`${n}ForeArm`]: `${n}Fore`, [`${n}Hand`]: `${n}Fore`, [`${n}UpLeg`]: `${n}Thigh`, [`${n}Leg`]: `${n}Shin`, [`${n}Foot`]: `${n}Shin` });
  let doll = null;

  return {
    root, board, human,
    reset() { reset(); doll = null; hung = false; root.rotation.set(0, 0, 0); root.position.set(0, 0, 0); blob.visible = true; },
    on(type, v) {
      if (type === 'ollie') { a.pop = 0; a.hipV += 2.6; kick('fold', -2.2); kick('nod', 0.8); }
      if (type === 'land') { const hit = Math.min(5.5, v * 0.55); a.hipV -= hit; kick('fold', hit * 0.55); kick('nod', -hit * 0.35); a.arms?.forEach((s) => { s.v.y -= hit * 0.75; }); }
      if (type === 'grind') { a.hipV -= 1.4; kick('fold', 1); }
      if (type === 'wall') { kick('lean', -2.4); kick('twist', 2.5); }
    },
    /** view: interpolated { x, y, z, heading }. Returns true when a push stroke lands. */
    update(dt, r, view) {
      root.position.set(view.x, view.y, view.z);
      root.rotation.set(0, view.heading, 0);
      const deck = r.t < halfAt(r.s) + 0.1 ? deckAt(r.s) : null, h = deck === null ? 9 : view.y - deck;
      const cycle = pose(dt, r, view, h);
      actOut(dt, r); blink(dt);
      dress(dt);
      blob.visible = h < 6;
      if (deck !== null) {
        pointAt(r.s, r.t, deck + 0.02, blob.position);
        blob.rotation.set(Math.atan(gradeAt(r.s)), root.rotation.y, 0, 'YXZ');
        blob.scale.set(0.8 + h * 0.25, 1, 1.3 + h * 0.25);
        blob.material.uniforms.k.value = 0.8 / (1 + h * 0.8);
      }
      return cycle;
    },
    /** Hand the body to physics. Returns world-space parts (Y along each limb) and joint points. */
    release() {
      root.updateMatrixWorld(true);
      blob.visible = false;
      const turn = root.quaternion.clone(), at = (n) => S[n].p.clone().applyQuaternion(turn).add(root.position);
      const world = {};
      for (const n in CARRY) world[n] = { p: at(n), q: turn.clone().multiply(S[n].q) };
      const parts = {}, joints = { waist: at('Spine1'), neck: at('Neck') };
      const facing = Z.clone().applyQuaternion(root.quaternion);
      const put = (name, from, to) => { parts[name] = { position: from.clone().lerp(to, 0.5), quaternion: frame(to.clone().sub(from), facing), length: from.distanceTo(to) }; };
      const skull = at('Head').add(V(0, 0.2, 0));
      put('hips', at('Hips').add(V(0, -0.08, 0)), at('Spine1')); put('chest', at('Spine1'), at('Neck')); put('head', at('Neck'), skull);
      for (const n of ['Left', 'Right']) {
        put(`${n}Thigh`, at(`${n}UpLeg`), at(`${n}Leg`)); put(`${n}Shin`, at(`${n}Leg`), at(`${n}Foot`));
        put(`${n}Upper`, at(`${n}Arm`), at(`${n}ForeArm`)); put(`${n}Fore`, at(`${n}ForeArm`), at(`${n}Hand`));
        Object.assign(joints, { [`${n}Hip`]: at(`${n}UpLeg`), [`${n}Knee`]: at(`${n}Leg`), [`${n}Shoulder`]: at(`${n}Arm`), [`${n}Elbow`]: at(`${n}ForeArm`) });
      }
      const carried = {};
      for (const n in CARRY) {
        const p = parts[CARRY[n]], inv = p.quaternion.clone().invert();
        carried[n] = { part: p, q: inv.clone().multiply(world[n].q), offset: world[n].p.clone().sub(p.position).applyQuaternion(inv) };
      }
      board.matrixWorld.decompose(board.position, board.quaternion, board.scale);
      root.position.set(0, 0, 0); root.rotation.set(0, 0, 0);
      parts.board = board;
      doll = carried;
      return { parts, joints };
    },
    /** Pose the skeleton from the ragdoll parts. */
    follow(dt) {
      const { part, offset } = doll.Hips;
      human.moveHips(offset.clone().applyQuaternion(part.quaternion).add(part.position));
      for (const n in CARRY) human.set(n, doll[n].part.quaternion.clone().multiply(doll[n].q));
      dress(dt);
    },
  };
}
