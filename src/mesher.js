import * as THREE from 'three';
import { headingAt, pointAt } from './route.js';

/** Once a still geometry is on the graphics card, its copy in main memory is only a burden. */
export function release(g) {
  g.computeBoundingSphere();
  for (const a of [...Object.values(g.attributes), g.index]) a?.onUpload(function drop() { this.array = null; });
  return g;
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const P = (s, t, y) => pointAt(s, t, y, V());
export const WHITE = new THREE.Color(1, 1, 1);
const WHITE4 = [WHITE, WHITE, WHITE, WHITE];
const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** Collects quads, then becomes one geometry. */
export class Mesher {
  p = []; n = []; u = []; c = [];
  /** Corners counter-clockwise seen from the front; uvs and colors per corner. */
  quad(q, uv = UNIT, col = WHITE4) {
    const n = V().subVectors(q[1], q[0]).cross(V().subVectors(q[3], q[0])).normalize();
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(q[i].x, q[i].y, q[i].z); this.n.push(n.x, n.y, n.z);
      this.u.push(uv[i][0], uv[i][1]); this.c.push(col[i].r, col[i].g, col[i].b);
    }
  }
  /** Ribbon along the road between two profiles f(s) -> [t, y]. Faces (f0->f1) x forward. */
  sweep(s0, s1, step, f0, f1, u0, u1, vScale, c0 = WHITE, c1 = c0) {
    const n = Math.max(1, Math.round((s1 - s0) / step)), u = (v, s) => (typeof v === 'function' ? v(s) : v);
    for (let i = 0; i < n; i++) {
      const a = s0 + ((s1 - s0) * i) / n, b = s0 + ((s1 - s0) * (i + 1)) / n;
      this.quad([P(a, ...f0(a)), P(a, ...f1(a)), P(b, ...f1(b)), P(b, ...f0(b))],
        [[u(u0, a), a / vScale], [u(u1, a), a / vScale], [u(u1, b), b / vScale], [u(u0, b), b / vScale]], [c0, c1, c1, c0]);
    }
  }
  /** Upright box around (s, t): w along the road, d across it. */
  box(s, t, w, d, y0, y1, { color = WHITE, bottom = false } = {}) {
    const h = headingAt(s), f = { o: P(s, t, 0), x: V(-Math.sin(h), 0, -Math.cos(h)), z: V(Math.cos(h), 0, -Math.sin(h)) };
    this.block(f, -w / 2, w / 2, y0, y1, -d / 2, d / 2, { tile: 4, color, skip: bottom ? '' : 'b' });
  }
  /**
   * Box in a building frame { o, x, z } (x runs along the facade, z out of it, y up). uv in metres / tile.
   * skip lists faces to leave out: f(ront) k(back) r(+x) l(-x) t(op) b(ottom).
   */
  block(f, x0, x1, y0, y1, z0, z1, { tile = 4, color = WHITE, skip = '' } = {}) {
    const at = (x, y, z) => V(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z);
    const col = [color, color, color, color], k = 1 / tile;
    const face = (name, q, a0, b0, a1, b1) => { if (!skip.includes(name)) this.quad(q.map((c) => at(...c)), [[a0 * k, b0 * k], [a1 * k, b0 * k], [a1 * k, b1 * k], [a0 * k, b1 * k]], col); };
    face('f', [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], x0, y0, x1, y1);
    face('k', [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], -x1, y0, -x0, y1);
    face('r', [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], -z1, y0, -z0, y1);
    face('l', [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], z0, y0, z1, y1);
    face('t', [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], x0, -z1, x1, -z0);
    face('b', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], x0, z0, x1, z1);
  }
  /** Upright cylinder or cone in a building frame. */
  drum(f, x, z, y0, y1, r0, r1 = r0, sides = 14) {
    const at = (i, r, y) => { const a = (i / sides) * Math.PI * 2, u = x + Math.sin(a) * r, w = z + Math.cos(a) * r; return V(f.o.x + f.x.x * u + f.z.x * w, y, f.o.z + f.x.z * u + f.z.z * w); };
    for (let i = 0; i < sides; i++) {
      const u0 = i / 4, u1 = (i + 1) / 4;
      this.quad([at(i, r0, y0), at(i + 1, r0, y0), at(i + 1, r1, y1), at(i, r1, y1)], [[u0, y0 / 2], [u1, y0 / 2], [u1, y1 / 2], [u0, y1 / 2]]);
      if (r1) this.quad([at(i, r1, y1), at(i + 1, r1, y1), at(i + 1, 0, y1), at(i, 0, y1 + 0.001)]);
    }
  }
  /** Square-section bar between two points of a building frame. */
  strut(f, a, b, w) {
    const at = ([x, y, z]) => V(f.o.x + f.x.x * x + f.z.x * z, y, f.o.z + f.x.z * x + f.z.z * z);
    const p = at(a), q = at(b), dir = q.clone().sub(p).normalize(), u = V().crossVectors(dir, Math.abs(dir.y) > 0.9 ? f.x : V(0, 1, 0)).normalize().multiplyScalar(w / 2), v = V().crossVectors(u, dir).normalize().multiplyScalar(w / 2);
    const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => u.clone().multiplyScalar(i).addScaledVector(v, j));
    ring.forEach((r, i) => { const s = ring[(i + 1) % 4]; this.quad([p.clone().add(s), p.clone().add(r), q.clone().add(r), q.clone().add(s)].reverse()); });
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    this.p = this.n = this.u = this.c = [];
    return release(g);
  }
}
