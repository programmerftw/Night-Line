
/** Everything is synthesised. start() must run from a click, because browsers block autoplay. */
export function createAudio(settings) {
  let ctx, master, music, muffle, tracks, noise, wheel, wind, rail;
  const loop = (type, freq, q) => {
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = noise; src.loop = true;
    filter.type = type; filter.frequency.value = freq; filter.Q.value = q; gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master); src.start();
    return { src, filter, gain };
  };
  const hit = (freq, len, vol, type = 'lowpass', q = 0.8) => {
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), t = ctx.currentTime;
    src.buffer = noise; filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    gain.gain.setValueAtTime(vol, t); gain.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(filter).connect(gain).connect(master); src.start(t, Math.random()); src.stop(t + len);
  };
  const tone = (from, to, len, vol, delay = 0, type = 'sine') => {
    const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + delay;
    osc.type = type; osc.frequency.setValueAtTime(from, t); osc.frequency.exponentialRampToValueAtTime(to, t + len);
    gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(vol, t + 0.008); gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(gain).connect(master); osc.start(t); osc.stop(t + len);
  };
  const sounds = {
    push: () => hit(520, 0.16, 0.22, 'bandpass'),
    ollie: () => { hit(1900, 0.07, 0.6, 'bandpass'); tone(210, 90, 0.09, 0.4); },
    land: (v) => { const k = Math.min(1, 0.35 + v / 12); hit(900, 0.13, 0.7 * k); tone(120, 48, 0.16, 0.7 * k); },
    grind: () => { hit(3200, 0.16, 0.5, 'bandpass', 3); tone(840, 620, 0.22, 0.12, 0, 'triangle'); },
    wall: () => { hit(700, 0.12, 0.5); },
    crash: () => { hit(1200, 0.4, 0.9); tone(150, 36, 0.4, 0.9); hit(2600, 0.12, 0.4, 'bandpass'); },
    trick: () => { hit(2400, 0.05, 0.35, 'bandpass', 2); hit(1100, 0.2, 0.16, 'bandpass', 0.6); },
    grab: () => hit(500, 0.08, 0.3),
    combo: () => { tone(880, 880, 0.12, 0.1, 0.05, 'triangle'); tone(1320, 1320, 0.2, 0.1, 0.12, 'triangle'); },
    checkpoint: () => tone(660, 660, 0.16, 0.13, 0, 'triangle'),
    finish: () => { tone(523, 523, 0.3, 0.35, 0, 'triangle'); tone(784, 784, 0.8, 0.35, 0.18, 'triangle'); },
  };
  const track = (file) => {
    const el = new Audio(`${import.meta.env.BASE_URL}music/${file}`), gain = ctx.createGain();
    el.loop = true; el.preload = 'auto'; gain.gain.value = 0;
    ctx.createMediaElementSource(el).connect(gain).connect(muffle);
    return { el, gain };
  };
  return {
    /** Must first run from a click or key, because browsers block sound before one. */
    start() {
      if (ctx) return ctx.state === 'suspended' && ctx.resume();
      ctx = new AudioContext();
      master = ctx.createGain(); master.gain.value = settings.volume; master.connect(ctx.destination);
      music = ctx.createGain(); music.gain.value = settings.music; music.connect(ctx.destination);
      muffle = ctx.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 18000; muffle.connect(music);
      tracks = { menu: track('menu.m4a'), ride: track('ride.mp3') };
      noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      wheel = loop('bandpass', 300, 0.7); wind = loop('lowpass', 400, 0.3); rail = loop('bandpass', 2700, 5);
      const rain = loop('highpass', 2600, 0.4); rain.gain.gain.value = 0.022;
    },
    volume() { if (ctx) { master.gain.setTargetAtTime(settings.volume, ctx.currentTime, 0.03); music.gain.setTargetAtTime(settings.music, ctx.currentTime, 0.03); } },
    /** Cross-fade to 'menu' or 'ride'. again: from its first beat. */
    play(name, again) {
      if (!ctx) return;
      for (const [key, { el, gain }] of Object.entries(tracks)) {
        const on = key === name;
        gain.gain.setTargetAtTime(on ? (key === 'ride' ? 0.55 : 0.5) : 0, ctx.currentTime, on ? 0.12 : 0.45);
        if (on) { if (again) el.currentTime = 0; el.play().catch(() => {}); } else setTimeout(() => { if (gain.gain.value < 0.02) el.pause(); }, 2500);
      }
    },
    mute(on) { if (ctx) master.gain.setTargetAtTime(on ? 0 : settings.volume, ctx.currentTime, 0.03);
      // Paused: the music carries on as if from the next room
      muffle?.frequency.setTargetAtTime(on ? 420 : 18000, ctx?.currentTime ?? 0, 0.12); },
    hit(type, v) { if (ctx) sounds[type]?.(v); },
    update(r, rolling) {
      if (!ctx) return;
      const t = ctx.currentTime, k = Math.min(1, r.speed / 14), ground = rolling && !r.air && !r.grind;
      wheel.gain.gain.setTargetAtTime(ground ? k * 0.34 : 0, t, 0.025);
      wheel.filter.frequency.setTargetAtTime(180 + k * 620, t, 0.05);
      wheel.src.playbackRate.setTargetAtTime(0.6 + k * 0.7, t, 0.05);
      wind.gain.gain.setTargetAtTime(rolling ? k * k * 0.2 : 0, t, 0.15);
      wind.filter.frequency.setTargetAtTime(250 + k * 700, t, 0.15);
      rail.gain.gain.setTargetAtTime(rolling && (r.grind || r.sliding) ? (r.grind ? 0.45 : 0.3) : 0, t, 0.02);
      rail.filter.frequency.setTargetAtTime(r.sliding ? 900 + r.speed * 40 : 2700, t, 0.03);
    },
  };
}
