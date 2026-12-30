import * as THREE from 'three';
import { deckAt, baseAt, segAt, pointAt, headingAt, halfAt, gradeAt } from './route.js';
import { DT } from './skate.js';

const FIXED = 0, MOVING = 1;
let J = null;
/** Resolves either way: without Jolt the crash uses the simple fallback. */
export const loadJolt = () => import('jolt-physics').then((m) => m.default()).then((j) => { J = j; })
  .catch((e) => console.warn('Jolt unavailable, using the simple crash', e));

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Freeze the ride and hand the rider to physics. Returns { step, hips, dispose }. */
export function startCrash(rider, ride) {
  const doll = rider.release();
  const forward = V(-Math.sin(ride.heading), 0, -Math.cos(ride.heading));
  try {
    if (J) return ragdoll(rider, doll, ride, forward);
  } catch (e) { console.warn('Ragdoll failed, using the simple crash', e); }
  let time = 0;
  return {
    hips: doll.parts.hips.position,
    step(dt) { // drop 1.2 m and tip over
      time += dt;
      const k = Math.min(1, time / 0.5) ** 2, prev = Math.min(1, (time - dt) / 0.5) ** 2;
      for (const p of Object.values(doll.parts)) p.position.y -= 1.2 * (k - prev);
      rider.follow(dt);
    },
    dispose() {},
  };
}

function ragdoll(rider, { parts, joints }, ride, forward) {
  const vec = (v) => new J.Vec3(v.x, v.y, v.z), rvec = (v) => new J.RVec3(v.x, v.y, v.z), quat = (q) => new J.Quat(q.x, q.y, q.z, q.w);
  const settings = new J.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const pairs = new J.ObjectLayerPairFilterTable(2);
  pairs.EnableCollision(FIXED, MOVING); // body parts ignore each other; joints keep them apart
  const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
  layers.MapObjectToBroadPhaseLayer(FIXED, new J.BroadPhaseLayer(0));
  layers.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
  settings.mObjectLayerPairFilter = pairs;
  settings.mBroadPhaseLayerInterface = layers;
  settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 2);
  const jolt = new J.JoltInterface(settings);
  J.destroy(settings);
  const system = jolt.GetPhysicsSystem(), bodies = system.GetBodyInterface();

  const add = (shape, pos, rot, moving, friction, restitution) => {
    const p = rvec(pos), q = quat(rot);
    const c = new J.BodyCreationSettings(shape, p, q, moving ? J.EMotionType_Dynamic : J.EMotionType_Static, moving ? MOVING : FIXED);
    c.mFriction = friction; c.mRestitution = restitution;
    if (moving) { c.mMotionQuality = J.EMotionQuality_LinearCast; c.mLinearDamping = 0.05; c.mAngularDamping = 0.35; }
    const body = bodies.CreateBody(c);
    for (const o of [c, p, q]) J.destroy(o);
    bodies.AddBody(body.GetID(), moving ? J.EActivation_Activate : J.EActivation_DontActivate);
    return body;
  };
  const boxShape = (x, y, z) => { const h = new J.Vec3(x, y, z), s = new J.BoxShape(h, 0.01); J.destroy(h); return s; };

  // The road nearby as boxes: real treads on stairs, tilted slabs elsewhere
  const euler = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion();
  for (let s = ride.s - 8; s < ride.s + 45;) {
    const g = segAt(s), len = g.kind === 'stairs' ? 0.34 : 1, mid = s + len / 2, w = halfAt(mid), h = headingAt(mid);
    const y = deckAt(mid), pitch = g.kind === 'stairs' ? 0 : Math.atan(gradeAt(mid));
    if (y !== null) {
      q.setFromEuler(euler.set(pitch, h, 0));
      add(boxShape(w + 0.05, 0.25, len / 2 + 0.02), pointAt(mid, 0.05, y - 0.25 / Math.cos(pitch), V()), q, false, 0.7, 0.1);
    }
    q.setFromEuler(euler.set(0, h, 0));
    add(boxShape(0.25, 6, len / 2 + 0.03), pointAt(mid, -w - 0.25, baseAt(mid), V()), q, false, 0.4, 0.2);
    s += len;
  }

  const make = (name, radius, friction = 0.6) => {
    const mesh = parts[name], half = Math.max(0.02, mesh.length / 2 - radius);
    const body = add(new J.CapsuleShape(half, radius), mesh.position, mesh.quaternion, true, friction, 0.12);
    return { mesh, body };
  };
  const chest = make('chest', 0.115), hips = make('hips', 0.115), head = make('head', 0.1);
  const all = [chest, hips, head], axis = (p, x, y, z) => V(x, y, z).applyQuaternion(p.mesh.quaternion);
  const twistJoint = (a, b, at, dirA, dirB, cone, twist) => {
    const c = new J.SwingTwistConstraintSettings(), any = Math.abs(dirB.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
    c.mPosition1 = c.mPosition2 = rvec(at);
    c.mTwistAxis1 = vec(dirA); c.mTwistAxis2 = vec(dirB);
    const flat = (d) => vec(any.clone().addScaledVector(d, -any.dot(d)).normalize());
    c.mPlaneAxis1 = flat(dirA); c.mPlaneAxis2 = flat(dirB);
    c.mNormalHalfConeAngle = c.mPlaneHalfConeAngle = cone;
    c.mTwistMinAngle = -twist; c.mTwistMaxAngle = twist;
    system.AddConstraint(c.Create(a.body, b.body));
  };
  // Knees and elbows fold one way, starting from however far they are bent now
  const hingeJoint = (a, b, at) => {
    const down = axis(a, 0, 1, 0), next = axis(b, 0, 1, 0), c = new J.HingeConstraintSettings(), bend = down.clone().cross(next).normalize();
    c.mPoint1 = c.mPoint2 = rvec(at);
    c.mHingeAxis1 = c.mHingeAxis2 = vec(bend);
    c.mNormalAxis1 = vec(down); c.mNormalAxis2 = vec(next);
    c.mLimitsMin = 0; c.mLimitsMax = 2.4;
    system.AddConstraint(c.Create(a.body, b.body));
  };
  const spine = axis(chest, 0, 1, 0);
  twistJoint(hips, chest, joints.waist, spine, spine, 0.55, 0.35);
  twistJoint(chest, head, joints.neck, spine, axis(head, 0, 1, 0), 0.6, 0.5);
  for (const n of ['Left', 'Right']) {
    const thigh = make(`${n}Thigh`, 0.07), shin = make(`${n}Shin`, 0.055), upper = make(`${n}Upper`, 0.045), fore = make(`${n}Fore`, 0.04);
    const leg = axis(thigh, 0, 1, 0), arm = axis(upper, 0, 1, 0);
    twistJoint(hips, thigh, joints[`${n}Hip`], leg, leg, 0.8, 0.3); hingeJoint(thigh, shin, joints[`${n}Knee`]);
    twistJoint(chest, upper, joints[`${n}Shoulder`], arm, arm, 1.3, 0.6); hingeJoint(upper, fore, joints[`${n}Elbow`]);
    all.push(thigh, shin, upper, fore);
  }
  const board = { mesh: parts.board, body: add(boxShape(0.1, 0.055, 0.4), parts.board.position, parts.board.quaternion, true, 0.4, 0.3) };
  all.push(board);

  // Feet stop first and the upper body keeps going, so the rider pitches over the nose
  const spin = V(forward.z, 0, -forward.x), pivot = board.mesh.position.clone(); // forward tumble axis
  const vy = ride.air ? ride.vy : ride.speed * gradeAt(ride.s);
  const tumble = Math.min(5, 1.2 + ride.speed * 0.25), lurch = ride.crashed === 'wall' ? -0.25 : 0.8;
  for (const p of all) {
    const v = forward.clone().multiplyScalar(ride.speed * lurch).setY(vy);
    if (p !== board) v.addScaledVector(forward, (p.mesh.position.y - pivot.y) * tumble).addScaledVector(V(0, 1, 0), 0.6);
    else v.multiplyScalar(0.75).setY(vy + 1.5);
    p.body.SetLinearVelocity(vec(v));
    p.body.SetAngularVelocity(vec(spin.clone().multiplyScalar(p === board ? 7 : -tumble * 0.5)));
  }

  let acc = 0;
  return {
    hips: parts.hips.position,
    step(dt) {
      for (acc += dt; acc >= DT; acc -= DT) jolt.Step(DT, 1);
      for (const { mesh, body } of all) {
        const p = body.GetPosition(), r = body.GetRotation();
        mesh.position.set(p.GetX(), p.GetY(), p.GetZ());
        mesh.quaternion.set(r.GetX(), r.GetY(), r.GetZ(), r.GetW());
      }
      rider.follow(dt);
    },
    dispose() { J.destroy(jolt); },
  };
}
