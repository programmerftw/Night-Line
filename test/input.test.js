import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';

test('losing a gamepad clears its steering and triggers and pauses only once', (t) => {
  const listeners = {}, events = [], dataset = {};
  const pad = {
    index: 0, connected: true, mapping: 'standard', axes: [-1, 0, 0, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 7 })),
  };
  let pads = [pad];
  const mocks = {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    document: { body: { dataset }, addEventListener() {} },
    navigator: { getGamepads: () => pads },
  };
  for (const [name, value] of Object.entries(mocks)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
  }
  const input = createInput({}, (event) => events.push(event), () => true, () => {});
  input.poll(1 / 60);
  assert.ok(input.read().left && input.read().push);
  pads = [null];
  input.poll(1 / 60);
  listeners.gamepaddisconnected({ gamepad: pad });
  assert.deepEqual(events, ['blur']);
  assert.ok(!input.read().left && !input.read().push && !('pad' in dataset));

  pads = [pad];
  input.poll(1 / 60);
  listeners.gamepaddisconnected({ gamepad: pad });
  assert.ok(!input.read().push && !input.read().left);
  assert.deepEqual(events, ['blur', 'blur']);
});
