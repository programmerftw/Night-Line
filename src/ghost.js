import * as THREE from 'three';
import { pointAt } from './route.js';

const KEY = 'nightline.ghost', RATE = 10; // samples per second
const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) && v.length > 40 ? v : null; } catch { return null; } };

/** An amber outline of the best run to race against. Samples are s, t, height and heading, as whole numbers. */
export function createGhost(scene, board) {
  const group = new THREE.Group(), glow = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb000').multiplyScalar(1.5), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  board.traverse((o) => { if (o.isMesh) { const m = new THREE.Mesh(o.geometry, glow); m.position.copy(o.position); group.add(m); } });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.12, 1.7, 12, 1, true).translate(0, 0.95, 0), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying float h; void main(){ h=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying float h; void main(){ gl_FragColor=vec4(vec3(1.,.62,.05)*(1.-h)*.5,1.); }',
  }));
  group.add(beam); group.visible = false; scene.add(group);
  let best = load(), log = [];
  return {
    start() { log = []; best = load(); },
    /** Note where the rider is, and show where the best run was at this moment. */
    update(r, show) {
      while (r.started && !r.finished && log.length / 4 <= r.time * RATE) log.push(Math.round(r.s * 100), Math.round(r.t * 100), Math.round(r.y * 100), Math.round((r.heading + r.spin) * 100));
      const at = r.time * RATE, i = Math.floor(at) * 4, f = at - Math.floor(at);
      group.visible = !!(show && best && r.started && !r.finished && i + 7 < best.length && Math.abs(best[i] / 100 - r.s) > 1.2);
      if (!group.visible) return;
      const mix = (k) => (best[i + k] + (best[i + 4 + k] - best[i + k]) * f) / 100;
      pointAt(mix(0), mix(1), mix(2), group.position); group.rotation.y = mix(3);
    },
    /** Keep this run as the one to beat. */
    keep() { best = log; try { localStorage.setItem(KEY, JSON.stringify(log)); } catch { /* not remembered */ } },
  };
}
