import * as THREE from 'three';
import { cancelCharge, createRide, respawn, step, DT } from './skate.js';
import { headingAt, deckAt, baseAt, gradeAt, pointAt } from './route.js';
import { buildCity } from './city.js';
import { createLook, guess } from './look.js';
import { loadHuman } from './human.js';
import { loadMotion } from './motion.js';
import { loadScans, shrink } from './textures.js';
import { loadKit } from './kit.js';
import { createRider } from './rider.js';
import { createChase } from './camera.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createSparks } from './sparks.js';
import { createGhost } from './ghost.js';
import { createUI, settings } from './ui.js';
import { loadJolt, startCrash } from './crash.js';

/** What to try next, shown as each chance comes up: [from, to, text]. */
const HINTS = [
  [28, 58, 'Hold Space, let go to jump'], [64, 92, 'Ride onto the ledge to grind it'], [196, 236, 'In the air, tap Space to flip'],
  [256, 278, 'Jump the gap: hold Space, let go at the edge'], [318, 350, 'On the rail, try A, D or S'], [400, 440, 'After a jump, A or D spins'],
  [494, 520, 'Hold Space, let go at the edge'], [825, 849, 'Last gap: hold Space, let go at the edge'],
];

async function boot() {
  const canvas = document.getElementById('view');
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) { document.body.dataset.state = 'message'; return; }
  // The driver was reset (sleep, update, out of memory): stop, then start clean once it is back
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onKey('blur'); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  const renderer = new THREE.WebGLRenderer({ canvas, context: gl });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(68, 1, 0.1, 1600);
  THREE.DefaultLoadingManager.onProgress = (_, done, all) => document.getElementById('loading').style.setProperty('--done', (0.75 * done) / Math.max(all, 30));
  const [human, scans, kit, motion] = await Promise.all([loadHuman(), loadScans(), loadKit(), loadMotion(), document.fonts.load('800 92px "Barlow Condensed"')]);
  const textureDetail = () => {
    const level = settings.graphics === 'auto' ? guess(renderer) : settings.graphics;
    return { low: 2, medium: 4 }[level] ?? 8;
  };
  const sharp = textureDetail(), light = sharp === 2, seen = new Set();
  let graphicsSaved = true;
  const maps = (m) => { for (const v of Object.values(m)) if (v?.isTexture && !seen.has(v.source)) { seen.add(v.source); shrink(v, light ? 512 : 1024, sharp); } };
  Object.values(scans).forEach(maps); Object.values(kit).flat().forEach((part) => maps(part.material));
  const { lamps, lights, wet, update: updateCity } = buildCity(scene, scans, kit, light);
  const look = createLook(renderer, scene, camera, lamps, lights, wet);
  const rider = createRider(scene, human, motion), chase = createChase(camera, settings), audio = createAudio(settings), sparks = createSparks(scene), ghost = createGhost(scene, rider.board);
  const focus = new THREE.Vector3(), ground = new THREE.Vector3(), normal = new THREE.Vector3(), tilt = new THREE.Euler(0, 0, 0, 'YXZ');

  let state = 'menu', ride = createRide(), crash = null, acc = 0, last = performance.now(), clock = 0, crashedAt = 0, resumeTo = 'play';
  const from = {}, view = {};
  const keep = (o) => { o.x = ride.x; o.y = ride.y; o.z = ride.z; o.heading = ride.heading; };

  const ui = createUI({
    play: () => startRun('time'), attack: () => startRun('attack'), 'restart-run': () => startRun(),
    resume() { go(resumeTo); audio.mute(false); },
    menu() { ride = createRide(); place(); go('menu'); audio.mute(false); audio.play('menu'); },
    setting(name, persisted) {
      if (name === 'graphics') { graphicsSaved = persisted; look.setQuality(settings.graphics); }
      if (name === 'volume' || name === 'music') audio.volume();
    },
    reload() {
      if (state !== 'pause' || window.confirm('End this run and reload the game with the new textures?')) location.reload();
    },
    full: fullScreen,
  });
  function fullScreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
  addEventListener('keydown', (e) => { if (e.code === 'KeyF' && !e.repeat && !e.metaKey && !e.ctrlKey) fullScreen(); });
  // Sound may only start with the first click or key
  for (const first of ['pointerdown', 'keydown']) addEventListener(first, () => { audio.start(); if (state === 'menu') audio.play('menu'); }, { once: true });
  const riding = () => state === 'play' || state === 'crash';
  const input = createInput(canvas, onKey, riding, (dx, dy) => { if (state === 'play' || state === 'menu') chase.turn(dx, dy); });
  look.onQuality = (text) => ui.note(text, textureDetail() !== sharp, graphicsSaved);
  look.setQuality(settings.graphics);
  loadJolt();

  function go(next) {
    const was = riding();
    if (next === 'pause') cancelCharge(ride);
    if (next !== 'play') look.rest();
    state = next; input.clear(); ui.state(next, ride.s);
    if (riding()) { if (!was) input.capture(); } else input.release();
  }
  function place() {
    crash?.dispose(); crash = null; acc = 0; look.rest();
    keep(from); keep(view); rider.reset(); rider.update(DT, ride, view); chase.snap(ride, view);
  }
  function startRun(mode = ride.mode) {
    audio.start(); audio.mute(false);
    audio.play('ride', true);
    if (mode === 'time') ghost.start();
    ride = createRide(mode); place(); go('play'); ui.hud(ride);
  }
  function onKey(key) {
    if (key === 'restart' && state === 'finish') return startRun();
    if ((key === 'restart' && riding()) || (key === 'confirm' && state === 'crash' && clock - crashedAt > 0.45)) {
      respawn(ride); place();
      // Keep W held through a respawn: only the crash screen needs clearing
      if (state === 'crash') { state = 'play'; ui.state('play'); }
    }
    if (key === 'pause' && ui.pageOpen) return ui.back();
    if (riding() && (key === 'pause' || key === 'blur')) { resumeTo = state; go('pause'); audio.mute(true); }
    else if (state === 'pause' && key === 'pause') { go(resumeTo); audio.mute(false); }
  }

  function handle({ type, v }) {
    audio.hit(type, type === 'combo' ? 0 : v); rider.on(type, v);
    if (type === 'land') { chase.bump(v * 0.008); if (v > 5) sparks.emit(ride, ride.heading, ride.speed, 14, 1.5); }
    if (type === 'wall') { chase.bump(0.04); sparks.emit(ride, ride.heading, ride.speed, 10); }
    if (type === 'land') input.rumble(v / 9, 90);
    if (type === 'crash') input.rumble(1, 280);
    if (type === 'grind') sparks.emit(ride, ride.heading, ride.speed, 24);
    if (type === 'checkpoint') ui.split(v, ride);
    if (type === 'combo') ui.combo(v);
    if (type === 'finish') { if (ui.finish(ride)) ghost.keep(); go('finish'); audio.play('menu'); }
    if (type === 'crash') {
      sparks.emit(ride, ride.heading, ride.speed, 40, 4); chase.bump(0.1);
      rider.update(0, ride, ride);
      crash = startCrash(rider, ride);
      state = 'crash'; crashedAt = clock; ui.crash(ride.crashed); ui.state('crash');
    }
  }

  function coast() { // roll out and stop behind the finish screen
    const rel = ride.heading - headingAt(ride.s);
    return { brake: ride.speed > 0, left: rel < -0.05, right: rel > 0.05 };
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (state !== 'pause') clock += dt;
    input.poll(dt);

    if (state === 'play' || state === 'finish') {
      for (acc += dt; acc >= DT && !ride.crashed; acc -= DT) {
        keep(from);
        step(ride, ride.finished ? coast() : input.read());
        for (const e of ride.events.splice(0)) handle(e);
      }
    }
    if (state === 'play' || state === 'finish' || state === 'menu') {
      // Draw between the last two physics steps so motion is smooth at any refresh rate
      const k = state === 'menu' ? 1 : Math.min(1, acc / DT);
      for (const c of ['x', 'y', 'z', 'heading']) view[c] = from[c] + (ride[c] - from[c]) * k;
      if (rider.update(dt, ride, view)) audio.hit('push');
      if (ride.grind) sparks.emit(view, ride.heading, ride.speed, Math.ceil(dt * 160));
      ride.showing = state === 'menu';
      if (state === 'menu') chase.menu(dt, clock, view); else if (state === 'finish' && ride.speed < 5) chase.finish(dt, view, ride.stance); else chase.chase(dt, ride, view);
      focus.set(view.x, view.y, view.z);
    } else if (state === 'crash') {
      // Slow the impact, not the camera, retry input or pause clock.
      const scale = chase.impactSpeed(clock - crashedAt);
      crash.step(dt * scale); chase.crash(dt, crash.hips, ride.heading);
      focus.copy(crash.hips);
    }
    if (state !== 'pause') {
      sparks.update(dt); updateCity(clock);
      audio.update(ride, state === 'play' || state === 'finish');
      pointAt(ride.s, 0, deckAt(ride.s) ?? baseAt(ride.s), ground);
      normal.set(0, 1, 0).applyEuler(tilt.set(Math.atan(gradeAt(ride.s)), headingAt(ride.s), 0));
      look.update(dt, ride.s, focus, ground, normal, state === 'play' ? ride.speed : 0, state === 'menu' || chase.facing() > 0.9);
      if (ride.mode === 'time') ghost.update(ride, settings.ghost && state === 'play');
      if (state === 'play' || state === 'crash') {
        ui.hud(ride);
        const pad = 'pad' in document.body.dataset;
        const hint = HINTS.find(([a, b]) => ride.s > a && ride.s < b)?.[2] ?? '';
        ui.prompt(state === 'crash' ? `${pad ? 'Y' : 'R'} to last checkpoint` : !ride.started ? `Hold ${pad ? 'RT' : 'W'} to push` : hint);
      }
    }
    look.render();
  }

  ui.progress(0.9); place(); await look.warm(); ui.progress(1); go('menu');
  if (import.meta.env.DEV) window.__night = { get ride() { return ride; }, get state() { return state; }, get crash() { return crash; }, input, renderer, camera, rider, scene, THREE, rideOf: createRide };
  requestAnimationFrame(frame);
}
boot().catch((e) => { console.error(e); document.body.dataset.state = 'broken'; });
