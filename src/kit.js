import * as THREE from 'three';
import { release } from './mesher.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CHUNK = 30; // metres of route per baked mesh

/** Keep only the corners a model uses: the light versions share the full ones' data, most of which they never touch. */
function compact(g) {
  const from = g.index.array, to = new Map(), index = new Uint32Array(from.length);
  for (let i = 0; i < from.length; i++) { if (!to.has(from[i])) to.set(from[i], to.size); index[i] = to.get(from[i]); }
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const { array, itemSize } = g.attributes[name], kept = new Float32Array(to.size * itemSize);
    for (const [a, b] of to) for (let c = 0; c < itemSize; c++) kept[b * itemSize + c] = array[a * itemSize + c];
    out.setAttribute(name, new THREE.BufferAttribute(kept, itemSize));
  }
  return out.setIndex(new THREE.BufferAttribute(index, 1));
}

/** Modelled facade modules (3 m wide, 3 m high, x from -3 to 0, facing +z) and street props: { name: [{ geometry, light, material }] }, light being its far-away version. */
export async function loadKit() {
  const { scene } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}kit.glb`);
  const pieces = {}, parts = (node) => { const list = []; node.traverse((o) => { if (o.isMesh) list.push(o); }); return list; };
  for (const node of scene.children) {
    if (node.name.endsWith('Far')) continue;
    const light = parts(scene.getObjectByName(`${node.name}Far`));
    pieces[node.name] = parts(node).map((o, i) => ({ geometry: compact(o.geometry), light: compact(light[i].geometry), material: o.material }));
  }
  return pieces;
}

/** Collects placed pieces, then bakes each chunk of road into one mesh per material. dress(material) returns the material to use. */
export function createBatcher(kit, dress) {
  const chunks = new Map(), dressed = new Map(), white = new THREE.Color(1, 1, 1);
  return {
    /** coarse: never needs the full model. */
    place(name, s, matrix, color = white, coarse = false) {
      const at = Math.max(0, Math.floor(s / CHUNK));
      if (!chunks.has(at)) chunks.set(at, new Map());
      const chunk = chunks.get(at);
      for (const part of kit[name]) {
        if (!chunk.has(part.material)) chunk.set(part.material, []);
        chunk.get(part.material).push({ full: part.geometry, light: part.light, matrix, color, coarse });
      }
    },
    /** Returns show(from, to, near): draws chunks touching that stretch of road, in full detail up to distance `near`. */
    build(scene) {
      const groups = [];
      for (const [at, byMaterial] of chunks) {
        const group = new THREE.Group(), full = new THREE.Group(), light = new THREE.Group();
        for (const [material, items] of byMaterial) {
          if (!dressed.has(material)) dressed.set(material, dress(material));
          const rooms = dressed.get(material).userData.rooms, close = items.filter((it) => !it.coarse), far = items.filter((it) => it.coarse);
          for (const [set, list, version] of [[group, far, 'light'], [full, close, 'full'], [light, close, 'light']]) {
            if (!list.length) continue;
            const mesh = new THREE.Mesh(bake(list, version, rooms), dressed.get(material));
            mesh.castShadow = set === full; mesh.receiveShadow = true;
            set.add(mesh);
          }
        }
        group.add(full, light);
        group.userData = { from: at * CHUNK - 15, to: (at + 1) * CHUNK + 15, full, light };
        scene.add(group); groups.push(group);
      }
      return (from, to, near) => {
        for (const g of groups) {
          const { full, light } = g.userData;
          g.visible = g.userData.to > from && g.userData.from < to;
          full.visible = near === Infinity || (g.userData.from + 15 < near && g.userData.to > near - 140); light.visible = !full.visible;
        }
      };
    },
  };
}

/** One geometry from many placed copies. rooms: uv becomes the place within the 3 m module and red a random seed, for the window shader. */
function bake(items, version, rooms) {
  let verts = 0, tris = 0;
  for (const { [version]: g } of items) { verts += g.attributes.position.count; tris += g.index.count; }
  const position = new Float32Array(verts * 3), normal = new Int8Array(verts * 4), uv = new Float32Array(verts * 2), color = new Uint8Array(verts * 4), index = new Uint32Array(tris);
  const n = new THREE.Matrix3(); // the kit file is exported with separate, tightly packed attributes
  let at = 0, to = 0;
  for (const { [version]: g, matrix, color: c } of items) { // plain arithmetic: this runs for millions of corners
    const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array, I = g.index.array, m = matrix.elements, q = n.getNormalMatrix(matrix).elements, count = P.length / 3;
    const seed = Math.abs(Math.sin(m[12] * 12.99 + m[13] * 78.23 + m[14] * 37.72) * 43758.55) % 1, red = (rooms ? seed : c.r) * 255;
    for (let i = 0; i < count; i++) {
      const k = at + i, a = i * 3, x = P[a], y = P[a + 1], z = P[a + 2], nx = N[a], ny = N[a + 1], nz = N[a + 2];
      position[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; position[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; position[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const u = q[0] * nx + q[3] * ny + q[6] * nz, v = q[1] * nx + q[4] * ny + q[7] * nz, w = q[2] * nx + q[5] * ny + q[8] * nz, l = 127 / Math.sqrt(u * u + v * v + w * w || 1);
      normal[k * 4] = u * l; normal[k * 4 + 1] = v * l; normal[k * 4 + 2] = w * l;
      uv[k * 2] = rooms ? x / 3 : U[i * 2]; uv[k * 2 + 1] = rooms ? y / 3 : U[i * 2 + 1];
      color[k * 4] = red; color[k * 4 + 1] = c.g * 255; color[k * 4 + 2] = c.b * 255; color[k * 4 + 3] = 255;
    }
    for (let i = 0; i < I.length; i++) index[to++] = I[i] + at;
    at += count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(color, 4, true));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return release(out);
}
