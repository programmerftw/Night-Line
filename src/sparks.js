import * as THREE from 'three';

const MAX = 260;
/** Short hot streaks for grinds, hard landings and crashes. */
export function createSparks(scene) {
  const list = Array.from({ length: MAX }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3() }));
  const g = new THREE.BufferGeometry(), pos = new Float32Array(MAX * 6), col = new Float32Array(MAX * 6);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  mesh.frustumCulled = false;
  scene.add(mesh);
  let next = 0;
  const r = () => Math.random() - 0.5;
  return {
    emit(at, heading, speed, count, spread = 2.5) {
      for (let i = 0; i < count; i++) {
        const s = list[next++ % MAX], v = speed * (0.35 + Math.random() * 0.4);
        s.life = 0.25 + Math.random() * 0.4;
        s.p.set(at.x + r() * 0.15, at.y + 0.02, at.z + r() * 0.15);
        s.v.set(-Math.sin(heading) * v + r() * spread, 0.6 + Math.random() * spread, -Math.cos(heading) * v + r() * spread);
      }
    },
    update(dt) {
      list.forEach((s, i) => {
        s.life -= dt; s.v.y -= 9.81 * dt; s.p.addScaledVector(s.v, dt);
        const k = Math.max(0, s.life) * 5, j = i * 6;
        for (let e = 0; e < 2; e++) {
          pos[j + e * 3] = s.p.x - s.v.x * 0.022 * e; pos[j + e * 3 + 1] = s.p.y - s.v.y * 0.022 * e; pos[j + e * 3 + 2] = s.p.z - s.v.z * 0.022 * e;
          col[j + e * 3] = k * 1.6 * (1 - e); col[j + e * 3 + 1] = k * 0.85 * (1 - e); col[j + e * 3 + 2] = k * 0.3 * (1 - e);
        }
      });
      g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
    },
  };
}
