import * as THREE from 'three';
import { V } from './mesher.js';
import { ADS, INKS, SIGNS } from './textures.js';

const FLOOR = 3.3, M = 3; // M: size of a kit module
const TILE = { brick: 1.5, concrete: 4, tile: 2.4, iron: 2, plaster: 3.2, plate: 3, dark: 2, metal: 2, shutter: 2 };
/** bay: window spacing. pier/band: share of it that is wall. deep: how far the glass sits back. */
const STYLES = [
  { skin: 'dark', bay: 2.2, pier: 0.07, band: 0.42, deep: 0.16, lip: 'dark', strips: true, tones: ['#8f97b5'] },
  { skin: 'concrete', bay: 3.4, pier: 0.2, band: 1.15, deep: 0.55, lip: 'concrete', balcony: true, tones: ['#b3b0b4', '#a8a5ac', '#9a9aa6'] },
  { skin: 'plate', bay: 2.8, pier: 0.24, band: 0.9, deep: 0.3, lip: 'dark', strips: true, tones: ['#8c93a8', '#a08f94'] },
];
/** Kit houses: which modules make the bays, trims and corners. */
const APARTMENTS = {
  wall: 'uWall', bays: ['uDouble', 'uLarge', 'uSmall', 'uPlain'], first: 'uFrench', side: ['uWall', 'uSmall', 'uWall', 'uPlain'], doors: ['uDoor', 'uDoorS'],
  line: 'uCornice', every: 1, crown: 'uCrown', pier: 'uPier', pierTop: 'uPierTop', base: 'uBase',
  tones: ['#a8745f', '#7f9094', '#b5a58a', '#8d7a94', '#77856f', '#c2b5a5', '#96544a', '#6f7a95'],
};
const FACTORY = {
  wall: 'fWall', bays: ['fArch', 'fLarge', 'fDouble', 'fMedium'], first: 'fLarge', side: ['fWall', 'fWall', 'fMedium', 'fHigh'], doors: ['fDoor', 'fDoorS', 'fDoorWin'],
  line: 'fBand', every: 2, crown: 'fCrown', pier: 'fPier', pierTop: 'fPierTop', base: 'fBase',
  tones: ['#ffffff', '#d8c8c4', '#b9aeb4', '#e6cfc0', '#a99a9c'],
};

/** Dark glass with a ray-traced room behind every pane: walls, ceiling light, furniture, blinds. uv counts rooms. */
export function interiorGlass() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#0a0d18', roughness: 0.12, metalness: 0.2, envMapIntensity: 2.2 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt,vOut; varying vec2 vRoom; varying float vSeed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvAt=(modelMatrix*vec4(transformed,1.)).xyz; vOut=normal; vRoom=uv; vSeed=color.r*91.;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vAt,vOut; varying vec2 vRoom; varying float vSeed;
      float h1(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
      vec3 room(float seed){
        vec2 id=floor(vRoom), f=fract(vRoom); vec3 N=normalize(vOut), T=normalize(cross(vec3(0.,1.,0.),N)), r=normalize(vAt-cameraPosition);
        float a=h1(vec3(id,seed)), b=h1(vec3(id,seed+3.)), c=h1(vec3(id,seed+7.)), row=h1(vec3(id.y,seed,1.));
        float lit=step(a,.34+.4*step(.8,row));
        vec3 warm=mix(vec3(1.,.62,.3),vec3(1.,.82,.6),c), cool=vec3(.55,.8,1.), neon=c<.5?vec3(1.,.12,.6):vec3(.1,.85,1.);
        vec3 tone=b<.55?warm:b<.85?cool:neon;
        vec3 d=vec3(dot(r,T)/2.8,r.y/3.3,max(.02,dot(r,-N))/4.2), p=vec3(f,0.);
        d=mix(d,vec3(1e-3),vec3(lessThan(abs(d),vec3(1e-3)))); // never divide by zero: one bad pixel spreads through the reflections
        vec3 t=(step(vec3(0.),d)-p)/d; float k=min(t.x,min(t.y,t.z)); vec3 q=p+d*k;
        float shade=.55; vec3 wall=mix(vec3(.55,.5,.5),vec3(.4,.5,.6),c);
        if(k==t.z){ shade=.6; // back wall: a doorway, a picture, shelving
          wall*=1.-.75*step(abs(q.x-.2-.6*b),.11)*step(q.y,.68); wall=mix(wall,tone*1.6,step(abs(q.x-.75+.5*b),.1)*step(abs(q.y-.6),.09)*step(.5,c)); }
        else if(k==t.y){ shade=d.y>0.?.45+4.5*step(abs(q.x-.5),.07)*step(abs(q.z-.45),.3):.32; }
        else shade=.3+.45*q.z;
        float box=step(abs(q.x-.3-.4*c),.2)*step(q.y,.34)*step(.35,q.z); wall*=1.-.6*box; // furniture against the wall
        vec3 col=wall*tone*tone*shade*(1.5-.95*q.z);
        float blind=step(1.-f.y,(c<.16?.9:c<.42?.4:0.)*b+.02); col=mix(col,tone*tone*.15*(.7+.3*sin(f.y*150.)),blind);
        float drape=step(min(f.x,1.-f.x),.13*step(.6,b)); col=mix(col,tone*tone*.14,drape);
        col*=1.-.85*step(abs(f.x-.5),.012)-.0;
        float far=smoothstep(110.,240.,length(vAt-cameraPosition));
        return min(mix(col,tone*.3,far)*lit*1.05,vec3(3.))+vec3(.004,.006,.014)*(1.-lit);
      }`)
      .replace('#include <color_fragment>', '')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=room(vSeed);');
  };
  mat.userData.rooms = true;
  return mat;
}

/** LED wall playing one advert from the atlas, with pixel grid, scan bar and the odd glitch. */
export const screenMaterial = (atlas, time) => new THREE.ShaderMaterial({
  uniforms: { map: { value: atlas }, time }, vertexColors: true, side: THREE.DoubleSide,
  vertexShader: 'varying vec2 v; varying float seed,depth; void main(){ v=uv; seed=color.r*40.; vec4 p=modelViewMatrix*vec4(position,1.); depth=-p.z; gl_Position=projectionMatrix*p; }',
  fragmentShader: `varying vec2 v; varying float seed,depth; uniform sampler2D map; uniform float time;
    float h(float n){ return fract(sin(n*91.7)*4375.5); }
    void main(){
      float slot=floor(time/5.+seed), phase=fract(time/5.+seed), id=floor(h(slot+floor(seed*7.))*${ADS}.);
      float glitch=step(.965,h(floor(time*11.)+seed)), row=floor(v.y*24.);
      vec2 u=fract(v*.998+vec2(glitch*(h(row+floor(time*20.))-.5)*.25,0.)); u.x=clamp(u.x,.004,.996);
      vec3 c=texture2D(map,vec2((mod(id,4.)+u.x)/4.,1.-(floor(id/4.)+1.-u.y)/2.)).rgb;
      c*=smoothstep(0.,.04,phase)*(1.-smoothstep(.97,1.,phase));
      vec2 g=abs(fract(v*vec2(110.,70.))-.5); c*=mix(1.-.55*smoothstep(.3,.5,max(g.x,g.y)),.8,smoothstep(14.,40.,depth));
      c*=.85+.35*smoothstep(.12,0.,abs(fract(v.y+time*.13)-.5));
      gl_FragColor=vec4(c*1.7,1.);
      gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.03,.012,.07),smoothstep(90.,330.,depth)*.8);
    }`,
});

/**
 * Builder of detailed houses. into(name) gives the Mesher for a material; rand is the seeded random.
 * A frame { o, x, z } has its origin at the middle of the facade, z pointing at the street. `near` is the x
 * direction riders arrive from, so signs and screens face them.
 */
export function createBuilder(into, rand, addLight, addPiece) {
  const range = (a, b) => a + rand() * (b - a), pick = (a) => a[Math.floor(rand() * a.length)];
  const put = (name, f, x0, x1, y0, y1, z0, z1, color, skip = '') => into(name).block(f, x0, x1, y0, y1, z0, z1, { tile: TILE[name] ?? 1, color, skip });
  const neon = () => pick(['cyan', 'magenta', 'violet', 'warm', 'cyan', 'magenta']);
  const HUE = { cyan: '#3cf0ff', magenta: '#ff3cac', violet: '#8a5cff', warm: '#ffab5e' };

  /** Kit module with its right edge at x; far: only ever seen from a distance. */
  function piece(name, f, x, y, z = 0, { sx = 1, sy = 1, sz = 1, color, far = false } = {}) {
    const m = new THREE.Matrix4().makeBasis(f.x.clone().multiplyScalar(sx), V(0, sy, 0), f.z.clone().multiplyScalar(sz));
    addPiece(name, m.setPosition(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z), color, far);
  }
  /** Tall neon sign standing out from the wall, readable from both directions. */
  function blade(f, x, y, h = range(3.6, 6)) {
    const w = h / 4, i = Math.floor(rand() * SIGNS), u0 = i / SIGNS, u1 = (i + 1) / SIGNS, at = (z, yy, dx) => V(f.o.x + f.x.x * (x + dx) + f.z.x * z, yy, f.o.z + f.x.z * (x + dx) + f.z.z * z);
    put('dark', f, x - 0.1, x + 0.1, y - 0.12, y + h + 0.12, 0.42, 0.66 + w);
    for (const yy of [y + 0.4, y + h - 0.4]) put('dark', f, x - 0.04, x + 0.04, yy, yy + 0.08, 0, 0.5);
    const uv = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], a = 0.54, b = 0.54 + w;
    into('signs').quad([at(b, y, 0.11), at(a, y, 0.11), at(a, y + h, 0.11), at(b, y + h, 0.11)], uv);
    into('signs').quad([at(a, y, -0.11), at(b, y, -0.11), at(b, y + h, -0.11), at(a, y + h, -0.11)], uv);
    for (const k of [0.25, 0.75]) addLight(f, x, y + h * k, 0.6 + w, INKS[i % 6], h * 2.2, 13);
  }
  function screen(f, x0, x1, y0, y1, z) {
    const seed = new THREE.Color(rand(), 0, 0), at = (x, y) => V(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z);
    into('screen').quad([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)], undefined, [seed, seed, seed, seed]);
    addLight(f, (x0 + x1) / 2, (y0 + y1) / 2, z + 2, pick(INKS), (x1 - x0) * (y1 - y0) * 0.9, 24);
  }
  /** Billboard on legs, turned toward arriving riders. */
  function billboard(f, near, y, w, h) {
    const a = near * 1.05, g = { o: f.o.clone().addScaledVector(f.z, -2.2), x: f.x.clone().applyAxisAngle(V(0, 1, 0), a), z: f.z.clone().applyAxisAngle(V(0, 1, 0), a) };
    put('dark', g, -w / 2 - 0.15, w / 2 + 0.15, y + 1.4, y + h + 1.75, -0.35, 0);
    screen(g, -w / 2, w / 2, y + 1.55, y + h + 1.6, 0.03);
    for (const x of [-w / 2 + 0.5, 0, w / 2 - 0.5]) { put('dark', g, x - 0.1, x + 0.1, y, y + 1.5, -0.3, -0.1); into('dark').strut(g, [x, y, -1.8], [x, y + h, -0.35], 0.1); }
  }
  const unit = (f, x, y, z) => piece(rand() < 0.5 ? 'ac' : 'acOld', f, x, y + 0.32, z + 0.22);
  function balcony(f, x, y, w, z) {
    put('concrete', f, x - w / 2, x + w / 2, y - 0.16, y, z - 0.6, z + 1.05);
    const bar = into('dark'), top = y + 1.02, e = z + 1;
    if (rand() < 0.45) put(pick(['iron', 'plate']), f, x - w / 2, x + w / 2, y, top, e - 0.03, e + 0.03);
    else for (let u = x - w / 2; u <= x + w / 2 + 0.01; u += w / 9) bar.block(f, u - 0.015, u + 0.015, y, top, e - 0.015, e + 0.015, { skip: 'tb' });
    for (const u of [x - w / 2, x + w / 2]) bar.strut(f, [u, top, z], [u, top, e], 0.05);
    bar.block(f, x - w / 2, x + w / 2, top, top + 0.05, e - 0.03, e + 0.03);
    if (rand() < 0.3) unit(f, x + w / 4, y, z + 0.1);
    if (rand() < 0.2) into(neon()).block(f, x - w / 2, x + w / 2, y - 0.2, y - 0.17, z + 0.98, z + 1.02);
  }
  function fireEscape(f, x, y0, floors) {
    for (let k = 0; k < floors; k++) {
      const y = y0 + k * M + 0.25;
      piece('ePlatform', f, x, y, 0.88); piece('eRail', f, x + 0.08, y + 0.71, 1.12);
      if (k < floors - 1) piece('eStairs', f, x + 0.14, y + 2.47, 1.17);
    }
    piece('eLadder', f, x + 1.7, y0 - 2.4, 1.3);
  }
  function roof(f, w, d, y, near, busy) {
    const mid = -d / 2;
    if (rand() < 0.5) { // water tank on legs
      const x = range(-w / 4, w / 4), z = mid + range(-1, 1);
      for (const [a, b] of [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]]) into('dark').strut(f, [x + a, y, z + b], [x + a * 0.85, y + 1.9, z + b * 0.85], 0.12);
      into('plate').drum(f, x, z, y + 1.9, y + 4.2, 1.25); into('plate').drum(f, x, z, y + 4.2, y + 5, 1.35, 0);
    } else put('plaster', f, -w / 4, w / 5, y, y + 2.6, mid - 1.4, mid + 1.4); // stair head
    for (let i = 0; i < 2 + rand() * 3; i++) {
      const x = range(-w / 2 + 1, w / 2 - 1), z = -range(1, d - 1), k = range(0.7, 1.5);
      put(pick(['plate', 'iron', 'plaster']), f, x - k, x + k, y, y + k, z - k / 2, z + k / 2);
      if (rand() < 0.6) into('dark').drum(f, x, z, y + k, y + k + 0.12, k * 0.42);
    }
    if (rand() < 0.5 && w > 6) { // ventilation run
      const z = -range(1.5, d - 1.5), g = { o: f.o.clone().addScaledVector(f.z, z).addScaledVector(f.x, -w / 2 + 1), x: f.z, z: f.x };
      for (let k = 0; k < Math.floor((w - 2.6) / 1.8); k++) piece('duct', { ...g, x: f.z.clone().negate() }, 0, y + 0.45, k * 1.8);
      piece('ductVent', { ...g, x: f.z.clone().negate() }, 0, y + 0.45, Math.floor((w - 2.6) / 1.8) * 1.8);
    }
    into('metal').drum(f, w / 2 - 0.8, -1.2, y, y + range(1.2, 2.4), 0.16);
    if (rand() < 0.5) { // mast with a warning light
      const h = range(4, 10), x = range(-w / 3, w / 3);
      into('dark').strut(f, [x, y, mid], [x, y + h, mid], 0.12);
      for (let k = 1; k < 4; k++) into('dark').strut(f, [x - 0.5, y + (h * k) / 4, mid], [x + 0.5, y + (h * k) / 4, mid], 0.05);
      into('red').block(f, x - 0.11, x + 0.11, y + h, y + h + 0.2, mid - 0.11, mid + 0.11);
    }
    if (busy && w > 6 && rand() < 0.34) billboard(f, near, y, Math.min(9, w), range(3.4, 5));
  }

  /** Shopfront, awning and neon signs on a facade. */
  function dressStreet(f, near, w, floor0, floors) {
    // Street floor: shopfront with awning, sign band and light
    const c = neon(), sw = Math.min(w - 1.2, range(4, 7)), sx = range(-1, 1) * (w - sw) * 0.4;
    put('dark', f, sx - sw / 2, sx + sw / 2, floor0 + 2.35, floor0 + 3.15, 0, 0.35);
    const i = Math.floor(rand() * SIGNS), at = (x, y) => V(f.o.x + f.x.x * x + f.z.x * 0.37, y, f.o.z + f.x.z * x + f.z.z * 0.37);
    into('banner').quad([at(sx - sw / 2 + 0.1, floor0 + 2.42), at(sx + sw / 2 - 0.1, floor0 + 2.42), at(sx + sw / 2 - 0.1, floor0 + 3.08), at(sx - sw / 2 + 0.1, floor0 + 3.08)], [[0, i / SIGNS], [1, i / SIGNS], [1, (i + 1) / SIGNS], [0, (i + 1) / SIGNS]]);
    put(pick(['iron', 'plate']), f, sx - sw / 2, sx + sw / 2, floor0 + 2.2, floor0 + 2.3, 0, 1.15);
    into(c).block(f, sx - sw / 2, sx + sw / 2, floor0 + 2.14, floor0 + 2.18, 1.05, 1.1);
    if (rand() < 0.75 && floors > 1) { const x = near * (w / 2 - range(0.6, 1.6)); blade(f, x, floor0 + range(3.4, 4.6), Math.min(6, (floors - 1) * FLOOR)); }
    if (floors > 2 && rand() < 0.35) blade(f, near * range(-w / 4, w / 5), floor0 + FLOOR + range(0.5, 2), range(3, 5));
    addLight(f, sx, floor0 + 1.9, 1.3, HUE[c], 9, 9);
    addLight(f, sx, floor0 + 2.75, 0.9, INKS[(i + 2) % 6], 7, 8);
  }
  /** The four walls of a house as frames, the one riders see first after the facade. */
  const around = (f, near, w, d) => [
    { o: f.o.clone().addScaledVector(f.x, (near * w) / 2).addScaledVector(f.z, -d / 2), z: f.x.clone().multiplyScalar(near), x: f.z.clone().multiplyScalar(-near) },
    { o: f.o.clone().addScaledVector(f.x, (-near * w) / 2).addScaledVector(f.z, -d / 2), z: f.x.clone().multiplyScalar(-near), x: f.z.clone().multiplyScalar(near) },
    { o: f.o.clone().addScaledVector(f.z, -d), z: f.z.clone().negate(), x: f.x.clone().negate() },
  ];

  /** House from the scanned kit: bays of real windows between trims, piers and a cornice. detail as in tower(). */
  function house(f, near, w, d, y0, floor0, floors, detail, bothSides = false) {
    const st = rand() < 0.52 ? APARTMENTS : FACTORY, color = new THREE.Color(pick(st.tones)), far = !detail, top = floor0 + floors * M;
    const [side, other, back] = around(f, near, w, d), n = Math.max(1, Math.round(w / M)), sx = w / (n * M);
    const middle = pick(st.bays), edge = pick(st.bays), odd = rand() < 0.4, piers = rand() < 0.6;
    const wall = (g, width, choose, foot) => {
      const count = Math.max(1, Math.round(width / M)), k = width / (count * M);
      for (let level = foot; level < floors; level++) for (let i = 0; i < count; i++) piece(choose(i, level, count), g, -width / 2 + (i + 1) * M * k, floor0 + level * M, 0, { sx: k, color, far });
      for (let level = st.every; level < floors; level += st.every) for (let i = 0; i < count; i++) piece(st.line, g, -width / 2 + (i + 1) * M * k, floor0 + level * M - 0.1, 0.01, { sx: k, color, far });
      for (let i = 0; i < count; i++) piece(st.crown, g, -width / 2 + (i + 1) * M * k, top - 0.02, 0.01, { sx: k, color, far });
      for (const i of piers ? Array.from({ length: count + 1 }, (_, q) => q) : [0, count]) {
        const x = Math.min(width / 2 - 0.12, Math.max(-width / 2 + 0.12, -width / 2 + i * M * k));
        for (let level = 0; level < floors; level++) piece(st.pier, g, x, floor0 + level * M, 0.005, { color, far });
        if (detail) piece(st.pierTop, g, x, top - 0.02, 0.03, { color });
      }
    };
    wall(f, w, (i, level, count) => (level < 0 ? st.wall : level === 0 && detail ? st.first : odd && (level + i) % 3 === 0 ? st.bays[(i + level) % 4] : i === 0 || i === count - 1 ? edge : middle), -1);
    const row = Array.from({ length: 8 }, () => pick(st.side));
    wall(side, d, (i) => row[i], -1);
    if (bothSides) wall(other, d, (i) => row[i], -1);
    else for (let level = -1; level < floors; level++) piece(st.wall, other, d / 2, floor0 + level * M, 0, { sx: d / M, color });
    piece(st.wall, back, w / 2, floor0 - M, 0, { sx: w / M, sy: floors + 1, color });
    const tone = color.clone().multiplyScalar(0.8);
    put(st === FACTORY ? 'brick' : 'plaster', f, -w / 2, w / 2, y0, floor0 - M, -d, 0, tone, 'tbk');
    put('slab', f, -w / 2, w / 2, top - 0.1, top + 0.02, -d, 0);
    put('concrete', f, -w / 2, w / 2, top, top + 0.5, -0.35, -0.02, tone, 'b'); for (const x of [-w / 2, w / 2 - 0.3]) put('concrete', f, x, x + 0.3, top, top + 0.5, -d, 0, tone, 'b');
    if (rand() < (detail ? 0.35 : 0.2)) into(neon()).block(f, -w / 2 - 0.05, w / 2 + 0.05, top - 0.14, top - 0.09, 0.3, 0.34);
    if (detail) {
      for (let i = 0; i < n; i++) piece(st.base, f, -w / 2 + (i + 1) * M * sx, floor0, 0, { sx, color });
      const escape = floors > 2 && n > 2 && rand() < 0.5 ? -w / 2 + (Math.floor(rand() * (n - 1)) + 1) * M * sx : null;
      if (escape !== null) fireEscape(f, escape, floor0 + M, floors - 1);
      for (let level = 1; level < floors; level++) for (let i = 0; i < n; i++) {
        const x = -w / 2 + (i + 0.5) * M * sx;
        if ((escape === null || Math.abs(x - escape) > 3.3) && rand() < 0.2) unit(f, x + pick([-1.1, 1.1]) * sx, floor0 + level * M + 0.1, 0.02);
      }
      into('plate').drum(f, w / 2 - 0.35, 0.16, floor0 - M, top, 0.07, 0.07, 8);
      dressStreet(f, near, w, floor0, floors);
    } else if (floors > 5 && rand() < 0.3) wallScreen(f, near, w, d, top);
    roof(f, w, d, top, near, true);
  }

  /** Giant screen on the wall riders see first. */
  function wallScreen(f, near, w, d, top) {
    const [g] = around(f, near, w, d), sw = Math.min(d - 1.5, 9), sy = top - range(3, 5) - sw * 0.7;
    put('dark', g, -sw / 2 - 0.2, sw / 2 + 0.2, sy - 0.2, sy + sw * 0.7 + 0.2, 0, 0.35); screen(g, -sw / 2, sw / 2, sy, sy + sw * 0.7, 0.38);
  }

  /** One building. floor0: height of its street floor; everything below is plain. detail 1 = beside the road. */
  function tower(f, near, w, d, y0, floor0, y1, detail) {
    const st = pick(STYLES), tone = new THREE.Color(pick(st.tones)).multiplyScalar(detail ? 1 : 0.85), seed = new THREE.Color(rand(), 0, 0);
    const floors = Math.max(1, Math.round((y1 - floor0) / FLOOR)), top = floor0 + floors * FLOOR, foot = floor0 - (detail ? 1 : 4) * FLOOR;
    const nx = Math.max(1, Math.round(w / st.bay)), nz = Math.max(1, Math.round(d / st.bay)), bx = w / nx, bz = d / nz, g = st.deep;
    put(st.skin, f, -w / 2, w / 2, y0, foot, -d, 0, tone, 'tbk');
    // Glass core with the rooms, sized so panes line up with the bays
    const pane = (q, n) => into('glass').quad(q.map(([x, y, z]) => V(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z)), [[0, 0], [n, 0], [n, (top - foot) / FLOOR], [0, (top - foot) / FLOOR]], [seed, seed, seed, seed]);
    pane([[-w / 2, foot, -g], [w / 2, foot, -g], [w / 2, top, -g], [-w / 2, top, -g]], nx);
    pane([[w / 2 - g, foot, 0], [w / 2 - g, foot, -d], [w / 2 - g, top, -d], [w / 2 - g, top, 0]], nz);
    pane([[-w / 2 + g, foot, -d], [-w / 2 + g, foot, 0], [-w / 2 + g, top, 0], [-w / 2 + g, top, -d]], nz);
    // Wall in front of it: piers and floor bands stand proud, so every window has a real reveal
    const px = (bx * st.pier) / 2, pz = (bz * st.pier) / 2, out = st.strips ? 0.05 : 0;
    for (let i = 0; i <= nx; i++) { const x = -w / 2 + i * bx; put(st.skin, f, Math.max(-w / 2, x - px), Math.min(w / 2, x + px), foot, top, -g - 0.05, out, tone, 'tbk'); }
    for (let i = 0; i <= nz; i++) {
      const z = -i * bz, a = Math.max(-d, z - pz), b = Math.min(0, z + pz);
      put(st.skin, f, w / 2 - g - 0.05, w / 2 + out, foot, top, a, b, tone, 'tbl'); put(st.skin, f, -w / 2 - out, -w / 2 + g + 0.05, foot, top, a, b, tone, 'tbr');
    }
    for (let k = 0; k <= Math.round((top - foot) / FLOOR); k++) {
      const y = foot + k * FLOOR, lo = Math.max(foot, y - st.band * 0.35), hi = Math.min(top, y + st.band * 0.65);
      if (hi > lo) put(st.skin, f, -w / 2 - 0.03, w / 2 + 0.03, lo, hi, -d, 0.03, tone, 'k');
      if (detail && k && hi < top) put(st.lip, f, -w / 2 - 0.09, w / 2 + 0.09, hi, hi + 0.07, -d, 0.1, tone, 'k'); // sill line
    }
    put(st.lip, f, -w / 2 - 0.3, w / 2 + 0.3, top - 0.05, top + 0.35, -d - 0.3, 0.32, tone); // cornice, then a parapet
    put(st.skin, f, -w / 2, w / 2, top + 0.35, top + 1, -0.3, 0, tone, 'b'); for (const x of [-w / 2, w / 2 - 0.3]) put(st.skin, f, x, x + 0.3, top + 0.35, top + 1, -d, 0, tone, 'b');

    if (st.strips && rand() < 0.2) for (const x of [-w / 2 - 0.02, w / 2 + 0.02]) into(near * x > 0 ? 'cyan' : 'violet').block(f, x - 0.04, x + 0.04, floor0, top + 0.3, 0.02, 0.09, { skip: 'tb' });
    if (rand() < (detail ? 0.4 : 0.22)) into(neon()).block(f, -w / 2 - 0.32, w / 2 + 0.32, top + 0.12, top + 0.2, 0.32, 0.36);
    if (detail) {
      for (let k = 1; k < floors; k++) for (let i = 0; i < nx; i++) {
        const x = -w / 2 + (i + 0.5) * bx, y = floor0 + k * FLOOR;
        if (st.balcony && rand() < 0.5) balcony(f, x, y + st.band * 0.65 - 0.9, bx * 0.86, 0);
        else if (rand() < 0.22) unit(f, x + range(-0.3, 0.3), y - 0.45, 0.05);
      }
      if (st.pipes || rand() < 0.4) for (const [x, r] of [[w / 2 - 0.5, 0.13], [w / 2 - 0.85, 0.08]]) into('plate').drum(f, x, 0.2, y0, top, r, r, 8);
      dressStreet(f, near, w, floor0, floors);
    } else if (floors > 5 && rand() < 0.3) wallScreen(f, near, w, d, top);
    // Tall ones step back and carry on
    if (floors > 4 && w > 8 && rand() < 0.55) {
      const inner = { ...f, o: f.o.clone().addScaledVector(f.z, -range(1.2, 2.4)).addScaledVector(f.x, range(-0.8, 0.8)) };
      tower(inner, near, w * 0.66, d * 0.62, top, top + FLOOR, top + FLOOR * Math.round(range(2, 6)), 0);
    } else roof(f, w, d, top + 0.35, near, true);
  }
  return { tower, house, piece, screen, put, neon, HUE };
}
