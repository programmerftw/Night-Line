import * as THREE from 'three';

/** Seeded random, so the city is the same every run. */
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable fractal value noise, 0..1. */
function noise(size, cells, octaves, seed) {
  const out = new Float32Array(size * size), rand = rng(seed);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++, cells *= 2, amp *= 0.5) {
    const g = Float32Array.from({ length: cells * cells }, rand);
    const ease = (f) => f * f * (3 - 2 * f);
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells, y0 = Math.floor(gy), fy = ease(gy - y0), y1 = (y0 + 1) % cells;
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells, x0 = Math.floor(gx), fx = ease(gx - x0), x1 = (x0 + 1) % cells;
        const a = g[y0 * cells + x0], b = g[y0 * cells + x1], c = g[y1 * cells + x0], d = g[y1 * cells + x1];
        out[y * size + x] += amp * (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy);
      }
    }
    total += amp;
  }
  return out.map((v) => v / total);
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function texture(c, srgb) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Fill a texture pixel by pixel; fn(i, x, y) returns [r, g, b] in 0..255. */
function paint(size, srgb, fn, overlay) {
  const [c, g] = canvas(size), img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const p = fn(i, i % size, Math.floor(i / size));
    img.data.set([p[0], p[1], p[2], 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  overlay?.(g, size);
  return texture(c, srgb);
}
const step = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const SCANS = ['asphalt', 'concrete', 'brick', 'iron', 'shutter', 'tile', 'plaster', 'plate'];
/** Halve a texture until it fits, for machines short on video memory. */
export function shrink(t, most, sharp) {
  t.anisotropy = sharp;
  const w = t.image?.width;
  if (!w || w <= most) return;
  const [c, g] = canvas(most, Math.round((t.image.height * most) / w));
  g.imageSmoothingQuality = 'high'; g.drawImage(t.image, 0, 0, c.width, c.height);
  t.image.close?.(); t.image = c; t.needsUpdate = true;
}

/** Photo-scanned materials: { name: { map, normalMap, roughnessMap } }. */
export async function loadScans() {
  const loader = new THREE.TextureLoader();
  const one = async (name, kind, srgb) => {
    const t = await loader.loadAsync(`${import.meta.env.BASE_URL}scans/${name}_${kind}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return Object.fromEntries(await Promise.all(SCANS.map(async (name) => {
    const [map, normalMap, roughnessMap] = await Promise.all([one(name, 'diff', true), one(name, 'nor'), one(name, 'rough')]);
    return [name, { map, normalMap, roughnessMap }];
  })));
}

/** Wet street from the asphalt scan: lane paint, puddles and neon smeared along both edges. x runs across the road. */
export function asphalt(scan, light) {
  const S = light ? 1024 : 2048, E = S / 2048, N = 512, REPEAT = 3, big = noise(N, 4, 5, 1), puddle = big.map((v) => step(0.5, 0.6, v));
  const at = (x, y) => { // smooth lookup into the small puddle map
    const u = (x * N) / S, v = (y * N) / S, a = u | 0, b = v | 0, f = u - a, g = v - b, i = (p, q) => puddle[(q % N) * N + (p % N)];
    return (i(a, b) * (1 - f) + i(a + 1, b) * f) * (1 - g) + (i(a, b + 1) * (1 - f) + i(a + 1, b + 1) * f) * g;
  };
  const tiled = (image) => {
    const [c, g] = canvas(S), k = S / REPEAT;
    for (let y = 0; y < REPEAT; y++) for (let x = 0; x < REPEAT; x++) g.drawImage(image, x * k, y * k, k + 1, k + 1);
    return [c, g];
  };
  const edit = ([c, g], srgb, fn) => {
    const img = g.getImageData(0, 0, S, S), d = img.data;
    for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i += 4) fn(d, i, at(x, y));
    g.putImageData(img, 0, 0);
    return texture(c, srgb);
  };
  const paintLines = tiled(scan.map.image), g = paintLines[1];
  g.scale(E, E); // the marks below are placed on a 2048 grid
  const r = rng(61), mark = (ink, draw) => { g.fillStyle = g.strokeStyle = ink; draw(); };
  // Years of repairs: darker patches with sealed edges
  for (let i = 0; i < 3; i++) { const x = 200 + r() * 1300, y = r() * 1700, w = 180 + r() * 420, h = 120 + r() * 300; mark(`rgba(12,13,18,${0.12 + r() * 0.16})`, () => g.fillRect(x, y, w, h)); g.lineWidth = 9; mark('rgba(6,6,9,.38)', () => g.strokeRect(x, y, w, h)); }
  g.globalCompositeOperation = 'overlay'; g.fill2048tyle = 'rgba(255,255,255,.62)';
  for (let i = 0; i < 2; i++) { g.fillRect(2048 * 0.055, 0, 26, 2048); g.fillRect(2048 * 0.945 - 26, 0, 26, 2048); g.fillRect(2048 / 2 - 13, 0, 26, 2048 * 0.4); }
  const map = edit(paintLines, true, (d, i, p) => { const k = 0.6 * (1 - p * 0.45); d[i] *= k * 0.96; d[i + 1] *= k * 0.98; d[i + 2] *= k * 1.05; });
  const normalMap = edit(tiled(scan.normalMap.image), false, (d, i, p) => { const k = 1 - p * 0.94; d[i] = 128 + (d[i] - 128) * k; d[i + 1] = 128 + (d[i + 1] - 128) * k; d[i + 2] = 255 - (255 - d[i + 2]) * k; });
  const roughnessMap = edit(tiled(scan.roughnessMap.image), false, (d, i, p) => { d[i + 1] = (0.42 + (d[i + 1] / 255) * 0.3) * 255 * (1 - p) + 38 * p; });
  const emissiveMap = paint(N, true, (i, x) => {
    const u = x / N, wet = 0.25 + puddle[i] * 0.75, l = Math.exp(-u * 9) * wet, r = Math.exp(-(1 - u) * 7) * wet;
    return [150 * l + 40 * r, 60 * l + 70 * r, 90 * l + 80 * r]; // faint spill from the wall line and the kerb lights
  });
  return { map, roughnessMap, normalMap, emissiveMap };
}

export const INKS = ['#ff3cac', '#3cf0ff', '#ffb14a', '#8a5cff', '#ff4d5e', '#4dffb8'];
const FONT = '"Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "Avenir Next", Arial, sans-serif';
/** Neon lettering: wide coloured halo, bright tube, white-hot core. */
function tube(g, color, draw) {
  g.lineJoin = 'round'; g.shadowColor = color;
  for (const [blur, width, ink] of [[46, 13, color], [18, 9, color], [4, 3, '#fff']]) { g.shadowBlur = blur; g.lineWidth = width; g.strokeStyle = ink; draw(); }
  g.shadowBlur = 0;
}
// Invented shop names; the Japanese words are plain nouns (noodles, bar, moonlight, night, arcade...).
const TALL = ['ラーメン', '月光', '電脳街', 'NOVA', '酒場', 'ホテル', 'KIRO', '夜市', '遊技場', 'VOLT', '寿司', 'OKTA'];
const WIDE = ['ラーメン 24H', 'MOONLIGHT', 'ELECTRIC TOWN', 'NOVA BAR', '酒場 SAKABA', 'HOTEL HALO', 'KIRO COLA', 'NIGHT MARKET', 'ARCADE 遊', 'VOLT PARTS', 'SUSHI KAI', 'OKTA CLINIC'];
export const SIGNS = TALL.length;
export function tallSigns() {
  const W = 256, H = 1024, [c, g] = canvas(W * SIGNS, H);
  TALL.forEach((word, i) => {
    const x = i * W, ink = INKS[i % 6], other = INKS[(i + 1) % 6], letters = [...word], step0 = 840 / letters.length, size = Math.min(170, step0 * 0.92);
    g.fillStyle = '#0a0714'; g.fillRect(x, 0, W, H);
    g.save(); g.beginPath(); g.rect(x, 0, W, H); g.clip();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${size}px ${FONT}`;
    tube(g, other, () => { g.beginPath(); g.roundRect(x + 22, 22, W - 44, H - 44, 26); g.stroke(); });
    tube(g, ink, () => letters.forEach((l, k) => g.strokeText(l, x + W / 2, 92 + step0 * (k + 0.5))));
    g.restore();
  });
  return texture(c, true);
}
export function wideSigns() {
  const W = 1024, H = 128, [c, g] = canvas(W, H * SIGNS);
  WIDE.forEach((word, i) => {
    const y = c.height - (i + 1) * H, ink = INKS[(i + 2) % 6];
    g.save(); g.beginPath(); g.rect(0, y, W, H); g.clip();
    g.fillStyle = i % 3 ? '#0c0818' : ink; g.fillRect(0, y, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 76px ${FONT}`;
    if (i % 3) tube(g, ink, () => g.strokeText(word, W / 2, y + H / 2 + 4, W - 60)); else { g.fillStyle = '#0a0714'; g.fillText(word, W / 2, y + H / 2 + 4, W - 60); }
    g.restore();
  });
  return texture(c, true);
}
/** Cast-iron manhole cover, round in a square with the corners cut away. */
export function manhole() {
  const [c, g] = canvas(256), dot = (r, ink) => { g.fillStyle = ink; g.beginPath(); g.arc(128, 128, r, 0, 7); g.fill(); };
  dot(127, '#101116'); dot(114, '#4b4d57'); dot(104, '#2b2c33'); g.strokeStyle = '#565863'; g.lineWidth = 7;
  for (let k = -90; k <= 90; k += 18) { const e = Math.sqrt(98 * 98 - k * k); g.beginPath(); g.moveTo(128 - e, 128 + k); g.lineTo(128 + e, 128 + k); g.moveTo(128 + k, 128 - e); g.lineTo(128 + k, 128 + e); g.stroke(); }
  dot(26, '#4b4d57'); g.fillStyle = '#15161b'; g.font = '800 26px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.fillText('NL', 128, 137);
  return texture(c, true);
}
/** Two lit vending machine fronts side by side. */
export function vending() {
  const [c, g] = canvas(512, 512), r = rng(77);
  for (let m = 0; m < 2; m++) {
    const x = m * 256;
    g.fillStyle = m ? '#1d6fd1' : '#d8324a'; g.fillRect(x, 0, 256, 512); g.fillStyle = '#e9fbff'; g.fillRect(x + 16, 50, 224, 300);
    for (let row = 0; row < 4; row++) for (let i = 0; i < 7; i++) {
      const X = x + 25 + i * 30, Y = 60 + row * 73;
      g.fillStyle = INKS[Math.floor(r() * 6)]; g.beginPath(); g.roundRect(X, Y + 10, 21, 46, 6); g.fill(); g.fillRect(X + 6, Y, 9, 12);
      g.fillStyle = 'rgba(255,255,255,.6)'; g.fillRect(X + 3, Y + 24, 15, 10); g.fillStyle = '#223'; g.fillRect(X, Y + 59, 21, 5);
    }
    g.fillStyle = '#0b1020'; g.fillRect(x + 40, 400, 176, 62); g.fillStyle = '#9ff'; g.fillRect(x + 190, 366, 34, 14);
    g.fillStyle = '#fff'; g.font = `900 30px ${FONT}`; g.textAlign = 'center'; g.fillText(m ? 'KIRO COLA' : 'NOVA TEA', x + 128, 38);
  }
  return texture(c, true);
}
const SIGN = '800 %px "Barlow Condensed", "Arial Narrow", sans-serif';
/** The game's name as standing letters: opaque where a letter is. gap: width of the space between the words, in cap heights. */
export function titleLetters(gap) {
  const H = 512, cap = 460, size = cap / 0.7, probe = canvas(8)[1];
  probe.font = SIGN.replace('%', size); probe.letterSpacing = '6px';
  const a = probe.measureText('NIGHT').width, b = probe.measureText('LINE').width, W = Math.ceil(a + b + gap * cap + 40), [c, g] = canvas(W, H);
  g.font = SIGN.replace('%', size); g.letterSpacing = '6px'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
  const write = (dx, dy, how = 'fillText') => { g[how]('NIGHT', 20 + dx, H - 26 + dy); g[how]('LINE', 20 + a + gap * cap + dx, H - 26 + dy); };
  write(0, 0);
  // Lit acrylic: tubes glow through the middle, the edges fall off into the metal rim
  g.globalCompositeOperation = 'source-atop';
  const lit = g.createLinearGradient(0, 40, 0, H); lit.addColorStop(0, '#fffaf0'); lit.addColorStop(0.5, '#fff1d8'); lit.addColorStop(1, '#ffdcae');
  g.fillStyle = lit; g.fillRect(0, 0, W, H);
  for (const [w, ink, blur] of [[46, 'rgba(214,138,62,.32)', 18], [20, 'rgba(150,84,34,.5)', 9], [7, '#241d1c', 0]]) { g.lineWidth = w; g.strokeStyle = ink; g.filter = blur ? `blur(${blur}px)` : 'none'; g.lineJoin = 'round'; write(0, 0, 'strokeText'); }
  g.filter = 'none';
  const t = texture(c, true); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return { map: t, ratio: W / cap, pad: H / cap };
}
/** Bright where an amber lamp of the destination board is lit; the shader turns it into dots. */
export function destination(text) {
  const [c, g] = canvas(1024, 32);
  g.font = '600 25px "Barlow Condensed", "Arial Narrow", sans-serif'; g.letterSpacing = '3px'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff'; g.fillText(text, 6, 25);
  const t = texture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
}
export const ADS = 8;
/** Eight abstract adverts for made-up brands, 4 x 2 in one atlas. */
export function adverts() {
  const W = 512, H = 360, [c, g] = canvas(W * 4, H * 2);
  const brands = [['KIRO COLA', 'taste the current'], ['NEURA', 'think louder'], ['月光', 'MOONLIGHT HOTEL'], ['ORBIT AIR', 'leave tonight'], ['VOLT', 'boards and parts'], ['HALO', 'skin like light'], ['OKTA', 'eight arms, one mind'], ['夜市', 'open until sunrise']];
  brands.forEach(([name, line], i) => {
    const x = (i % 4) * W, y = Math.floor(i / 4) * H, a = INKS[i % 6], b = INKS[(i + 3) % 6], r = rng(500 + i);
    g.save(); g.beginPath(); g.rect(x, y, W, H); g.clip(); g.translate(x, y);
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, a); bg.addColorStop(0.55, '#170a33'); bg.addColorStop(1, b);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    if (i % 4 === 0) for (let k = 9; k > 0; k--) { g.fillStyle = k % 2 ? a : '#12082a'; g.beginPath(); g.arc(W * 0.74, H * 0.42, k * 17, 0, 7); g.fill(); }
    if (i % 4 === 1) for (let k = 0; k < 26; k++) { g.strokeStyle = k % 3 ? b : '#fff'; g.lineWidth = 3; g.beginPath(); for (let u = 0; u <= W; u += 16) g.lineTo(u, H * 0.4 + Math.sin(u / 60 + k * 0.22) * (12 + k * 5)); g.stroke(); }
    if (i % 4 === 2) { g.fillStyle = '#fff6d8'; g.beginPath(); g.arc(W * 0.72, H * 0.4, 96, 0, 7); g.fill(); g.fillStyle = '#170a33'; g.beginPath(); g.arc(W * 0.8, H * 0.35, 84, 0, 7); g.fill(); }
    if (i % 4 === 3) for (let k = 0; k < 40; k++) { g.fillStyle = [a, b, '#fff'][k % 3]; const s = 14 + r() * 60; g.globalAlpha = 0.75; g.fillRect(W * 0.45 + r() * W * 0.5, r() * H * 0.7, s, s * 0.35); }
    g.globalAlpha = 1; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 18; g.textBaseline = 'alphabetic';
    g.font = `italic 900 82px ${FONT}`; g.fillText(name, 26, H - 84, W - 52); g.font = `700 30px ${FONT}`; g.fillText(line, 30, H - 38, W - 60);
    g.restore();
  });
  return texture(c, true);
}

/** 8 x 8 windows per tile. Returns a facade map and a matching light map. */
export function facade(style) {
  const S = 512, C = S / 8, rand = rng(40 + style);
  const [a, g] = canvas(S), [b, e] = canvas(S);
  g.fillStyle = ['#2a2c3d', '#1d2436', '#30283c'][style]; g.fillRect(0, 0, S, S);
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
  const box = [[14, 14, 36, 38], [3, 16, 58, 30], [20, 4, 24, 56]][style];
  const palette = [['#ffc27a', '#ffae5c', '#ffe0ad', '#9fd8ff'], ['#bfe6ff', '#8fd0ff', '#ffe2b0', '#3cf0ff'], ['#ffb870', '#ff7ac0', '#c9a0ff', '#ffd9a0']][style];
  for (let y = 0; y < 8; y++) {
    g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, y * C, S, 3);
    const rowLit = rand() < 0.3;
    for (let x = 0; x < 8; x++) {
      const [px, py, w, h] = box, X = x * C + px, Y = y * C + py;
      g.fillStyle = '#05070d'; g.fillRect(X - 3, Y - 3, w + 6, h + 6);
      g.fillStyle = '#10192a'; g.fillRect(X, Y, w, h);
      g.fillStyle = 'rgba(150,170,220,.25)'; g.fillRect(X - 4, Y + h + 3, w + 8, 3);
      if (!(rand() < (style === 1 && rowLit ? 0.85 : 0.3))) continue;
      e.globalAlpha = 0.35 + rand() * 0.65;
      const grad = e.createLinearGradient(0, Y, 0, Y + h);
      grad.addColorStop(0, palette[Math.floor(rand() * 4)]); grad.addColorStop(1, '#5a2f1c');
      e.fillStyle = grad; e.fillRect(X, Y, w, h);
      e.globalAlpha = 1; e.fillStyle = 'rgba(0,0,0,.6)';
      if (rand() < 0.5) e.fillRect(X, Y, w, h * rand() * 0.6);          // blind
      if (rand() < 0.3) e.fillRect(X + w * rand() * 0.6, Y + h * 0.45, 8, h * 0.55); // someone home
      e.fillRect(X + w / 2 - 1, Y, 2, h);
    }
  }
  return { map: texture(a, true), emissiveMap: texture(b, true) };
}

export function signTexture(word, color) {
  const [c, g] = canvas(1024, 384);
  g.fillStyle = '#07060f'; g.fillRect(0, 0, 1024, 384);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.font = `italic 900 ${word.length > 5 ? 200 : 260}px "Avenir Next", "Helvetica Neue", Arial, sans-serif`;
  const draw = (blur, width, style) => {
    g.shadowColor = color; g.shadowBlur = blur; g.lineWidth = width; g.strokeStyle = style;
    g.strokeText(word, 512, 200, 900);
    g.beginPath(); g.roundRect(34, 34, 956, 316, 44); g.stroke();
  };
  draw(70, 14, color); draw(30, 12, color); draw(8, 4, '#ffffff');
  const t = texture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
