import * as THREE from 'three';
import { soften } from './fabric.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Microsoft Rocketbox "Female_Adult_04" (MIT, see public/rider-LICENSE.txt). Its skeleton names, by body part.
const NAMES = {
  Bip01_Pelvis: 'Hips', Bip01_Spine: 'Spine', Bip01_Spine1: 'Spine1', Bip01_Spine2: 'Spine2', Bip01_Neck: 'Neck', Bip01_Head: 'Head',
  ...Object.fromEntries(['Left', 'Right'].flatMap((side) => Object.entries({
    Clavicle: 'Shoulder', UpperArm: 'Arm', Forearm: 'ForeArm', Hand: 'Hand', Thigh: 'UpLeg', Calf: 'Leg', Foot: 'Foot', Toe0: 'Toe',
  }).map(([bone, part]) => [`Bip01_${side[0]}_${bone}`, side + part]))),
};
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Rotation whose Y axis is `dir` and whose Z axis leans toward `pole`. */
export function frame(dir, pole) {
  const y = dir.clone().normalize(), z = pole.clone().addScaledVector(y, -pole.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V().crossVectors(y, z), y, z));
}

/**
 * The rigged character, posed bone by bone from target directions instead of clips.
 * Pose parents before children. Positions and rotations are in the space of the model's parent.
 */
export async function loadHuman() {
  const { scene: model } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}rider.glb`);
  model.updateMatrixWorld(true);
  const bones = {}, rest = {}, state = {};
  let body;
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false; // its bounds are those of the T-pose
      o.material.envMapIntensity = 0.9;
      if (o.material.name === 'body') body = o;
    }
    if (!o.isBone) return;
    const name = NAMES[o.name];
    if (!name) return;
    bones[name] = o;
    rest[name] = { q: o.getWorldQuaternion(new THREE.Quaternion()), p: o.getWorldPosition(V()) };
  });
  // Loosely curled fingers instead of flat hands
  model.traverse((o) => { if (/Finger[1-4]\d?$/.test(o.name)) o.rotateZ(/Finger\d$/.test(o.name) ? -0.28 : -0.42); });
  const base = { q: bones.Hips.parent.getWorldQuaternion(new THREE.Quaternion()), p: bones.Hips.parent.getWorldPosition(V()) };
  const scale = bones.Hips.parent.getWorldScale(V()).x;
  const parentOf = (name) => state[NAMES[bones[name].parent.name]] ?? base;
  const length = (a, b) => rest[a].p.distanceTo(rest[b].p);
  const restDir = (a, b) => rest[b].p.clone().sub(rest[a].p);

  // Lids are bones of their own: note where they rest, in the head's space
  const lids = [], spinLid = new THREE.Quaternion(), AXIS = V(1, 0, 0);
  for (const side of ['L', 'R']) for (const [part, sign] of [['Top', 0.62], ['Bottom', -0.16]]) {
    const bone = model.getObjectByName(`Bip01_${side}EyeBlink${part}`), eye = model.getObjectByName(`Bip01_${side}Eye`);
    if (bone && eye) lids.push({ bone, sign, eye: eye.getWorldPosition(V()), parent: bone.parent.matrixWorld.clone().invert(), rest: { p: bone.getWorldPosition(V()), local: bone.quaternion.clone(), under: bone.parent.getWorldQuaternion(new THREE.Quaternion()) } });
  }
  const human = {
    model, state, soft: soften(body, bones.Spine2),
    thigh: length('LeftUpLeg', 'LeftLeg'), shin: length('LeftLeg', 'LeftFoot'),
    upper: length('LeftArm', 'LeftForeArm'), fore: length('LeftForeArm', 'LeftHand'),
    /** Height of the ankle joint above the sole. */
    ankle: rest.LeftFoot.p.y,
    moveHips(p) {
      bones.Hips.position.copy(p).sub(base.p).applyQuaternion(base.q.clone().invert()).divideScalar(scale);
    },
    /** Where a bone sits, given its already posed parent. */
    at(name) {
      const parent = parentOf(name);
      return bones[name].position.clone().multiplyScalar(scale).applyQuaternion(parent.q).add(parent.p);
    },
    restQ: (name) => rest[name].q.clone(),
    /** Where a point of the rest pose has been carried by a bone. */
    carry(name, point) {
      return point.clone().sub(rest[name].p).applyQuaternion(rest[name].q.clone().invert()).applyQuaternion(state[name].q).add(state[name].p);
    },
    /** Give a bone its final rotation. */
    set(name, q) {
      const parent = parentOf(name), bone = bones[name], p = human.at(name);
      bone.quaternion.copy(parent.q).invert().multiply(q);
      state[name] = { q: q.clone(), p };
      return state[name];
    },
    /** Eyelids: 0 open, 1 shut. They swing about the eyeballs. */
    blink(shut) { for (const { bone, eye, rest: r, parent, sign } of lids) { spinLid.setFromAxisAngle(AXIS, sign * shut); bone.position.copy(r.p).sub(eye).applyQuaternion(spinLid).add(eye).applyMatrix4(parent); bone.quaternion.copy(r.local).premultiply(r.under.clone().invert().multiply(spinLid).multiply(r.under)); } },
    /** Rotate a bone away from its rest pose by r. */
    turn: (name, r) => human.set(name, r.clone().multiply(rest[name].q)),
    /** Aim a limb bone along dir, with its joint bending toward pole. Returns the rotation from rest. */
    aim(name, next, dir, pole) {
      const restPole = /Arm/.test(name) ? V(0, 0, -1) : V(0, 0, 1);
      const r = frame(dir, pole).multiply(frame(restDir(name, next), restPole).invert());
      human.turn(name, r);
      return r;
    },
  };
  return human;
}
