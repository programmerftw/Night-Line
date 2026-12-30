import * as THREE from 'three';
import { ramps, RAMP, rampHeight, rails, railTop, segs, seg, LENGTH, RAIL_H, FINISH_S, checkpoints, baseAt, deckAt, headingAt, halfAt, walledAt } from './route.js';
import { adverts, asphalt, facade, manhole, rng, signTexture, destination, tallSigns, titleLetters, vending, wideSigns, ADS, INKS, SIGNS } from './textures.js';
import { Mesher, P, V, WHITE } from './mesher.js';
import { createBuilder, interiorGlass, screenMaterial } from './buildings.js';
import { createBatcher } from './kit.js';
import { citySurface, lightTable } from './surface.js';

export const CYAN = '#3cf0ff', MAGENTA = '#ff3cac', SODIUM = '#ffa552', VIOLET = '#8a5cff';
const rand = rng(1234);
const range = (a, b) => a + rand() * (b - a);
const BLACK = new THREE.Color(0, 0, 0);
const tint = (c, k) => new THREE.Color(c).multiplyScalar(k);

/** Additive light, fading with distance: round neon spill on the ground, or a lamp beam that softens toward its outline. */
const glowMaterial = (beam = false) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexColors: true,
  defines: beam ? { BEAM: 1 } : {}, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  vertexShader: `varying vec2 vUv; varying vec3 vC; varying float vD; varying vec3 vN; varying vec3 vP;
    void main(){ vUv=uv; vC=color; vN=normalMatrix*normal; vP=(modelViewMatrix*vec4(position,1.)).xyz; vec4 p=modelViewMatrix*vec4(position,1.); vD=length(p.xyz); gl_Position=projectionMatrix*p; }`,
  fragmentShader: `varying vec2 vUv; varying vec3 vC; varying float vD; varying vec3 vN; varying vec3 vP;
    void main(){
      #ifdef BEAM
        float a=abs(dot(normalize(vN),normalize(vP))); a*=a;
      #else
        float a=max(0.,1.-length(vUv*2.-1.));
      #endif
      gl_FragColor=vec4(vC*a*a*exp(-vD/80.),1.); }`,
});

/** Add the mirrored city to a material: sharp in puddles, smeared on rough ground, strongest at low angles. */
function wetten(material, wet, strength) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { wetMap: wet.map, wetMatrix: wet.matrix, wetOn: wet.on });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vWet; uniform mat4 wetMatrix;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWet=wetMatrix*modelMatrix*vec4(transformed,1.);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.roughness=max(material.roughness,.36); // lamps smear on wet ground; the mirror gives the sharp part')
      .replace('#include <common>', '#include <common>\nvarying vec4 vWet; uniform sampler2D wetMap; uniform float wetOn;')
      .replace('#include <opaque_fragment>', `
        if(wetOn>.5){
          float wetness=1.-smoothstep(.14,.72,roughnessFactor), facing=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          vec2 uvW=vWet.xy/vWet.w+(normal.xy-nonPerturbedNormal.xy)*.05*(1.2-wetness);
          float blur=(1.-wetness)*4.5;
          vec3 mir=texture2D(wetMap,uvW,blur).rgb*.5+texture2D(wetMap,uvW+vec2(0.,.012+.03*(1.-wetness)),blur+.6).rgb*.3+texture2D(wetMap,uvW-vec2(0.,.02+.03*(1.-wetness)),blur+1.2).rgb*.2;
          outgoingLight+=clamp(mir,vec3(0.),vec3(4.))*mix(.10,1.,pow(1.-facing,2.2))*mix(.22,1.,wetness)*${strength.toFixed(2)};
        }
        #include <opaque_fragment>`);
  };
}

/** One accent colour per stretch of road; the rest of the street light is plain warm or cool white. */
const DISTRICT = [['warm', SODIUM], ['cyan', CYAN], ['magenta', MAGENTA], ['warm', '#ff7a3c'], ['cyan', '#2fd6b8'], ['violet', VIOLET]];

const NEON = ['cyan', 'magenta', 'violet', 'warm', 'white', 'kerb', 'red'];

/** Frame of a facade at (s, t) looking at the road: { o, x, z }, and which way along x riders come from. */
function facing(s, t) {
  const h = headingAt(s), side = t < 0 ? 1 : -1;
  return [{ o: P(s, t, 0), x: V(-Math.sin(h) * side, 0, -Math.cos(h) * side), z: V(Math.cos(h) * side, 0, -Math.sin(h) * side) }, -side];
}

/** light: smaller road textures for weak machines. */
export function buildCity(scene, scans, kit, light) {
  const wet = { map: { value: null }, matrix: { value: new THREE.Matrix4() }, on: { value: 0 } };
  const road = asphalt(scans.asphalt, light), fronts = [0, 1, 2].map(facade), ads = adverts(), time = { value: 0 };
  for (const t of Object.values(road)) t.wrapS = THREE.ClampToEdgeWrapping;
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const neon = (c, k) => new THREE.MeshBasicMaterial({ color: tint(c, k) });
  const mats = {
    road: std({ ...road, metalness: 0.05, emissive: '#ffffff', emissiveIntensity: 0.22, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 1.5 }),
    slab: std({ ...scans.concrete, color: '#a5a3b0', normalScale: new THREE.Vector2(1.8, 1.8) }),
    floor: std({ ...scans.concrete, color: '#5a5f78', roughness: 0.42, metalness: 0.1, envMapIntensity: 1.3 }),
    step: std({ ...scans.concrete, color: '#8d90a6', roughness: 0.7 }),
    ply: std({ ...scans.plate, color: '#b9a4a0', roughness: 0.8, metalness: 0.4 }),
    metal: std({ color: '#8e98ae', roughness: 0.5, metalness: 0.85, envMapIntensity: 1.6 }),
    dark: std({ color: '#1b1e2c', roughness: 0.5, metalness: 0.6 }),
    concrete: std({ ...scans.concrete }), brick: std({ ...scans.brick }), tile: std({ ...scans.tile, roughness: 0.6 }), plaster: std({ ...scans.plaster }),
    iron: std({ ...scans.iron, roughness: 0.8, metalness: 0.5 }), plate: std({ ...scans.plate, color: '#a9abc0', roughness: 0.75, metalness: 0.55 }), shutter: std({ ...scans.shutter, roughness: 0.8, metalness: 0.4 }),
    glass: interiorGlass(), screen: screenMaterial(ads, time),
    signs: new THREE.MeshBasicMaterial({ map: tallSigns(), color: tint('#ffffff', 1.9) }), banner: new THREE.MeshBasicMaterial({ map: wideSigns(), color: tint('#ffffff', 1.05) }),
    vend: new THREE.MeshBasicMaterial({ map: vending(), color: tint('#ffffff', 1.25) }), cover: std({ map: manhole(), alphaTest: 0.5, roughness: 0.45, metalness: 0.6 }), poster: std({ map: ads, color: '#8a86a0', roughness: 0.9 }),
    cyan: neon(CYAN, 1.15), magenta: neon(MAGENTA, 1.7), violet: neon(VIOLET, 2.4), warm: neon('#ffc27d', 3), white: neon('#e6eeff', 2.4), kerb: neon('#ffcf9a', 1.5), red: neon('#ff2a2a', 3),
    glow: glowMaterial(), beam: glowMaterial(true),
  };
  wetten(mats.road, wet, 0.95); wetten(mats.floor, wet, 0.7);
  const lamps = [], lights = [], table = { value: null };
  for (const name of ['road', 'floor', 'poster', 'cover']) citySurface(mats[name], table, { weather: false });
  for (const name of ['slab', 'step', 'ply', 'metal', 'dark', 'concrete', 'brick', 'tile', 'plaster', 'iron', 'plate', 'shutter']) citySurface(mats[name], table);
  const lanternGlow = new THREE.MeshBasicMaterial({ color: tint('#ffd9a0', 2.6) });
  const batcher = createBatcher(kit, (material) => {
    if (/facade.*glass/.test(material.name)) return mats.glass;
    if (/lamp.*glass/.test(material.name)) return lanternGlow;
    Object.assign(material, { transparent: false, depthWrite: true, alphaTest: material.transparent ? 0.5 : 0, envMapIntensity: 1.2 });
    material.vertexColors = true; material.normalScale.setScalar(1.3);
    return citySurface(material, table);
  });

  let m; // material name -> Mesher, one set per route segment so far segments are culled
  const into = (name) => (m[name] ??= new Mesher());
  const stretches = []; // street pieces by distance, so far ones are not drawn at all
  const glowing = new THREE.MeshBasicMaterial({ vertexColors: true });
  /** Turn the collected quads into meshes. from, to: stretch of road they belong to; always drawn when left out. */
  const flush = (from = -Infinity, to = Infinity) => {
    const group = new THREE.Group(), neons = new Mesher();
    for (const [name, mesher] of Object.entries(m)) {
      if (NEON.includes(name)) { // all plain light strips share one mesh, coloured per corner
        const c = mats[name].color, take = (a, b) => { for (const v of b) a.push(v); };
        take(neons.p, mesher.p); take(neons.n, mesher.n); take(neons.u, mesher.u);
        for (let i = 0; i < mesher.p.length; i += 3) neons.c.push(c.r, c.g, c.b);
        continue;
      }
      const mesh = new THREE.Mesh(mesher.geometry(), mats[name]);
      mesh.receiveShadow = mats[name].isMeshStandardMaterial;
      mesh.castShadow = ['slab', 'metal', 'dark', 'step', 'ply', 'brick', 'concrete', 'plate'].includes(name);
      if (['road', 'floor', 'glow'].includes(name)) mesh.layers.set(1); // hidden from the mirror
      if (name === 'glow' || name === 'beam') mesh.renderOrder = 2;
      group.add(mesh);
    }
    if (neons.p.length) group.add(new THREE.Mesh(neons.geometry(), glowing));
    scene.add(group); stretches.push({ group, from, to });
  };
  /** Light spilled on the road surface around (s, t). */
  const spill = (s, t, w, l, color) => {
    if (deckAt(s) === null) return;
    const y = (a) => (deckAt(a) ?? baseAt(a)) + 0.03;
    const n = 6, g = into('glow');
    for (let i = 0; i < n; i++) {
      const a = s + l * (i / n - 0.5), b = s + l * ((i + 1) / n - 0.5);
      if (deckAt(a) === null || deckAt(b) === null) continue;
      const lo = Math.max(-halfAt(s), t - w / 2), hi = Math.min(halfAt(s), t + w / 2);
      const u = (v) => (v - t) / w + 0.5;
      g.quad([P(a, lo, y(a)), P(a, hi, y(a)), P(b, hi, y(b)), P(b, lo, y(b))],
        [[u(lo), i / n], [u(hi), i / n], [u(hi), (i + 1) / n], [u(lo), (i + 1) / n]], [color, color, color, color]);
    }
  };
  let here = 0; // distance of the building being made, for sorting its lights
  const addLight = (f, x, y, z, color, power, reach = 16) => lights.push({ s: here, color, power, reach, pos: V(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z) });
  const { tower, house: kitHouse, piece, put, neon: hue, HUE } = createBuilder(into, rand, addLight, (name, matrix, color, far) => batcher.place(name, here, matrix, color, far));
  /** Modern block, or a kit house when share says so. floors counts from floor0. */
  const house = (s, t, w, d, y0, floor0, floors, detail, share) => {
    here = s; const [f, near] = facing(s, t);
    if (rand() < share) kitHouse(f, near, w, d, y0, floor0, floors, detail, s < 45); else tower(f, near, w, d, y0, floor0, floor0 + floors * 3.3, detail);
  };
  /** The street wall: kit modules bent along the road and sheared to its slope, with what stands in front of them. */
  const streetWall = (s0, s1, wallH) => {
    const brick = rand() < 0.6, tone = new THREE.Color(brick ? ['#ffffff', '#cfc0bd', '#b5a9ad'][Math.floor(rand() * 3)] : ['#8a7f86', '#7d8a92', '#a08f80', '#8c6257'][Math.floor(rand() * 4)]);
    const kinds = brick ? [['fWall', 1], ['fGarage', 2], ['fWall', 1], ['fDoorWin', 1], ['fGarages', 3], ['fDoor', 1], ['fHigh', 1], ['fWall', 1], ['fDoorS', 1]] : [['uWall', 1], ['uDoor', 1], ['uWall', 1], ['uLarge', 1], ['uDoorS', 1], ['uWall', 1]];
    const count = Math.max(1, Math.round((s1 - s0) / 3)), k = (s1 - s0) / count;
    for (let i = 0; i < count;) {
      let [name, span] = kinds[Math.floor(rand() * kinds.length)];
      if (i + span > count) [name, span] = kinds[0];
      const a = s0 + i * k, b = a + span * k, mid = (a + b) / 2, A = P(a, -halfAt(a), baseAt(a)), B = P(b, -halfAt(b), baseAt(b)), along = B.clone().sub(A).divideScalar(span * 3);
      const out = V(-along.z, 0, along.x).normalize(), m = new THREE.Matrix4().makeBasis(along, V(0, wallH / 3, 0), out).setPosition(B);
      here = mid; batcher.place(name, mid, m, tone);
      const f = { o: P(mid, -halfAt(mid), 0), x: along.clone().setY(0).normalize(), z: out }, y = baseAt(mid);
      if (name.endsWith('Wall')) wallProp(f, mid, y, tone);
      else if (rand() < 0.75) { // a bracket lamp over the door
        piece('lantern', f, 0, y + wallH - 0.75, 0.02, { sx: 0.5, sy: 0.5, sz: 0.5 });
        const color = rand() < 0.6 ? SODIUM : INKS[Math.floor(rand() * 6)];
        addLight(f, 0, y + wallH - 0.6, 0.55, color, 5, 8); spill(mid, -halfAt(mid) + 1, 4, 4, tint(color, 0.22));
      }
      if (span > 1) { // lit name over a garage
        const q = Math.floor(rand() * SIGNS), w = 2.6, at = (x, yy) => V(f.o.x + f.x.x * x + f.z.x * 0.09, yy + (along.y * x), f.o.z + f.x.z * x + f.z.z * 0.09);
        into('banner').quad([at(-w / 2, y + wallH - 0.24), at(w / 2, y + wallH - 0.24), at(w / 2, y + wallH + 0.09), at(-w / 2, y + wallH + 0.09)], [[0, q / SIGNS], [1, q / SIGNS], [1, (q + 1) / SIGNS], [0, (q + 1) / SIGNS]]);
        addLight(f, 0, y + wallH - 0.1, 0.6, INKS[(q + 2) % 6], 5, 7);
      }
      i += span;
    }
  };
  /** Things standing against a blank piece of wall. */
  const wallProp = (f, s, y) => {
    const kind = rand(), at = (x, yy, z) => V(f.o.x + f.x.x * x + f.z.x * z, yy, f.o.z + f.x.z * x + f.z.z * z);
    if (kind < 0.24) { // vending machines
      for (const [x, k] of [[-0.52, 0], [0.52, 1]]) {
        put('dark', f, x - 0.48, x + 0.48, y - 0.4, y + 1.86, 0, 0.4);
        into('vend').quad([at(x - 0.42, y + 0.12, 0.41), at(x + 0.42, y + 0.12, 0.41), at(x + 0.42, y + 1.78, 0.41), at(x - 0.42, y + 1.78, 0.41)], [[k / 2, 0], [(k + 1) / 2, 0], [(k + 1) / 2, 1], [k / 2, 1]]);
      }
      spill(s, -halfAt(s) + 0.9, 3.6, 3.4, tint('#bfe8ff', 0.35)); addLight(f, 0, y + 1.2, 0.9, '#a8e0ff', 6, 9);
    } else if (kind < 0.6) { // layered posters
      for (let i = 0; i < 5; i++) {
        const id = Math.floor(rand() * ADS), u = (id % 4) / 4, v = 1 - (Math.floor(id / 4) + 1) / 2, x = range(-1.45, 0.4), b = y + range(0.6, 1.5), z = 0.02 + i * 0.004;
        into('poster').quad([at(x, b, z), at(x + 1.05, b, z), at(x + 1.05, b + 0.74, z), at(x, b + 0.74, z)], [[u, v], [u + 0.25, v], [u + 0.25, v + 0.5], [u, v + 0.5]]);
      }
    } else if (kind < 0.8) piece('cabinet', f, range(-0.8, 0.8), y - 0.03, 0.24);
    if (rand() < 0.5) { // rubbish waiting for collection
      piece(rand() < 0.5 ? 'bin' : 'binOld', f, 1.15, y - 0.05, 0.32);
      if (rand() < 0.6) piece('bag', f, 0.62 + 1.1 * (rand() < 0.5), y - 0.03, 0.27);
      if (rand() < 0.4) piece('carton', f, -1.2, y + 0.16, 0.3);
    }
  };
  /** Covered footbridge high over the street with a screen facing the rider. */
  const bridge = (s) => {
    const [side] = facing(s, -1), f = { o: P(s, 0, 0), x: side.z, z: side.x.clone().negate() }, y = baseAt(s) + 11, a = -halfAt(s) - 7, b = halfAt(s) + 8;
    put('concrete', f, a, b, y - 0.5, y, -1.6, 1.6); put('iron', f, a, b, y, y + 1.1, 1.5, 1.6); put('iron', f, a, b, y, y + 1.1, -1.6, -1.5); put('plate', f, a, b, y + 3, y + 3.25, -1.9, 1.9);
    for (let x = a; x <= b; x += 2.2) for (const z of [-1.5, 1.5]) into('dark').strut(f, [x, y + 1, z], [x, y + 3, z], 0.12);
    put('concrete', f, halfAt(s) + 2, halfAt(s) + 3.2, y - 50, y - 0.5, -0.8, 0.8);
    put('magenta', f, a, b, y - 0.3, y - 0.2, 1.6, 1.64); put('warm', f, a, b, y + 2.9, y + 2.95, -0.06, 0.06);
    const seed = tint('#ff0000', rand()), at = (x, yy) => V(f.o.x + f.x.x * x + f.z.x * 1.78, yy, f.o.z + f.x.z * x + f.z.z * 1.78);
    put('dark', f, -3.3, 3.3, y - 1.1, y + 3.4, 1.6, 1.75);
    into('screen').quad([at(-3.1, y - 0.95), at(3.1, y - 0.95), at(3.1, y + 3.25), at(-3.1, y + 3.25)], undefined, [seed, seed, seed, seed]);
    here = s; addLight(f, 0, y - 0.8, 3, MAGENTA, 45, 30);
  };

  segs.forEach((g) => {
    m = {};
    const { s0, s1, kind } = g, gap = kind === 'gap';
    const L = (s) => -halfAt(s), R = (s) => halfAt(s), deck = (s) => deckAt(s, g);
    const wallH = 3;

    // Deck
    if (kind === 'stairs') {
      const { flights, period, landing, rise, tread, steps, y0 } = g.stairs, top = into('step');
      for (let f = 0; f < flights; f++) for (let i = -1; i < steps; i++) {
        const a = s0 + f * period + (i < 0 ? 0 : landing + i * tread), b = i < 0 ? a + landing : a + tread;
        const y = y0 - rise * (f * steps + i + 1);
        top.sweep(a, b, 1, () => [L(a), y], () => [R(a), y], 0, 2, 3);
        if (i < 0) continue;
        top.quad([P(a, R(a), y), P(a, L(a), y), P(a, L(a), y + rise), P(a, R(a), y + rise)], [[0, 0], [2, 0], [2, 0.06], [0, 0.06]]);
        top.sweep(a - 0.05, a, 1, () => [L(a), y + rise + 0.004], () => [R(a), y + rise + 0.004], 0, 2, 3, tint('#ffffff', 2.2)); // pale nosing
      }
    } else if (!gap) {
      into(kind === 'plaza' ? 'floor' : 'road').sweep(s0, s1, 0.5, (s) => [L(s), deck(s)], (s) => [R(s), deck(s)],
        // In metres from the centre, so lane lines stay straight where the road narrows
        kind === 'plaza' ? 0 : (s) => 0.5 + L(s) / 6.8, kind === 'plaza' ? 4 : (s) => 0.5 + R(s) / 6.8, kind === 'plaza' ? 4 : 8);
    }

    // Left: retaining wall with a lit base line. Continues through gaps, down into the dark.
    const wall = into('slab'), top = (s) => baseAt(s) + wallH;
    if (gap) wall.sweep(s0, s1, 1, (s) => [L(s), top(s)], (s) => [L(s), baseAt(s) - 30], 0, 8, 4);
    else streetWall(s0, s1, wallH);
    // Coping stone with a neon line tucked under it
    wall.sweep(s0, s1, 1, (s) => [L(s) - 4, top(s)], (s) => [L(s) + 0.16, top(s) + 0.13], 0, 1, 4);
    wall.sweep(s0, s1, 1, (s) => [L(s) + 0.16, top(s) + 0.13], (s) => [L(s) + 0.16, top(s) - 0.05], 0, 0.1, 4);
    wall.sweep(s0, s1, 1, (s) => [L(s) + 0.16, top(s) - 0.05], (s) => [L(s), top(s) - 0.05], 0, 0.1, 4);
    into(kind === 'stairs' ? 'cyan' : 'magenta').sweep(s0, s1, 0.5, (s) => [L(s) + 0.14, top(s) - 0.055], (s) => [L(s) + 0.1, top(s) - 0.09], 0, 1, 1);
    for (let s = s0 + 3; s < s1; s += 6) { here = s; lights.push({ s, color: kind === 'stairs' ? CYAN : MAGENTA, power: 1.6, reach: 5, pos: P(s, L(s) + 0.4, top(s) - 0.1) }); }

    if (!gap) {
      // Bulbs strung over the street
      for (let s = s0 + 10; s < s1 - 6; s += range(24, 40)) {
        const N = 16, w = halfAt(s) + 0.4, sag = (i) => baseAt(s) + 5.4 + 0.9 * Math.pow((i / N) * 2 - 1, 2), run = (i) => s + (i / N) * 3;
        into('dark').box(run(N), w, 0.1, 0.1, baseAt(s) - 1.5, sag(N));
        for (let i = 0; i < N; i++) {
          const a = P(run(i), -w + (2 * w * i) / N, sag(i)), b = P(run(i + 1), -w + (2 * w * (i + 1)) / N, sag(i + 1)), d = V(0, 0.022, 0);
          into('dark').quad([a.clone().sub(d), b.clone().sub(d), b.clone().add(d), a.clone().add(d)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
          if (i) into(i % 4 === 2 ? 'magenta' : 'warm').box(run(i), -w + (2 * w * i) / N, 0.09, 0.09, sag(i) - 0.15, sag(i) - 0.04, { bottom: true });
        }
      }
    }

    // Right: thin neon edge, then a sheer face into the fog
    if (!gap) {
      // Low concrete kerb with short light strips: marks the drop without outlining the whole road
      const kerb = into('concrete'), K = 0.13;
      kerb.sweep(s0, s1, 0.5, (s) => [R(s) - 0.02, deck(s) + K], (s) => [R(s) + 0.24, deck(s) + K], 0, 0.07, 4);
      kerb.sweep(s0, s1, 0.5, (s) => [R(s) - 0.02, deck(s) - 0.02], (s) => [R(s) - 0.02, deck(s) + K], 0, 0.04, 4);
      kerb.sweep(s0, s1, 0.5, (s) => [R(s) + 0.24, deck(s) + K], (s) => [R(s) + 0.24, deck(s) - 0.4], 0, 0.13, 4);
      for (let s = Math.ceil(s0 / 5) * 5; s < s1 - 1.4; s += 5) {
        into('kerb').sweep(s, s + 1.3, 0.45, (x) => [R(x) - 0.025, deck(x) + 0.05], (x) => [R(x) - 0.025, deck(x) + 0.085], 0, 1, 1);
        spill(s + 0.65, R(s) - 0.5, 1.5, 3.2, tint('#ffb877', 0.16));
      }
      wall.sweep(s0, s1, 1, (s) => [R(s) + 0.24, deck(s) - 0.38], (s) => [R(s) + 0.24, deck(s) - 36], 0, 9, 4, WHITE, tint('#ffffff', 0.15));
      for (let s = Math.ceil(s0); s < s1; s++) if (walledAt(s)) { // plaza parapet
        const e = Math.min(s1, s + 1), h = (x) => deck(x) + 0.95;
        wall.sweep(s, e, 1, (x) => [R(x), deck(x)], (x) => [R(x), h(x)], 0, 0.25, 4);
        wall.sweep(s, e, 1, (x) => [R(x), h(x)], (x) => [R(x) + 0.3, h(x)], 0, 0.1, 4);
        wall.sweep(s, e, 1, (x) => [R(x) + 0.3, h(x)], (x) => [R(x) + 0.3, deck(x)], 0, 0.25, 4);
      }
    } else {
      // Lip faces and a bright bar marking each edge
      for (const [s, y, dir] of [[s0, deckAt(s0, segs[segs.indexOf(g) - 1]), 1], [s1, baseAt(s1), -1]]) {
        const q = [P(s, -3.4, y), P(s, 3.5, y), P(s, 3.5, y - 36), P(s, -3.4, y - 36)];
        wall.quad(dir > 0 ? q : q.reverse(), [[0, 0], [2, 0], [2, 9], [0, 9]]);
        into(dir > 0 ? 'magenta' : 'cyan').box(s - dir * 0.12, 0, 0.14, 6.8, y - 0.02, y + 0.02);
        spill(s - dir * 1.2, 0, 9, 2, tint(dir > 0 ? MAGENTA : CYAN, 0.35));
      }
    }

    if (kind === 'rail') {
      const a = g.rail0, b = g.rail1, y = (h) => (s) => deck(s) + h, bar = into('metal'), W = 0.04;
      bar.sweep(a, b, 0.5, (s) => [-W, y(RAIL_H)(s)], (s) => [W, y(RAIL_H)(s)], 0, 1, 1);
      bar.sweep(a, b, 0.5, (s) => [W, y(RAIL_H)(s)], (s) => [W, y(RAIL_H - 0.08)(s)], 0, 1, 1);
      bar.sweep(a, b, 0.5, (s) => [-W, y(RAIL_H - 0.08)(s)], (s) => [-W, y(RAIL_H)(s)], 0, 1, 1);
      for (let s = a + 0.1; s < b; s += 2.5) bar.box(s, 0, 0.05, 0.05, deck(s), deck(s) + RAIL_H - 0.02);
      into('cyan').box(a, 0, 0.1, 0.1, deck(a), deck(a) + RAIL_H + 0.01);
      for (let s = a; s < b; s += 6) spill(s, 0, 1.6, 8, tint(CYAN, 0.12));
    }
    if (g.tag.startsWith('kicker')) for (let i = 0; i < 4; i++) { // chevrons on the ramp
      const s = s1 - 7 + i * 1.7, y = (x) => deck(x) + 0.02;
      for (const d of [-1, 1]) into('magenta').quad(
        (d > 0 ? [[0, 0.8], [1.3, 0], [1.3, 0.25], [0, 1.05]] : [[-1.3, 0], [0, 0.8], [0, 1.05], [-1.3, 0.25]]).map(([t, f]) => P(s + f, t, y(s + f))),
        [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }

    // Hillside on the left: detailed houses standing on the street wall, bigger blocks stacked behind
    for (let s = s0; s < s1 - 3;) {
      const w = s1 - s < 13 ? s1 - s : [6, 9, 9, 12][Math.floor(rand() * 4)], mid = s + w / 2, y = baseAt(mid) + wallH;
      house(mid, L(mid) - 0.45, w - 0.06, range(8, 11), y - 14, y, Math.round(range(2, 6.4)), 1, 0.94);
      s += w;
    }
    for (const [back, wMin, wMax, lift, lo, hi, share] of [[13, 12, 18, 8, 4, 9, 0.75], [32, 15, 24, 18, 7, 17, 0.5]]) for (let s = s0; s < s1 - 6;) {
      const w = Math.min(range(wMin, wMax), s1 - s), y = baseAt(s + w / 2) + lift;
      house(s + w / 2, L(s + w / 2) - back, w - range(0.5, 3), 12, y - 26, y, Math.round(range(lo, hi)), 0, share);
      s += w;
    }
    // Right: roofs below the road with towers rising between them, and a tight wall of houses in the canyon and alley
    const tight = g.tag === 'canyon' || g.tag === 'alley';
    for (let s = s0; s < s1 - 4;) {
      const w = Math.min(range(9, 14), s1 - s), y = baseAt(s + w / 2), at = s + w / 2, roofY = y - range(6, 15);
      if (tight) house(at, R(at) + 2.7, w - 0.4, 9, y - 36, y - 0.2, Math.round(range(2, 6)), 1, 0.9);
      else if (rand() < 0.3) house(at, R(at) + range(11, 15), w, 9 + 3 * Math.floor(rand() * 2), y - 70, y - 13, Math.round(range(7, 15)), 0, 1);
      else house(at, R(at) + range(6, 10), w - 1, 12, y - 60, roofY - 13, 4, 0, 0.9);
      if (rand() < 0.7) house(at, R(at) + range(29, 44), range(12, 17), 12, y - 90, y - 30, Math.round(rand() < 0.35 ? range(14, 24) : range(3, 7)), 0, 0.35);
      s += w;
    }
    if (!gap && s1 - s0 > 50 && kind !== 'stairs') bridge(s0 + (s1 - s0) * 0.62);

    // Lamps every 18 m, alternating sides
    for (let i = Math.ceil(s0 / 18); i * 18 < s1; i++) {
      const s = i * 18 + 6, side = i % 2 ? 1 : -1;
      if (s >= s1 || s > LENGTH - 2 || gap) continue;
      const y = deck(s), post = side * (halfAt(s) + 0.3), head = side * (halfAt(s) - 0.9), top = y + 5.6;
      const pole = into('dark');
      pole.box(s, post, 0.12, 0.12, y - 1, top);
      pole.box(s, (post + head) / 2, 0.08, Math.abs(post - head), top - 0.08, top);
      pole.box(s, head, 0.24, 0.62, top - 0.1, top + 0.03);
      const [mat, color] = i % 3 === 2 ? DISTRICT[segs.indexOf(g) % DISTRICT.length] : [['warm', '#ffc58a'], ['white', '#dfe8ff']][i % 2];
      into(mat).box(s, head, 0.18, 0.5, top - 0.14, top - 0.1, { bottom: true });
      lamps.push({ s, color, power: 62, pos: P(s, head, top - 0.3) });
      lights.push({ ...lamps.at(-1), reach: 20, power: 40, lamp: true });
      const apex = P(s, head, top - 0.15), hot = tint(color, 0.16), uv = [[0, 0], [1, 0], [1, 1], [0, 1]], beam = into('beam'), N = 20;
      for (let k = 0; k < N; k++) {
        const c = (j, r = 1.9, d = 5.2) => apex.clone().add(V(Math.cos((j / N) * 6.2832) * r, -d, Math.sin((j / N) * 6.2832) * r));
        beam.quad([c(k), c(k, 0.12, 0), c(k + 1, 0.12, 0), c(k + 1)], uv, [BLACK, hot, hot, BLACK]);
        // Smooth normals, so the beam has no visible facets
        const n = [k, k, k + 1, k, k + 1, k + 1].flatMap((j) => [Math.cos((j / N) * 6.2832), 0.34, Math.sin((j / N) * 6.2832)]);
        beam.n.splice(-18, 18, ...n);
      }
      spill(s, head, 6.5, 8, tint(color, 0.18));
    }
    flush(s0 - 12, s1 + 12);
  });

  m = {};
  // End walls behind both plazas
  into('slab').box(-1, 0, 1, 17, START(0) - 4, START(0) + 3.2);
  into('slab').box(LENGTH + 0.6, 0, 1, 17, START(LENGTH) - 4, START(LENGTH) + 3.2);
  for (const [s, c] of [[-0.45, 'magenta'], [LENGTH + 0.05, 'cyan']]) into(c).box(s, 0, 0.08, 14, START(s) + 2.2, START(s) + 2.3);
  // Gates at checkpoints and the finish
  for (const cp of checkpoints.slice(1)) gate(cp.s + 1, 'cyan', CYAN);
  gate(FINISH_S, 'magenta', MAGENTA);
  gate(seg('drop1').s0, 'magenta', MAGENTA);
  function gate(s, mat, color) {
    const w = halfAt(s) + 0.35, y = baseAt(s);
    for (const t of [-w, w]) { into('dark').box(s, t, 0.4, 0.4, y - 1, y + 4.9); into(mat).box(s - 0.22, t, 0.06, 0.1, y, y + 4.8); }
    into('dark').box(s, 0, 0.4, 2 * w + 0.4, y + 4.8, y + 5.3, { bottom: true });
    into(mat).box(s - 0.22, 0, 0.06, 2 * w, y + 4.9, y + 5.0);
    spill(s, 0, 9, 5, tint(color, 0.3));
  }
  for (const ramp of ramps) {
    const a = ramp.s, b = ramp.s + RAMP.len, w = RAMP.width / 2, y = (s) => baseAt(s) + rampHeight(ramp, s) + 0.012;
    const l = () => ramp.t - w, r = () => ramp.t + w, wood = into('ply');
    wood.sweep(a, b, 0.2, (s) => [l(), y(s)], (s) => [r(), y(s)], 0, 1, 2.4);
    wood.sweep(a, b, 0.2, (s) => [l(), baseAt(s)], (s) => [l(), y(s)], 0, 0.3, 2.4);
    wood.sweep(a, b, 0.2, (s) => [r(), y(s)], (s) => [r(), baseAt(s)], 0, 0.3, 2.4);
    wood.quad([P(b, l(), y(b)), P(b, r(), y(b)), P(b, r(), baseAt(b)), P(b, l(), baseAt(b))], [[0, 0], [1, 0], [1, 0.3], [0, 0.3]]);
    into('magenta').sweep(b - 0.09, b, 0.05, (s) => [l(), y(s) + 0.006], (s) => [r(), y(s) + 0.006], 0, 1, 1);
    for (const e of [l(), r() - 0.05]) into('cyan').sweep(a, b, 0.2, (s) => [e, y(s) + 0.006], (s) => [e + 0.05, y(s) + 0.006], 0, 1, 1);
    spill(b + 1, ramp.t, 4, 4, tint(MAGENTA, 0.3));
  }
  for (const rail of rails) {
    if (rail.kind === 'rail') continue; // drawn with its road segment
    const { s0: a, s1: b, t } = rail, top = (s) => railTop(rail, s), low = (s) => deckAt(s) - 0.1;
    if (rail.kind === 'handrail') {
      const bar = into('metal'), W = 0.035;
      for (const [f0, f1] of [[[-W, 0], [W, 0]], [[W, 0], [W, -0.07]], [[-W, -0.07], [-W, 0]]]) bar.sweep(a, b, 0.5, (s) => [t + f0[0], top(s) + f0[1]], (s) => [t + f1[0], top(s) + f1[1]], 0, 1, 1);
      for (let s = a + 0.2; s < b; s += 2.4) bar.box(s, t, 0.05, 0.05, low(s), top(s) - 0.05);
      for (let s = a; s < b; s += 6) spill(s, t, 1.6, 6, tint(CYAN, 0.12));
      continue;
    }
    // Ledge: concrete block, steel-capped edges worn bright, light under the lip
    const W = 0.26, body = into('concrete'), cap = into('metal');
    body.sweep(a, b, 0.5, (s) => [t - W, top(s)], (s) => [t + W, top(s)], 0, 0.13, 4);
    body.sweep(a, b, 0.5, (s) => [t + W, top(s)], (s) => [t + W, low(s)], 0, 0.12, 4);
    body.sweep(a, b, 0.5, (s) => [t - W, low(s)], (s) => [t - W, top(s)], 0, 0.12, 4);
    for (const [s, k] of [[a, -1], [b, 1]]) { const q = [P(s, t - W, top(s)), P(s, t + W, top(s)), P(s, t + W, low(s)), P(s, t - W, low(s))]; body.quad(k > 0 ? q : q.reverse(), [[0, 0.1], [0.13, 0.1], [0.13, 0], [0, 0]]); }
    for (const e of [-W, W - 0.05]) cap.sweep(a, b, 0.5, (s) => [t + e, top(s) + 0.006], (s) => [t + e + 0.05, top(s) + 0.006], 0, 1, 1);
    const inner = t > 0 ? -1 : 1, x = t + inner * (W + 0.008);
    into('magenta').sweep(a, b, 0.5, (s) => [x, top(s) - (inner > 0 ? 0.08 : 0.11)], (s) => [x, top(s) - (inner > 0 ? 0.11 : 0.08)], 0, 1, 1);
    for (let s = a + 2; s < b; s += 4) spill(s, t + inner * 0.7, 1.8, 6, tint(MAGENTA, 0.28));
  }
  // Manholes here and there, and a steel joint where each plaza meets the road
  for (let s = 44; s < FINISH_S - 20; s += range(19, 47)) {
    const t = range(-1.9, 1.9), w = 0.36, y = (x) => (deckAt(x) ?? 0) + 0.012;
    if (deckAt(s - 1) === null || deckAt(s + 1) === null || segs.some((g) => g.kind === 'stairs' && s > g.s0 - 1 && s < g.s1 + 1) || ramps.some((q) => Math.abs(q.s + 1.7 - s) < 3)) continue;
    into('cover').quad([P(s - w, t - w, y(s - w)), P(s - w, t + w, y(s - w)), P(s + w, t + w, y(s + w)), P(s + w, t - w, y(s + w))]);
  }
  for (const s of [seg('drop1').s0, seg('finish').s0]) into('plate').sweep(s - 0.28, s + 0.28, 0.28, (x) => [-halfAt(x), deckAt(x) + 0.012], (x) => [halfAt(x), deckAt(x) + 0.012], 0, 2.4, 2);
  // Checkered finish line
  for (let i = 0; i < 26; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2) {
    const w = (2 * halfAt(FINISH_S)) / 26, a = FINISH_S + j * w, t = -halfAt(FINISH_S) + i * w, y = baseAt(a) + 0.015;
    into('step').quad([P(a, t, y), P(a, t + w, y), P(a + w, t + w, y), P(a + w, t, y)], [[0, 0], [1, 0], [1, 1], [0, 1]], Array(4).fill(tint('#ffffff', 6)));
  }

  // Eight signs hung over the left side, facing the rider
  const words = ['NITE', 'LINE', 'VOLT', 'HARBOR', '3AM', 'RUSH', 'DECK', 'PULSE'];
  [36, 118, 222, 345, 470, 640, 800, 955].forEach((s, i) => {
    const color = [SODIUM, CYAN, MAGENTA, CYAN][i % 4], y = baseAt(s) + 6.6, t = -halfAt(s) + 0.7;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.72), new THREE.MeshBasicMaterial({ map: signTexture(words[i], color), color: tint('#ffffff', 1.7) }));
    sign.position.copy(P(s, t, y)); sign.rotation.y = headingAt(s);
    scene.add(sign);
    into('dark').box(s + 0.12, t, 0.18, 4.8, y - 0.95, y + 0.95, { bottom: true });
    into('dark').box(s + 0.1, t - 3.2, 0.12, 2, y + 0.4, y + 0.5);
    spill(s - 3, -1, 7, 13, tint(color, 0.32));
    lights.push({ s, color, power: 16, reach: 15, pos: P(s - 1.2, t, y) });
  });
  const sign = buildTitle(scene, into, lights); flush();
  buildSteam(scene, time);
  buildValley(scene, fronts, mats.screen);
  const traffic = createTraffic(scene);
  lights.sort((a, b) => a.s - b.s);
  table.value = lightTable(lights);
  const showKit = batcher.build(scene);
  wet.show = (from, to, near) => { showKit(from, to, near); for (const p of stretches) p.group.visible = p.to > from && p.from < to; };
  return { lamps, lights, wet, update(t) { time.value = t; traffic(t); sign(t); } };
}
/** The game's name, standing on the start plaza as lit letters on a steel frame above an amber destination board. */
const TITLE = { s: 8.72, t: -5.4, cap: 2.05, y: 1.32, gap: 0.78 };
function buildTitle(scene, into, lights) {
  const { map, ratio, pad } = titleLetters(TITLE.gap), [f] = facing(TITLE.s, TITLE.t), ground = baseAt(TITLE.s), w = TITLE.cap * ratio, h = TITLE.cap * pad;
  const group = new THREE.Group(), shape = new THREE.PlaneGeometry(w, h), cut = { map, alphaTest: 0.5 };
  group.position.set(f.o.x, ground + TITLE.y + TITLE.cap / 2, f.o.z); group.rotation.y = headingAt(TITLE.s) + Math.PI / 2;
  const face = new THREE.MeshBasicMaterial({ ...cut, color: tint('#ffffff', 1.05) }), side = new THREE.MeshStandardMaterial({ ...cut, color: '#20212a', roughness: 0.5, metalness: 0.7, side: THREE.DoubleSide });
  for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(shape, i ? side : face); m.position.z = -i * 0.03; group.add(m); } // cut sheets make the thickness
  // Two rails and legs hold the letters up; the board hangs under them
  const box = (x, y, z, a, b, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), new THREE.MeshStandardMaterial({ color: '#2a2c36', roughness: 0.45, metalness: 0.8 })); m.position.set(x, y, z); m.castShadow = true; group.add(m); };
  for (const y of [-TITLE.cap * 0.52, TITLE.cap * 0.2]) box(0, y, -0.34, w, 0.07, 0.07);
  for (let i = 0; i <= 6; i++) { const x = (i / 6 - 0.5) * (w - 0.4), foot = -TITLE.y - TITLE.cap / 2; box(x, (foot + TITLE.cap * 0.25) / 2, -0.4, 0.07, TITLE.cap * 0.25 - foot, 0.07); box(x, foot + 0.03, -0.3, 0.5, 0.06, 0.6); }
  const dots = { value: 0 }, board = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.985, 0.46), new THREE.ShaderMaterial({
    uniforms: { map: { value: destination('HARBOR  VIA CANYON      LAST SERVICE TONIGHT      ') }, time: dots },
    vertexShader: 'varying vec2 v; varying float far; void main(){ v=uv; vec4 p=modelViewMatrix*vec4(position,1.); far=-p.z; gl_Position=projectionMatrix*p; }',
    fragmentShader: `varying vec2 v; varying float far; uniform sampler2D map; uniform float time;
      void main(){ vec2 n=vec2(${Math.round((w / 0.46) * 24)}.,24.), c=floor(v*n), d=fract(v*n)-.5; float x=mod(c.x+floor(time*16.),620.);
        float on=texture2D(map,vec2((x+.5)/1024.,(c.y+4.5)/32.)).r, dot=smoothstep(.46,.3,length(d)); dot=mix(dot,.42,smoothstep(9.,26.,far));
        gl_FragColor=vec4(mix(vec3(.018,.012,.006),vec3(1.9,.92,.1),smoothstep(.35,.7,on))*dot+vec3(.004),1.); }`,
  }));
  board.position.set(0, -TITLE.cap / 2 - 0.42, -0.1); box(0, -TITLE.cap / 2 - 0.42, -0.2, w, 0.56, 0.16);
  group.add(board); scene.add(group);
  for (const x of [-0.36, -0.12, 0.14, 0.38]) lights.push({ s: TITLE.s + x * w, color: '#ffe9cf', power: 11, reach: 13, clear: true, pos: P(TITLE.s + x * w, TITLE.t + 0.9, ground + TITLE.y + 1.1) });
  return (t) => { dots.value = t; const dip = Math.sin(t * 0.7) > 0.985 && Math.sin(t * 47) > 0.2 ? 0.55 : 1; face.color.setScalar(1.05 * dip); };
}

/** Steam rising from grates along the wall. */
function buildSteam(scene, time) {
  const at = [], puffs = 7;
  for (let s = 34; s < LENGTH - 40; s += range(30, 58)) if (deckAt(s) !== null) at.push(P(s, -halfAt(s) + 0.75, deckAt(s)));
  const g = new THREE.InstancedBufferGeometry(), base = new THREE.PlaneGeometry(1, 1);
  g.index = base.index; g.attributes = { ...base.attributes };
  g.setAttribute('foot', new THREE.InstancedBufferAttribute(new Float32Array(at.flatMap((p) => Array(puffs).fill(p.toArray()).flat())), 3));
  g.setAttribute('age', new THREE.InstancedBufferAttribute(new Float32Array(at.flatMap((_, i) => Array.from({ length: puffs }, (_, k) => k / puffs + i * 0.37))), 1));
  g.instanceCount = at.length * puffs;
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { time },
    vertexShader: `attribute vec3 foot; attribute float age; uniform float time; varying vec2 v; varying float k,near,turn;
      void main(){ k=fract(age+time*.16); v=uv*2.-1.; turn=age*40.; vec3 p=foot+vec3(sin(age*30.+time*.4)*.25*k,k*2.9,k*.7); vec4 q=viewMatrix*vec4(p,1.); q.xy+=position.xy*(.45+k*2.1); near=-q.z; gl_Position=projectionMatrix*q; }`,
    fragmentShader: `varying vec2 v; varying float k,near,turn;
      void main(){ float c=cos(turn+k),s=sin(turn+k); vec2 p=mat2(c,-s,s,c)*v; float d=max(0.,1.-length(v)); float puff=d*d*(.7+.3*sin(p.x*5.+turn)*sin(p.y*4.+turn*2.));
        float a=puff*smoothstep(0.,.12,k)*(1.-k)*.3*smoothstep(.6,3.,near)*exp(-near/70.); gl_FragColor=vec4(vec3(.36,.37,.44),a); }`,
  }));
  m.frustumCulled = false; m.renderOrder = 4; m.layers.set(1);
  scene.add(m);
}

/** Flying cars in lanes over the harbor side. Returns update(time). */
function createTraffic(scene) {
  const N = 110, g = new THREE.BoxGeometry(1.5, 0.5, 1), body = new THREE.InstancedMesh(new THREE.BoxGeometry(1.7, 0.9, 4), new THREE.MeshBasicMaterial({ color: '#0d0b1a' }), N);
  const lights = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ fog: false }), N * 2), o = new THREE.Object3D(), span = LENGTH + 500;
  const cars = Array.from({ length: N }, (_, i) => {
    const lane = i % 5, dir = lane % 2 ? 1 : -1;
    lights.setColorAt(i * 2, tint('#dff2ff', 2.4)); lights.setColorAt(i * 2 + 1, tint('#ff2440', 2.2));
    return { from: rand() * span, dir, t: [46, 62, 90, 125, 170][lane], up: [14, 24, 34, 8, 44][lane] + range(-1, 1), v: range(17, 27) };
  });
  body.frustumCulled = lights.frustumCulled = false;
  scene.add(body, lights);
  return (time) => {
    cars.forEach((c, i) => {
      const s = ((((c.from + c.dir * c.v * time) % span) + span) % span) - 200, e = Math.min(LENGTH, Math.max(0, s));
      o.position.copy(P(s, c.t, baseAt(e) + c.up));
      o.rotation.y = headingAt(s) + (c.dir < 0 ? Math.PI : 0); o.updateMatrix(); body.setMatrixAt(i, o.matrix);
      for (const [k, z] of [[0, -2], [1, 2]]) { const p = o.position.clone(); o.translateZ(z); o.updateMatrix(); lights.setMatrixAt(i * 2 + k, o.matrix); o.position.copy(p); }
    });
    body.instanceMatrix.needsUpdate = lights.instanceMatrix.needsUpdate = true;
  };
}
const START = (s) => baseAt(s);

/** Everything past the fog: harbor plain, skyline and thousands of lights. Unfogged but dim. */
function buildValley(scene, fronts, screens) {
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshBasicMaterial({ color: '#0b0a1c', fog: false }));
  plane.rotation.x = -Math.PI / 2; plane.position.set(0, -2, -500);
  scene.add(plane);

  const towers = [new Mesher(), new Mesher(), new Mesher()], edges = new Mesher(), walls = new Mesher();
  for (let i = 0; i < 150; i++) {
    const s = range(-200, LENGTH + 500), t = range(190, 620), w = Math.round(range(8, 18)) * 2, [f, near] = facing(s, t);
    const col = new THREE.Color().lerpColors(new THREE.Color('#5a4a86'), new THREE.Color('#8a5a92'), rand()).multiplyScalar(1.1 - t / 900);
    let y = -2, half = w / 2;
    for (let k = 0, tall = range(30, 100) + (rand() < 0.15 ? 70 : 0); k < 3 && half > 4; k++, tall *= 0.45) { // stepped crowns
      towers[i % 3].block(f, -half, half, y, y + tall, -w / 2 - half, half - w / 2, { tile: 36, color: col });
      y += tall; half *= range(0.55, 0.85);
      if (rand() < 0.35) edges.block(f, -half * 1.3, half * 1.3, y, y + 0.7, half - w / 2, half - w / 2 + 0.6, { color: tint(rand() < 0.5 ? CYAN : MAGENTA, 1.2) });
    }
    if (rand() < 0.2) {
      const seed = new THREE.Color(rand(), 0, 0), at = (z, yy) => V(f.o.x + f.x.x * near * (w / 2 + 0.4) + f.z.x * z, yy, f.o.z + f.x.z * near * (w / 2 + 0.4) + f.z.z * z);
      walls.quad([at(-w + 2, 34), at(-2, 34), at(-2, 34 + w * 0.6), at(-w + 2, 34 + w * 0.6)], undefined, [seed, seed, seed, seed]);
    }
  }
  towers.forEach((mesher, i) => {
    const mat = new THREE.MeshBasicMaterial({ map: fronts[i].emissiveMap, vertexColors: true, fog: false });
    // Lift the dark facade off pure black so towers read as shapes against the sky.
    mat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = diffuseColor.rgb * 1.5 + vec3(.022,.017,.05);'); };
    scene.add(new THREE.Mesh(mesher.geometry(), mat));
  });

  scene.add(new THREE.Mesh(edges.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })), new THREE.Mesh(walls.geometry(), screens));

  const pos = [], col = [], tones = ['#ffb469', '#ffd9a8', '#9fd2ff', CYAN, MAGENTA].map((c) => new THREE.Color(c));
  for (let i = 0; i < 5000; i++) {
    const p = P(range(-300, LENGTH + 700), 70 + 900 * rand() ** 1.6, range(-1, 6));
    pos.push(p.x, p.y, p.z);
    const c = tones[Math.floor(rand() ** 1.7 * 5)], k = range(0.25, 1);
    col.push(c.r * k, c.g * k, c.b * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
}
