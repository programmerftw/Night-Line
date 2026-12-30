const KEYS = { KeyW: 'push', KeyS: 'brake', KeyA: 'left', KeyD: 'right', Space: 'ollie', ArrowUp: 'push', ArrowDown: 'brake', ArrowLeft: 'left', ArrowRight: 'right' };
const SWIPE = 0.9; // a two-finger swipe counts a little less than the same mouse travel

/**
 * Held keys as plain booleans; onKey gets 'restart', 'pause' and 'blur'; onLook gets mouse or trackpad travel in pixels.
 * While riding the pointer is captured, so looking around never runs out of screen.
 */
export function createInput(canvas, onKey, isRiding, onLook) {
  const held = { push: false, brake: false, left: false, right: false, ollie: false }, pad = { ...held };
  let buttons = [], activePad = null, stale = true; // Ignore A until released after a menu choice.
  let freed = 0;
  const clear = () => { for (const k in held) held[k] = pad[k] = false; stale = true; };
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Esc also releases a captured pointer, which has already paused the game
    if (e.code === 'Escape' && !e.repeat && performance.now() - freed > 400) onKey('pause');
    if (e.code === 'KeyR' && !e.repeat) onKey('restart');
    if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) onKey('confirm');
    if (KEYS[e.code] && isRiding()) {
      if (!e.repeat) held[KEYS[e.code]] = true;
      e.preventDefault(); // Space must not click a button mid-run
    }
  });
  addEventListener('keyup', (e) => { if (KEYS[e.code]) held[KEYS[e.code]] = false; });
  addEventListener('blur', () => { clear(); onKey('blur'); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) onKey('blur'); });

  const capture = () => { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* looking still works, only within the window */ } };
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && isRiding()) { freed = performance.now(); onKey('blur'); } });
  addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') onLook(e.movementX, e.movementY); });
  addEventListener('pointerdown', () => { if (isRiding() && !document.pointerLockElement) capture(); });
  addEventListener('wheel', (e) => {
    if (e.target.closest?.('.scrolls')) return;
    e.preventDefault(); // also stops the swipe-back gesture
    if (!e.ctrlKey) onLook(e.deltaX * SWIPE, e.deltaY * SWIPE);
  }, { passive: false });
  const PAD = { 0: 'confirm', 3: 'restart', 9: 'pause' }, WALK = { 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };
  // An embedded game can be denied gamepad access. Keep keyboard play available.
  let canPoll = !!navigator.getGamepads;
  function disconnect() {
    activePad = null;
    buttons = [];
    stale = true;
    for (const k in pad) pad[k] = false;
    delete document.body.dataset.pad;
    if (isRiding()) onKey('blur');
  }
  addEventListener('gamepaddisconnected', (e) => { if (e.gamepad.index === activePad) disconnect(); });
  /** Read a gamepad, if there is one. Triggers push and brake, left stick steers, right stick looks, A jumps. */
  function poll(dt) {
    if (!canPoll) return;
    let pads;
    try { pads = navigator.getGamepads(); } catch {
      canPoll = false;
      if (activePad !== null) disconnect();
      return;
    }
    const g = activePad === null ? pads?.find((p) => p?.connected && p.mapping === 'standard') : pads?.[activePad];
    if (!g?.connected) {
      if (activePad !== null) disconnect();
      return;
    }
    if (activePad === null) {
      activePad = g.index;
      document.body.dataset.pad = '';
    }
    const on = (i) => g.buttons[i]?.pressed || g.buttons[i]?.value > 0.35, x = g.axes[0] ?? 0;
    if (!on(0)) stale = false;
    Object.assign(pad, { push: on(7), brake: on(6), ollie: on(0) && !stale, left: x < -0.35 || on(14), right: x > 0.35 || on(15) });
    const bend = (v) => (Math.abs(v) < 0.15 ? 0 : v * Math.abs(v)), lx = bend(g.axes[2] ?? 0), ly = bend(g.axes[3] ?? 0);
    if (lx || ly) onLook(lx * 1100 * dt, ly * 800 * dt);
    g.buttons.forEach((b, i) => {
      if (!b.pressed || buttons[i]) return;
      const riding = isRiding();
      if (PAD[i]) onKey(PAD[i]);
      if (!riding && i === 0) document.activeElement?.click?.();
      if (!riding && i === 1) onKey('pause');
      if (!riding && WALK[i]) dispatchEvent(new KeyboardEvent('keydown', { code: WALK[i] }));
    });
    buttons = g.buttons.map((b) => b.pressed);
  }
  const rumble = (strong, ms) => { if (activePad !== null) navigator.getGamepads()[activePad]?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, strong * 0.6) })?.catch?.(() => {}); };
  /** Keyboard and gamepad together. */
  const read = () => { const all = {}; for (const k in held) all[k] = held[k] || pad[k]; return all; };
  return { held, read, poll, rumble, clear, capture, release: () => document.exitPointerLock?.() };
}
