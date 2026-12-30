import * as THREE from 'three';

const Y90 = Math.PI / 2;

/**
 * Motion-capture clips recorded for this skeleton (Microsoft Rocketbox, MIT). Rotations are stored as turns away from the
 * rest pose, facing +Z, so they can be laid over the procedural pose bone by bone.
 */
export async function loadMotion() {
  const data = await (await fetch(`${import.meta.env.BASE_URL}motion.bin`)).arrayBuffer(), size = new DataView(data).getUint32(0, true);
  const { fps, bones, clips } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))), all = new Int16Array(data, 4 + size), stride = bones.length * 4;
  const a = new THREE.Quaternion(), b = new THREE.Quaternion(), v = new THREE.Vector3();
  const spot = (name, t) => { const c = clips[name], f = (((t * fps) % (c.frames - 1)) + c.frames - 1) % (c.frames - 1), i = Math.floor(f); return [c, i, f - i]; };
  return {
    bones,
    length: (name) => (clips[name].frames - 1) / fps,
    /** Turn of a bone at time t. */
    turn(name, bone, t, out) {
      const [c, i, f] = spot(name, t), at = c.at + i * stride + bones.indexOf(bone) * 4;
      return out.copy(a.fromArray(all, at).normalize()).slerp(b.fromArray(all, at + stride).normalize(), f);
    },
    /** Sway of the hips around their average place, in metres. */
    sway(name, t, out) {
      const [c, i, f] = spot(name, t), at = c.at + c.frames * stride + i * 3;
      return out.fromArray(all, at).lerp(v.fromArray(all, at + 3), f).multiplyScalar(1e-4);
    },
  };
}

/** Plays clips one after another with soft cross-fades. next() names the clip to follow. */
export function createActor(motion, next) {
  let now = { name: next(), t: 0 }, last = null, mix = 1;
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), FADE = 0.55;
  return {
    cut(name) { last = null; mix = 1; now = { name, t: 0 }; },
    update(dt) {
      now.t += dt; if (last) last.t += dt;
      mix = Math.min(1, mix + dt / FADE);
      if (now.t > motion.length(now.name) - FADE - 0.05) { last = now; now = { name: next(now.name), t: 0 }; mix = 0; }
    },
    turn(bone, out) { motion.turn(now.name, bone, now.t, out); return last && mix < 1 ? out.slerp(motion.turn(last.name, bone, last.t, q), 1 - mix * mix * (3 - 2 * mix)) : out; },
    sway(out) { motion.sway(now.name, now.t, out); return last && mix < 1 ? out.lerp(motion.sway(last.name, last.t, p), 1 - mix) : out; },
  };
}
export const FACE = (side) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), side * Y90);
