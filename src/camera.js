import * as THREE from 'three';
import { deckAt, baseAt, halfAt, headingAt, pointAt, segAt } from './route.js';

// Closer than the spec's 4.4 m, with a narrower lens: she fills about a third of the frame
const BACK = 2.75, ABOVE = 1.42, AHEAD = 9, FOV = 60, FOV_FAST = 76, FOLLOW = 13, CRASH_BACK = 6.5, FOLLOW_CRASH = 2.4;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const TURN = 0.0026, TILT = [-0.3, 0.8], REST = 1.5; // rad per pixel, range of tilt in rad, seconds before the view swings home
const MENU = { angle: 1.571, away: 4.7, wide: 1.3, off: 0.28 }; // off: she stands this far right of the sign's middle, in the gap. Otherwise where the camera stands to frame the sign, and its horizontal view in rad

/** settings: { look: sensitivity, invert, shake }. */
export function createChase(camera, settings) {
  const pos = new THREE.Vector3(), look = new THREE.Vector3(), want = new THREE.Vector3(), aim = new THREE.Vector3();
  const back = new THREE.Vector3(), hipsAt = new THREE.Vector3();
  const turn = { yaw: 0, tilt: 0, toYaw: 0, toTilt: 0, idle: 9 }, spin = new THREE.Quaternion(), side = new THREE.Vector3(), pivot = new THREE.Vector3();
  const steady = () => calm.matches || !settings.shake;
  let roll = 0, air = 0, height = 0, shake = 0, crash = -1, time = 0;
  const apply = () => { camera.position.copy(pos); camera.lookAt(look); camera.rotateZ(roll); };
  const fov = (v, dt) => { camera.fov += (v - camera.fov) * (1 - Math.exp(-5 * dt)); camera.updateProjectionMatrix(); };

  /** Swing the finished shot around the rider by the player's look, staying inside the street. */
  function lookAround(dt, r, view) {
    turn.idle += dt;
    if (turn.idle > REST && r.speed > 2) { const k = Math.exp(-2.2 * dt); turn.toYaw *= k; turn.toTilt *= k; }
    const k = 1 - Math.exp(-14 * dt);
    turn.yaw += (turn.toYaw - turn.yaw) * k; turn.tilt += (turn.toTilt - turn.tilt) * k;
    if (Math.abs(turn.yaw) + Math.abs(turn.tilt) < 0.002) return;
    pivot.set(view.x, view.y + 1.05, view.z);
    side.subVectors(camera.position, pivot).setY(0).normalize().set(side.z, 0, -side.x);
    spin.setFromAxisAngle(camera.up, turn.yaw).multiply(new THREE.Quaternion().setFromAxisAngle(side, -turn.tilt));
    const eye = camera.position.sub(pivot).applyQuaternion(spin), h = headingAt(r.s), across = eye.x * Math.cos(h) - eye.z * Math.sin(h), along = -eye.x * Math.sin(h) - eye.z * Math.cos(h);
    // Slide along the houses instead of going through them
    const half = halfAt(r.s), tag = segAt(r.s).tag, open = tag === 'canyon' || tag === 'alley' ? 1.6 : 9;
    const kept = THREE.MathUtils.clamp(across, 1.05 - half - r.t, half + open - r.t), slip = kept - across;
    eye.x += Math.cos(h) * slip; eye.z -= Math.sin(h) * slip; eye.add(pivot);
    const s = r.s + along, floor = r.t + kept > half ? -Infinity : (deckAt(s) ?? baseAt(s)) + 0.35;
    camera.position.set(eye.x, Math.max(eye.y, floor), eye.z);
    const toward = look.clone().sub(pivot).applyQuaternion(spin).add(pivot).lerp(pivot, Math.min(0.9, Math.abs(turn.yaw) * 1.1 + Math.abs(turn.tilt)));
    camera.lookAt(toward); camera.rotateZ(roll);
  }

  function targets(r, view) {
    const sin = -Math.sin(view.heading), cos = -Math.cos(view.heading);
    // Behind the rider, but kept inside the road so the wall never swallows the camera
    const edge = halfAt(r.s - BACK) - 0.5;
    want.set(view.x - sin * BACK, height + ABOVE, view.z - cos * BACK);
    const mid = pointAt(r.s - BACK, 0, 0), right = pointAt(r.s - BACK, 1, 0);
    const lat = (want.x - mid.x) * (right.x - mid.x) + (want.z - mid.z) * (right.z - mid.z);
    const fix = Math.max(-edge, lat) - lat;
    want.x += (right.x - mid.x) * fix; want.z += (right.z - mid.z) * fix;
    want.y = Math.max(want.y, (deckAt(r.s - BACK) ?? baseAt(r.s - BACK)) + 0.9);
    const ground = deckAt(r.s + AHEAD) ?? baseAt(r.s + AHEAD);
    aim.set(view.x + sin * AHEAD, ground + 0.7 + (height - baseAt(r.s)) * 0.5, view.z + cos * AHEAD);
  }

  return {
    snap(r, view) {
      air = 0; height = view.y; crash = -1; shake = roll = 0; Object.assign(turn, { yaw: 0, tilt: 0, toYaw: 0, toTilt: 0, idle: 9 });
      targets(r, view); pos.copy(want); look.copy(aim); camera.fov = FOV; fov(FOV, 0); apply();
    },
    /** Mouse or trackpad travel in pixels. */
    turn(dx, dy) {
      turn.toYaw = THREE.MathUtils.clamp(turn.toYaw - dx * TURN * settings.look, turn.yaw - Math.PI, turn.yaw + Math.PI);
      turn.toTilt = THREE.MathUtils.clamp(turn.toTilt + dy * TURN * 0.8 * settings.look * (settings.invert ? -1 : 1), ...TILT);
      if (Math.abs(turn.toYaw) > Math.PI) { const full = Math.sign(turn.toYaw) * Math.PI * 2; turn.toYaw -= full; turn.yaw -= full; } // home is always the short way
      turn.idle = 0;
    },
    facing: () => Math.abs(turn.yaw),
    bump(v) { if (!steady()) shake = Math.min(0.12, shake + v); },
    chase(dt, r, view) {
      time += dt;
      // Hold the take-off height for a moment, then follow the arc
      air = r.air ? air + dt : 0;
      if (air === 0 || air > 0.12) height += (view.y - height) * (air > 0 ? 1 - Math.exp(-7 * dt) : 1 - Math.exp(-20 * dt));
      targets(r, view);
      const k = 1 - Math.exp(-FOLLOW * dt);
      pos.lerp(want, k); look.lerp(aim, 1 - Math.exp(-15 * dt));
      shake *= Math.exp(-9 * dt);
      roll += ((steady() ? 0 : r.edge * 0.045 * Math.min(1, r.speed / 10)) - roll) * (1 - Math.exp(-5 * dt)); // bank into carves
      fov(FOV + (FOV_FAST - FOV) * Math.min(1, r.speed / 20), dt);
      apply();
      // Road buzz grows with speed; landings kick
      const buzz = steady() || r.air || r.grind ? 0 : 0.0035 * Math.min(1.5, r.speed / 12) ** 2;
      camera.position.y += Math.sin(time * 70) * shake + Math.sin(time * 97) * buzz;
      camera.position.x += Math.sin(time * 83) * buzz;
      lookAround(dt, r, view);
    },
    impactSpeed(seconds) {
      return steady() ? 1 : 0.35 + 0.65 * THREE.MathUtils.smoothstep(seconds, 0.3, 0.85);
    },
    crash(dt, hips, heading) {
      if (crash < 0) { crash = 0; back.set(Math.sin(heading), 0, Math.cos(heading)); hipsAt.copy(hips); roll = 0; }
      crash += dt;
      if (crash < FOLLOW_CRASH) hipsAt.copy(hips);
      const pullback = steady() ? 1 : THREE.MathUtils.smoothstep(crash, 0, 0.9);
      want.copy(hipsAt).addScaledVector(back, THREE.MathUtils.lerp(BACK + 0.6, CRASH_BACK * 0.94, pullback));
      want.y += 2.2;
      pos.lerp(want, 1 - Math.exp(-4 * dt)); look.lerp(hipsAt, 1 - Math.exp(-8 * dt));
      fov(FOV, dt); apply();
    },
    /** After the line: swing round to her face, keeping her clear of the results on the left. */
    finish(dt, view, stance) {
      const c = Math.cos(view.heading), n = Math.sin(view.heading), to = (side, ahead, y, out) => out.set(view.x + c * side - n * ahead, view.y + y, view.z - n * side - c * ahead);
      to(stance * 3.5, 0.9 * stance, 1.35, want); to(0, -1.42 * stance, 1.12, aim);
      const k = 1 - Math.exp(-1.7 * dt);
      pos.lerp(want, k); look.lerp(aim, k); roll *= 1 - k; fov(47, dt); apply();
    },
    /** Front of the rider with the lit sign behind her; the pointer leans the view a little. */
    menu(dt, t, view) {
      turn.idle += dt;
      const calmDown = Math.exp(-(turn.idle > 0.6 ? 0.9 : 0) * dt), k = 1 - Math.exp(-6 * dt);
      turn.toYaw = THREE.MathUtils.clamp(turn.toYaw * calmDown, -0.32, 0.32); turn.toTilt = THREE.MathUtils.clamp(turn.toTilt * calmDown, -0.1, 0.22);
      turn.yaw += (turn.toYaw - turn.yaw) * k; turn.tilt += (turn.toTilt - turn.tilt) * k;
      const a = view.heading + MENU.angle + (steady() ? 0 : Math.sin(t * 0.17) * 0.05) + turn.yaw;
      pos.set(view.x + Math.sin(a) * MENU.away, view.y + 1.18 + turn.tilt * 3, view.z + Math.cos(a) * MENU.away + MENU.off);
      look.set(view.x - 1, view.y + 1.22, view.z + MENU.off);
      // The sign must fit whatever the window's shape
      camera.fov = Math.min(78, (2 * Math.atan(Math.tan(MENU.wide / 2) / camera.aspect) * 180) / Math.PI); camera.updateProjectionMatrix(); roll = 0; apply();
    },
  };
}
