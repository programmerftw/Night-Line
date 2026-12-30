import * as THREE from 'three';
import { rng } from './textures.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const step = THREE.MathUtils.smoothstep;

/** Springs that carry soft tissue and loose cloth: [region, bone, stiffness, drag, reach in metres]. */
export const LOOSE = [
  ['chest', 'Spine2', 400, 9, 0.027], ['hips', 'Hips', 520, 14, 0.016], ['hood', 'Spine2', 190, 6, 0.045],
  ['legL', 'LeftLeg', 330, 9, 0.026], ['legR', 'RightLeg', 330, 9, 0.026], ['armL', 'LeftForeArm', 420, 12, 0.016], ['armR', 'RightForeArm', 420, 12, 0.016],
];

/**
 * The skeleton has no bones for soft tissue or cloth, so the skin shader moves those areas: each region is shifted by
 * its spring, and loose fabric ripples with the wind. Returns { offsets: { region: Vector3 }, wind, time } to drive,
 * offsets in metres along the rest pose's axes.
 */
export function soften(body, bone) {
  const pos = body.geometry.attributes.position, n = pos.count, p = V();
  const a = new Float32Array(n * 4), b = new Float32Array(n * 4), rest = new Float32Array(n * 3);
  const bell = (d, width) => Math.exp(-(d * d) / (width * width)), band = (v, lo, hi, soft) => step(v, lo, lo + soft) * (1 - step(v, hi - soft, hi));
  for (let i = 0; i < n; i++) {
    body.getVertexPosition(i, p).applyMatrix4(body.matrixWorld).toArray(rest, i * 3);
    const x = Math.abs(p.x), hood = band(p.y, 1.33, 1.53, 0.05) * step(-p.z, 0.08, 0.13) * (1 - step(x, 0.13, 0.18));
    a[i * 4] = bell(x - 0.075, 0.07) * bell(p.y - 1.24, 0.085) * step(p.z, 0, 0.08);
    a[i * 4 + 1] = bell(p.y - 0.92, 0.12) * step(Math.abs(p.z), 0.03, 0.1) * (x < 0.25 ? 1 : 0);
    a[i * 4 + 2] = hood;
    const trousers = band(p.y, 0.4, 0.92, 0.1) * (x < 0.3 ? 1 : 0), sleeve = band(x, 0.2, 0.5, 0.06) * step(p.y, 1.02, 1.08);
    const jacket = band(p.y, 0.97, 1.4, 0.05) * (1 - step(x, 0.17, 0.22)) * (p.z < 0 ? 0.45 : 0.2) + 0.6 * bell(p.y - 1.0, 0.035) * (x < 0.22 ? 1 : 0);
    a[i * 4 + 3] = Math.min(1, trousers * 0.9 + sleeve * 0.55 + jacket + hood * 0.4);
    const calf = band(p.y, 0.4, 0.72, 0.12) * (x < 0.3 ? 1 : 0), cuff = band(x, 0.27, 0.5, 0.08) * step(p.y, 1.02, 1.08);
    b.set(p.x > 0 ? [calf, 0, cuff, 0] : [0, calf, 0, cuff], i * 4);
  }
  body.geometry.setAttribute('softA', new THREE.BufferAttribute(a, 4));
  body.geometry.setAttribute('softB', new THREE.BufferAttribute(b, 4));
  body.geometry.setAttribute('restAt', new THREE.BufferAttribute(rest, 3));
  const inverse = body.skeleton.boneInverses[body.skeleton.bones.indexOf(bone)];
  const toMesh = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().copy(bone.matrixWorld).multiply(inverse).multiply(body.bindMatrix)).invert();
  const offsets = Object.fromEntries(LOOSE.map(([name]) => [name, V()])), wind = { value: 0 }, time = { value: 0 };
  body.material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { softSpace: { value: toMesh }, wind, windTime: time });
    for (const [name] of LOOSE) sh.uniforms[`off_${name}`] = { value: offsets[name] };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 softA,softB; attribute vec3 restAt; uniform mat3 softSpace; uniform float wind,windTime; uniform vec3 ${LOOSE.map(([name]) => `off_${name}`).join(',')};
      const vec3 K1=vec3(9.,34.,14.), K2=vec3(-26.,19.,31.);`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float unit=length(softSpace[0]), flap=softA.w*(.0012+.0062*wind), w1=dot(restAt,K1)-windTime*17., w2=dot(restAt,K2)-windTime*23.;
        vec3 fold=softSpace*(K1*cos(w1)+K2*.6*cos(w2))*flap/unit; // ripples also bend the light
        objectNormal=normalize(normalize(objectNormal)-(fold-objectNormal*dot(fold,objectNormal))*1.4);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed+=normalize(normal)*unit*flap*(sin(w1)+.6*sin(w2));
        transformed+=softSpace*(off_chest*softA.x+off_hips*softA.y+off_hood*softA.z+off_legL*softB.x+off_legR*softB.y+off_armL*softB.z+off_armR*softB.w);`);
  };
  return { offsets, wind, time };
}

/** Points joined by links, moved by gravity and air drag and pushed out of capsules. World space. */
class Verlet {
  constructor(count) { this.n = count; this.p = new Float32Array(count * 3); this.o = new Float32Array(count * 3); this.pin = new Uint8Array(count); this.links = []; this.live = false; }
  link(i, j, rest, give = 1) { this.links.push(i, j, rest, give); }
  /** pins: Map-like array of [index, Vector3]; drag: how strongly still air holds the cloth back, per second. */
  step(dt, pins, solids, drag, time, gusty = 1) {
    const { p, o, n, links } = this;
    if (!this.live) return;
    const steps = Math.min(5, Math.max(1, Math.round(dt * 120))), h = dt / steps, from = pins.map(([i]) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    for (let s = 1; s <= steps; s++) {
      const slow = Math.exp(-drag * h), k = s / steps;
      for (let i = 0; i < n; i++) {
        if (this.pin[i]) continue;
        const a = i * 3, gust = gusty * (1.6 * Math.sin(time * 9 + i * 1.7) + 1.1 * Math.sin(time * 15.3 + i * 0.6));
        for (let c = 0; c < 3; c++) { const v = (p[a + c] - o[a + c]) * slow; o[a + c] = p[a + c]; p[a + c] += v; }
        const breeze = drag * h * h * 0.45;
        p[a] += gust * breeze; p[a + 1] -= 9.81 * h * h; p[a + 2] += gust * breeze * 0.6;
      }
      pins.forEach(([i, q], j) => { const a = i * 3, f = from[j]; for (let c = 0; c < 3; c++) { o[a + c] = p[a + c]; p[a + c] = f[c] + (q.getComponent(c) - f[c]) * k; } });
      for (let it = 0; it < 4; it++) {
        for (let l = 0; l < links.length; l += 4) {
          const i = links[l] * 3, j = links[l + 1] * 3, x = p[j] - p[i], y = p[j + 1] - p[i + 1], z = p[j + 2] - p[i + 2], d = Math.sqrt(x * x + y * y + z * z) || 1e-6;
          const wi = this.pin[links[l]] ? 0 : 1, wj = this.pin[links[l + 1]] ? 0 : 1; if (!(wi + wj)) continue;
          const e = ((d - links[l + 2]) / d / (wi + wj)) * links[l + 3];
          p[i] += x * e * wi; p[i + 1] += y * e * wi; p[i + 2] += z * e * wi; p[j] -= x * e * wj; p[j + 1] -= y * e * wj; p[j + 2] -= z * e * wj;
        }
        for (const { a, b, r } of solids) for (let i = 0; i < n; i++) {
          if (this.pin[i]) continue;
          const c = i * 3, dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, t = Math.min(1, Math.max(0, ((p[c] - a.x) * dx + (p[c + 1] - a.y) * dy + (p[c + 2] - a.z) * dz) / (dx * dx + dy * dy + dz * dz + 1e-6)));
          const x = p[c] - a.x - dx * t, y = p[c + 1] - a.y - dy * t, z = p[c + 2] - a.z - dz * t, d2 = x * x + y * y + z * z;
          if (d2 < r * r) { const m = r / (Math.sqrt(d2) || 1e-6); p[c] = a.x + dx * t + x * m; p[c + 1] = a.y + dy * t + y * m; p[c + 2] = a.z + dz * t + z * m; }
        }
      }
    }
  }
}

const COLS = 15, ROWS = 9, DROP = 0.4, SPAN = 2.15; // the shirt covers this many radians each side of the back
const LOCKS = 7, JOINTS = 10, TAIL = 0.4;

function plaid() {
  const c = document.createElement('canvas'), g = c.getContext('2d'), S = (c.width = c.height = 256), r = rng(9);
  g.fillStyle = '#7d1730'; g.fillRect(0, 0, S, S);
  for (const [at, w, ink] of [[0, 58, 'rgba(14,10,22,.72)'], [96, 20, 'rgba(14,10,22,.6)'], [150, 58, 'rgba(14,10,22,.72)'], [122, 5, 'rgba(236,205,160,.75)'], [76, 4, 'rgba(236,205,160,.55)'], [226, 5, 'rgba(236,205,160,.7)']]) { g.fillStyle = ink; g.fillRect(at, 0, w, S); g.fillRect(0, at, S, w); }
  for (let i = 0; i < 9000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.08)'; g.fillRect(r() * S, r() * S, r() < 0.5 ? 4 : 1, 1); } // weave
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

/** Ponytail and tied flannel shirt, simulated. place(bone, restPoint) must give a rest-pose point carried by that bone, in world space. */
export function createCloth(scene, { place, ring, tie }) {
  const flannel = new THREE.MeshStandardMaterial({ map: plaid(), roughness: 0.92, side: THREE.DoubleSide });
  const hairs = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 1.3 });
  const add = (geometry, material) => { const m = new THREE.Mesh(geometry, material); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; };

  // Shirt: a sheet hanging from the back of the waist, and two sleeves from the knot in front
  const sheet = new Verlet(COLS * ROWS), id = (r, c) => r * COLS + c, wide = (r) => 1 + 0.32 * (r / (ROWS - 1));
  const rim = Array.from({ length: COLS }, (_, c) => ring(Math.PI + (c / (COLS - 1) * 2 - 1) * SPAN, 0.012)); // rest points round the waist
  const drop = (c) => (DROP * (0.8 + 0.2 * Math.cos(((c / (COLS - 1)) * 2 - 1) * 2.6))) / (ROWS - 1);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (r < ROWS - 1) sheet.link(id(r, c), id(r + 1, c), drop(c));
    if (c < COLS - 1) { const w = rim[c].distanceTo(rim[c + 1]); sheet.link(id(r, c), id(r, c + 1), w * wide(r)); if (r < ROWS - 1) { const d = Math.hypot(w * wide(r + 0.5), drop(c)); sheet.link(id(r, c), id(r + 1, c + 1), d, 0.5); sheet.link(id(r, c + 1), id(r + 1, c), d, 0.5); } }
    if (r < ROWS - 2) sheet.link(id(r, c), id(r + 2, c), drop(c) * 2, 0.12); // stiffness against folding
    if (c < COLS - 2) sheet.link(id(r, c), id(r, c + 2), rim[c].distanceTo(rim[c + 2]) * wide(r), 0.1);
  }
  for (let c = 0; c < COLS; c++) sheet.pin[c] = 1;
  const SL = 7, sleeves = [-1, 1].map((side) => {
    const v = new Verlet(SL * 2);
    for (let i = 0; i < SL; i++) { v.link(i * 2, i * 2 + 1, 0.062 + 0.012 * (i / SL)); if (i < SL - 1) { v.link(i * 2, i * 2 + 2, 0.044); v.link(i * 2 + 1, i * 2 + 3, 0.044); v.link(i * 2, i * 2 + 3, 0.078, 0.6); } }
    v.pin[0] = v.pin[1] = 1;
    const knot = ring(0, 0.03), at = [knot.clone().add(V(side * 0.012, -0.015, 0.01)), knot.clone().add(V(side * 0.07, -0.02, 0))];
    return { v, at };
  });
  const grid = (rows, cols, scale) => {
    const g = new THREE.BufferGeometry(), uv = [], ix = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { uv.push(c * scale[0], -r * scale[1]); if (r < rows - 1 && c < cols - 1) { const i = r * cols + c; ix.push(i, i + cols, i + 1, i + 1, i + cols, i + cols + 1); } }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * cols * 3), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
    return g;
  };
  const sheetMesh = add(grid(ROWS, COLS, [0.19, 0.17]), flannel), sleeveMeshes = sleeves.map(() => add(grid(SL, 2, [0.24, 0.16]), flannel));
  // The rolled band and knot ride on the hips without simulation
  const BAND = 30, band = add(grid(4, BAND + 1, [0.12, 0.07]), flannel), bandRest = [];
  for (const [y, out] of [[0.03, 0.004], [0.014, 0.022], [-0.012, 0.022], [-0.028, 0.006]]) for (let i = 0; i <= BAND; i++) { const a = (i / BAND) * Math.PI * 2, q = ring(a, out + 0.003 * Math.sin(a * 9)); q.y += y; bandRest.push(q); }
  const knotMesh = add(new THREE.IcosahedronGeometry(0.036, 2).scale(1.25, 0.9, 0.8), flannel), knotRest = ring(0, 0.026);

  // Hair: seven locks that share the tie, drawn as many tapering ribbons between them
  const tail = new Verlet(LOCKS * JOINTS), seg = TAIL / (JOINTS - 1), node = (l, j) => l * JOINTS + j;
  const base = Array.from({ length: LOCKS }, (_, l) => tie.clone().add(l ? V(Math.cos((l / (LOCKS - 1)) * 6.283) * 0.016, Math.sin((l / (LOCKS - 1)) * 6.283) * 0.016, 0) : V()));
  for (let l = 0; l < LOCKS; l++) {
    for (let j = 0; j < JOINTS - 1; j++) { tail.link(node(l, j), node(l, j + 1), seg * (l % 3 ? 1 : 0.92)); if (j < JOINTS - 2) tail.link(node(l, j), node(l, j + 2), seg * 1.96, 0.34); if (l) tail.link(node(l, j + 1), node(0, j + 1), 0.018 + 0.03 * Math.sin((j / JOINTS) * 2.6), 0.22); }
    tail.pin[node(l, 0)] = tail.pin[node(l, 1)] = 1;
  }
  const r = rng(31), strands = Array.from({ length: 96 }, () => ({ a: Math.floor(r() * LOCKS), b: Math.floor(r() * LOCKS), k: r(), side: (r() - 0.5) * 0.022, out: (r() - 0.5) * 0.022, width: 0.0045 + r() * 0.0055, len: 0.72 + r() * 0.28, curl: r() * 6.28, turn: r() * 3.14 }));
  const hairGeometry = new THREE.BufferGeometry(), hv = strands.length * JOINTS * 2, hp = new Float32Array(hv * 3), hn = new Float32Array(hv * 3), hc = [], hi = [];
  strands.forEach((s, q) => {
    const tone = new THREE.Color('#cdb38a').lerp(new THREE.Color('#6d5030'), r() ** 1.3);
    for (let j = 0; j < JOINTS; j++) { const k = 0.7 + 0.4 * (j / JOINTS); hc.push(tone.r * k, tone.g * k, tone.b * k, tone.r * k, tone.g * k, tone.b * k); if (j < JOINTS - 1) { const i = (q * JOINTS + j) * 2; hi.push(i, i + 1, i + 2, i + 2, i + 1, i + 3); } }
  });
  hairGeometry.setAttribute('position', new THREE.BufferAttribute(hp, 3)); hairGeometry.setAttribute('normal', new THREE.BufferAttribute(hn, 3)); hairGeometry.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3)); hairGeometry.setIndex(hi);
  add(hairGeometry, hairs);
  const band2 = add(new THREE.TorusGeometry(0.021, 0.008, 8, 18), new THREE.MeshStandardMaterial({ color: '#111018', roughness: 0.6 }));

  const copy = (mesh, from) => { mesh.geometry.attributes.position.array.set(from); mesh.geometry.attributes.position.needsUpdate = true; mesh.geometry.computeVertexNormals(); };
  const t = V(), s1 = V(), nrm = V(), last = V();
  let time = 0;

  /** Hang everything straight down from its pins: at the start and after a respawn. */
  function drape() {
    const hang = (v, pins, parent) => { for (const [i, q] of pins) q.toArray(v.p, i * 3); for (let i = 0; i < v.n; i++) if (!v.pin[i]) { const u = parent(i), len = 0.045; v.p[i * 3] = v.p[u * 3]; v.p[i * 3 + 1] = v.p[u * 3 + 1] - len; v.p[i * 3 + 2] = v.p[u * 3 + 2]; } v.o.set(v.p); v.live = true; };
    hang(sheet, pinsOf.sheet(), (i) => i - COLS); sleeves.forEach((_, k) => hang(sleeves[k].v, pinsOf.sleeve(k), (i) => i - 2)); hang(tail, pinsOf.tail(), (i) => i - 1);
  }
  const pinsOf = {
    sheet: () => rim.map((q, c) => [c, place('Hips', q)]),
    sleeve: (k) => sleeves[k].at.map((q, i) => [i, place('Hips', q)]),
    tail: () => base.flatMap((q, l) => [[node(l, 0), place('Head', q)], [node(l, 1), place('Head', q.clone().add(V(0, -0.006, -seg)))]]),
  };
  /** Hair has weight: however she falls, the tail may only rise so far above its tie. */
  function settleTail() {
    for (let l = 0; l < LOCKS; l++) for (let j = 2; j < JOINTS; j++) {
      const a = node(l, j) * 3, b = node(l, 1) * 3, flat = Math.hypot(tail.p[a] - tail.p[b], tail.p[a + 2] - tail.p[b + 2]), top = tail.p[b + 1] + flat * 0.5 + 0.02;
      if (tail.p[a + 1] > top) { const fix = (tail.p[a + 1] - top) * 0.5; tail.p[a + 1] -= fix; tail.o[a + 1] -= fix * 0.6; }
    }
  }
  return {
    drape,
    update(dt, solids) {
      const here = place('Hips', rim[7]);
      if (!sheet.live || here.distanceTo(last) > 3) drape();
      last.copy(here);
      if (dt > 0) {
        time += dt;
        const legs = solids.legs, head = solids.head, trunk = solids.trunk;
        sheet.step(dt, pinsOf.sheet(), trunk, 1.5, time); sleeves.forEach((sl, k) => sl.v.step(dt, pinsOf.sleeve(k), legs, 1.5, time + k)); tail.step(dt, pinsOf.tail(), head, 3.4, time, 0.4); settleTail();
      }
      copy(sheetMesh, sheet.p); sleeves.forEach((sl, k) => copy(sleeveMeshes[k], sl.v.p));
      const bp = band.geometry.attributes.position; bandRest.forEach((q, i) => { const w = place('Hips', q); bp.setXYZ(i, w.x, w.y, w.z); }); bp.needsUpdate = true; band.geometry.computeVertexNormals();
      knotMesh.position.copy(place('Hips', knotRest)); band2.position.copy(place('Head', tie)); band2.lookAt(place('Head', tie.clone().add(V(0, 0, -1))));
      // Ribbons
      const at = (l, j, out) => out.fromArray(tail.p, node(l, j) * 3), p0 = V(), p1 = V(), c0 = V(), c1 = V();
      strands.forEach((s, q) => {
        for (let j = 0; j < JOINTS; j++) {
          const u = j * s.len, i = Math.min(JOINTS - 2, Math.floor(u)), f = u - i, k = j / (JOINTS - 1);
          p0.copy(at(s.a, i, c0)).lerp(at(s.a, i + 1, c1), f); p1.copy(at(s.b, i, c0)).lerp(at(s.b, i + 1, c1), f); t.copy(at(0, i + 1, c1)).sub(at(0, i, c0)).normalize();
          s1.set(Math.cos(s.turn), 0.2, Math.sin(s.turn)).cross(t).normalize(); nrm.crossVectors(t, s1).normalize();
          const open = Math.sin(Math.min(1, k * 1.5) * 1.57), w = s.width * (1 - k ** 3 * 0.92), wave = Math.sin(k * 5 + s.curl) * 0.006 * k;
          p0.lerp(p1, s.k).addScaledVector(s1, s.side * open + wave).addScaledVector(nrm, s.out * open);
          const e = (q * JOINTS + j) * 6;
          p0.clone().addScaledVector(s1, w).toArray(hp, e); p0.clone().addScaledVector(s1, -w).toArray(hp, e + 3);
          nrm.toArray(hn, e); nrm.toArray(hn, e + 3);
        }
      });
      hairGeometry.attributes.position.needsUpdate = hairGeometry.attributes.normal.needsUpdate = true;
    },
  };
}
