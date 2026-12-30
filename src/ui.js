import { FINISH_S, checkpoints } from './route.js';
import { CHARGE_MAX } from './skate.js';
import { ACHIEVEMENTS, evaluateRun } from './results.js';

const $ = (id) => document.getElementById(id);
const BEST = 'nightline.best', SPLITS = 'nightline.splits', SETTINGS = 'nightline.settings';
const HIGH = 'nightline.trickBest', BADGES = 'nightline.achievements';
const CRASHES = {
  wall: ['Wall hit', 'Ease out of the turn before the wall.'],
  gap: ['Missed the gap', 'Build speed, charge your ollie and release at the lip.'],
  fall: ['Off the edge', 'Keep left of the open curb.'],
  landing: ['Rough landing', 'Line up with the road and soften the drop.'],
  sideways: ['Landed sideways', 'Release the spin earlier to straighten out.'],
  bail: ['Unfinished flip', 'Start the flip sooner so you can catch the board.'],
};
const points = new Intl.NumberFormat('en').format;
const RANKS = [[74, 'Gold run'], [80, 'Silver run'], [90, 'Bronze run'], [Infinity, 'Harbor reached']]; // seconds
const STOPS = [...checkpoints, { name: 'Harbor', s: FINISH_S }], place = (s) => `${Math.min(100, (s / FINISH_S) * 100)}%`;
// Private windows can refuse storage; the game still works, it just forgets.
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const parse = (text) => { try { return JSON.parse(text) ?? {}; } catch { return {}; } };

export function formatTime(t) {
  const d = Math.floor(t * 10 + 1e-6);
  return `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, '0')}.${d % 10}`;
}

/** Player settings, kept between visits. */
export const settings = { graphics: 'auto', look: 1, volume: 0.7, music: 0.6, invert: false, shake: true, ghost: true };
for (const [k, v] of Object.entries(parse(load(SETTINGS)))) if (typeof v === typeof settings[k]) settings[k] = v;

const canShare = 'share' in navigator && /android|iphone|ipad|mac os/i.test(navigator.userAgent);

export function createUI(actions) {
  const body = document.body, set = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  const best = (key) => {
    const v = parseFloat(load(key));
    return Number.isFinite(v) && (v > 0 || (key === HIGH && v === 0)) ? v : null;
  };
  const saved = parse(load(BADGES));
  const unlocked = ACHIEVEMENTS.filter((a) => Array.isArray(saved) && saved.includes(a.id)).map((a) => a.id);
  const charge = $('charge'), fill = charge.querySelector('i');
  function showBadges() {
    set($('earned-count'), `${unlocked.length} of ${ACHIEVEMENTS.length} unlocked · Finish a run to earn achievements.`);
    $('badges').replaceChildren(...ACHIEVEMENTS.map(({ id, name, goal }) => {
      const row = document.createElement('li'), title = document.createElement('h3');
      const done = unlocked.includes(id);
      row.classList.toggle('earned', done);
      title.textContent = `${name} · ${done ? 'Unlocked' : 'Locked'}`;
      row.append(title, goal);
      return row;
    }));
  }
  const focus = (id) => $(id)?.querySelector('button')?.focus({ preventScroll: true });
  let opener = null, wake = 0, asleep = false, spaceDown = false;
  addEventListener('keydown', (e) => { if (e.code === 'Space') spaceDown = true; });
  addEventListener('keyup', (e) => { if (e.code === 'Space') spaceDown = false; });
  addEventListener('blur', () => { spaceDown = false; });
  let settingsFrom = null;
  const open = (page, from) => {
    opener = from;
    if (page === 'settings') settingsFrom = from;
    if (page === 'achievements') showBadges();
    body.dataset.page = page;
    if (page === 'settings') $('graphics').focus({ preventScroll: true }); else focus(page);
  };
  const back = () => {
    if (body.dataset.page === 'credits') { const from = opener; open('settings', settingsFrom); from?.focus({ preventScroll: true }); return; }
    delete body.dataset.page; opener?.focus({ preventScroll: true }); };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    if (b.dataset.do === 'open') open(b.dataset.page, b); else if (b.dataset.do === 'back') back(); else if (b.dataset.do === 'share') share(b); else actions[b.dataset.do]();
  });
  // Arrow keys (and W, S, A, D) walk along the stops of the open menu
  addEventListener('keydown', (e) => {
    const move = { ArrowUp: -1, KeyW: -1, ArrowLeft: -1, KeyA: -1, ArrowDown: 1, KeyS: 1, ArrowRight: 1, KeyD: 1 }[e.code];
    if (!move || e.repeat || asleep || e.target.matches?.('input, select')) return;
    const list = [...document.querySelectorAll('nav.line button')].filter((b) => b.offsetParent || b.getClientRects().length);
    if (!list.length) return;
    e.preventDefault();
    const at = list.indexOf(document.activeElement);
    list[at < 0 ? 0 : (at + move + list.length) % list.length].focus();
  });

  let result = '';
  async function share(button) {
    const url = location.protocol === 'https:' ? location.href.split(/[?#]/)[0] : '', text = `${result} ${url}`.trim();
    try { if (canShare && url) await navigator.share({ title: 'Night Line', text: result, url }); else { await navigator.clipboard.writeText(text); set(button, 'Copied'); setTimeout(() => set(button, 'Share'), 1600); } } catch { /* closed the sheet, or no clipboard */ }
  }

  for (const input of document.querySelectorAll('.options [name]')) {
    const { name } = input, box = input.type === 'checkbox';
    if (box) input.checked = settings[name]; else input.value = settings[name];
    input.addEventListener('input', () => {
      settings[name] = box ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
      const persisted = save(SETTINGS, JSON.stringify(settings));
      actions.setting(name, persisted);
    });
  }

  /** Draw the course as a line with its stops. label(stop, index) returns extra HTML-free text parts or null. */
  function route(el, s, label) {
    const run = document.createElement('i'), dots = STOPS.map((stop, i) => {
      const dot = document.createElement('span'), text = label?.(stop, i);
      dot.style.left = place(stop.s - checkpoints[0].s); dot.classList.toggle('done', stop.s <= s + 0.5);
      if (text) { const b = document.createElement('b'); b.append(stop.name); if (text.value) { const v = document.createElement('small'); v.textContent = text.value; if (text.tone) v.className = text.tone; b.append(v); } dot.append(b); }
      return dot;
    });
    run.style.transform = `scaleX(${Math.min(1, s / FINISH_S)})`;
    el.replaceChildren(run, ...dots);
  }
  route($('progress'), 0);
  const marker = document.createElement('em'); $('progress').append(marker);
  let passed = -1;

  return {
    get pageOpen() { return 'page' in body.dataset; },
    back,
    progress: (part) => $('loading').style.setProperty('--done', part),
    note(text, reload, persisted) {
      const button = document.querySelector('[data-do="reload"]');
      button.hidden = !reload || !persisted;
      const hint = !reload ? '' : persisted
        ? 'Reload to apply texture detail. This ends any active run.'
        : 'Texture detail cannot be saved because browser storage is unavailable.';
      set($('graphics-note'), [text, hint].filter(Boolean).join(' '));
    },
    state(name, s = 0) {
      body.dataset.state = name; delete body.dataset.page; opener = null;
      if (name === 'finish') $('finish').scrollTop = 0;
      document.activeElement?.blur(); clearTimeout(wake); asleep = false;
      if (name === 'menu') {
        const time = best(BEST), score = best(HIGH);
        set($('menu-best'), [time && `Best time ${formatTime(time)}`, score != null && `Top score ${points(score)}`].filter(Boolean).join(' · '));
      }
      if (name === 'play' || name === 'crash') {
        $('flash').classList.remove('on');
        $('combo').classList.remove('on');
        charge.hidden = true;
      }
      if (name === 'pause') route($('here'), s, () => ({}));
      // A jump key still held at the line must not press "Ride again"
      const rouse = () => { if (spaceDown) wake = setTimeout(rouse, 80); else { asleep = false; focus('finish'); } };
      if (name === 'finish') { asleep = true; wake = setTimeout(rouse, 900); } else focus(name);
    },
    hud(r) {
      const attack = r.mode === 'attack';
      set($('time'), attack ? `${points(r.score)} pts` : formatTime(r.time));
      set($('speed'), String(Math.round(r.speed * 3.6)));
      const chain = r.combo.length > 1 && !r.crashed ? `×${r.combo.length} combo` : '';
      set($('score'), chain || (attack ? `Trick Attack · ${formatTime(r.time)}` : r.score ? points(r.score) : ''));
      charge.hidden = !r.charge || !!r.crashed;
      if (!charge.hidden) {
        fill.style.transform = `scaleX(${r.charge / CHARGE_MAX})`;
        charge.classList.toggle('full', r.charge >= CHARGE_MAX);
      }
      marker.style.left = place(r.s); $('progress').firstChild.style.transform = `scaleX(${Math.min(1, r.s / FINISH_S)})`;
      if (passed !== r.checkpoint) { passed = r.checkpoint; [...$('progress').querySelectorAll('span')].forEach((d, i) => d.classList.toggle('done', i <= passed)); }
    },
    prompt(text) { set($('prompt'), text); },
    crash(reason) {
      const [title, tip] = CRASHES[reason];
      set($('crash-note').firstElementChild, title);
      set($('crash-note').lastElementChild, tip);
    },
    flash(text) { const f = $('flash'); f.textContent = text; f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); },
    /** Time at a stop, compared with the best run. */
    split(i, ride) {
      if (ride.mode === 'attack') return this.flash(`${checkpoints[i].name} · ${points(ride.score)} banked`);
      const time = ride.time;
      const old = parse(load(SPLITS))[i];
      this.flash(old ? `${checkpoints[i].name}  ${time <= old ? '-' : '+'}${Math.abs(time - old).toFixed(1)}` : checkpoints[i].name);
    },
    /** Name the landed tricks for a moment. */
    combo({ names, points: total, jump, multiplier, perfect }) {
      const el = $('combo');
      $('combo-names').textContent = names.join(' + ');
      $('combo-points').textContent = [multiplier > 1 && `×${multiplier}`, `+${points(total)}`, perfect && 'Perfect landing', jump > 3 && `${Math.round(jump)} m`].filter(Boolean).join(' · ');
      el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    },
    finish(ride) {
      const { time, score, bestJump, splits, perfects } = ride;
      const attack = ride.mode === 'attack', key = attack ? HIGH : BEST, old = best(key);
      const { record, best: pb, earned } = evaluateRun(ride, old, unlocked);
      const title = attack ? 'Trick Attack' : RANKS.find(([t]) => time < t)[1];
      set($('finish-title'), record && old != null ? `${title}, new best` : title);
      set($('finish-time'), attack ? points(score) : formatTime(time));
      $('splits').hidden = attack;
      const all = [...splits, time];
      if (!attack) {
        const before = parse(load(SPLITS));
        route($('splits'), FINISH_S, (_, i) => (i ? { value: all[i] ? formatTime(all[i]) : '', tone: before[i] && all[i] ? (all[i] <= before[i] ? 'up' : 'down') : '' } : {}));
      }
      set($('best-label'), attack ? 'High score' : 'Best time');
      set($('finish-best'), attack ? points(pb) : formatTime(pb));
      set($('score-label'), attack ? 'Run time' : 'Trick points');
      set($('finish-score'), attack ? formatTime(time) : points(score));
      set($('finish-jump'), `${Math.round(bestJump)} m`);
      set($('finish-perfect'), String(perfects));
      set($('unlocks'), earned.length ? `Unlocked: ${earned.map((a) => a.name).join(' · ')}` : '');
      if (earned.length) {
        unlocked.push(...earned.map((a) => a.id));
        save(BADGES, JSON.stringify(unlocked));
      }
      result = `Night Line · ${title} · ${formatTime(time)} · ${points(score)} points. Beat that.`;
      if (record) {
        save(key, String(pb));
        if (!attack) save(SPLITS, JSON.stringify(all));
      }
      return record && !attack;
    },
  };
}
