// 画面の流れ（スタート → 遊ぶ → ゲームオーバー）と、操作・表示のつなぎこみ
import { CONFIG } from './config.js';
import { randomSeed } from './rng.js';
import {
  createGame, step, placeBelt, placeBuilding, removeAt, dirBetween, BUILDINGS,
} from './logic.js';
import { renderBoard, drawItem, drawBelt, drawBuilding, drawMascot } from './render.js';
import { attachBoardInput, preventBrowserGestures } from './input.js';
import { loadBoardImages, bindScreenImages } from './assets.js';
import * as audio from './audio.js';
import { loadBest, saveBest, getStorage } from './storage.js';

const $ = (id) => document.getElementById(id);
const cv = $('cv');
const ctx = cv.getContext('2d');
const stage = $('stage');
const storage = getStorage();
const ARROWS = ['↑', '→', '↓', '←'];
const sprites = {};

const S = {
  game: null,
  running: false,
  paused: false,
  tool: 'belt',
  placeDir: 1,
  anim: 0,
  floats: [],
  hubPulse: 0,
  tile: 40,
  dpr: 1,
  best: loadBest(storage, CONFIG.storageKey),
};

/* ---------- 表示サイズ ---------- */
function resize() {
  const r = stage.getBoundingClientRect();
  const { cols, rows } = CONFIG.board;
  S.tile = Math.max(8, Math.floor(Math.min((r.width - 4) / cols, (r.height - 4) / rows)));
  S.dpr = Math.min(3, window.devicePixelRatio || 1);
  cv.style.width = cols * S.tile + 'px';
  cv.style.height = rows * S.tile + 'px';
  cv.width = Math.round(cols * S.tile * S.dpr);
  cv.height = Math.round(rows * S.tile * S.dpr);
  draw();
}

function draw() {
  if (!S.game) return;
  renderBoard(ctx, S.game, sprites, { tile: S.tile, dpr: S.dpr, anim: S.anim, hubPulse: S.hubPulse, floats: S.floats });
}

/* ---------- アイコン ---------- */
function iconCtx(c) {
  const g = c.getContext('2d');
  g.setTransform(c.width, 0, 0, c.width, 0, 0);
  g.clearRect(0, 0, 1, 1);
  return g;
}
function drawToolIcons() {
  document.querySelectorAll('.tool[data-tool]').forEach((b) => {
    const c = b.querySelector('canvas');
    if (!c) return;
    const g = iconCtx(c), ty = b.dataset.tool;
    if (ty === 'belt') drawBelt(g, sprites, 0, 0, S.placeDir, 0, 0);
    else drawBuilding(g, sprites, { type: ty, x: 0, y: 0, dir: S.placeDir, working: false, p: 0, w: 0 }, 0);
  });
}
function drawOrderIcon() {
  if (!S.game) return;
  const g = iconCtx($('orderIc'));
  drawItem(g, sprites, S.game.order, 0.5, 0.5, 0.34);
  $('orderName').textContent = CONFIG.items[S.game.order].name;
}

/* ---------- お知らせ ---------- */
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), CONFIG.ui.toastMs);
}
function fail(r) {
  if (r.reason === 'money') toast('資金が足りません（あと' + r.need + '）');
  else if (r.reason === 'noDeposit') toast('採掘機は鉱床の上にだけ置けます');
  else toast('ここには置けません');
  audio.play('error');
}

/* ---------- 盤面の操作 ---------- */
let drag = null;
attachBoardInput(cv, () => CONFIG.board, {
  enabled: () => S.running && !S.paused,
  onDown(p) {
    const g = S.game;
    drag = { moved: false, rot: null, origin: null, warned: false };
    const c = g.grid[p.y][p.x];
    if (S.tool === 'del') { if (removeAt(g, p.x, p.y)) audio.play('remove'); return; }
    if (c && c.type === 'hub') return;
    // 置いてある物：離したときに回転（なぞればその向きに）
    if (c && (c.type !== 'belt' || S.tool === 'belt')) { drag.rot = c; drag.origin = c; return; }
    if (S.tool === 'belt') {
      const r = placeBelt(g, p.x, p.y, S.placeDir);
      if (r.ok) { drag.origin = r.cell; audio.play('belt'); } else { fail(r); drag.warned = true; }
    } else {
      const r = placeBuilding(g, S.tool, p.x, p.y, S.placeDir);
      if (r.ok) { drag.origin = r.cell; audio.play('place'); } else fail(r);
    }
  },
  onStep(a, b) {
    if (!drag) return;
    const g = S.game;
    drag.moved = true;
    drag.rot = null;
    const d = dirBetween(a, b);
    if (S.tool === 'del') { if (removeAt(g, b.x, b.y)) audio.play('remove'); return; }
    const ca = g.grid[a.y][a.x];
    if (ca && ca.type !== 'hub' && ((ca.type === 'belt' && S.tool === 'belt') || ca === drag.origin)) {
      if (ca.dir !== d) { ca.dir = d; if (ca.type !== 'belt') audio.play('rotate'); }
    }
    drag.origin = null;
    if (S.tool !== 'belt') return;
    const cb = g.grid[b.y][b.x];
    if (!cb) {
      const r = placeBelt(g, b.x, b.y, d);
      if (r.ok) audio.play('belt');
      else if (!drag.warned) { fail(r); drag.warned = true; }
    } else if (cb.type === 'belt') cb.dir = d;
    if (S.placeDir !== d) { S.placeDir = d; updateRot(); }
  },
  onUp() {
    if (drag && !drag.moved && drag.rot) {
      const c = drag.rot;
      if (S.game.grid[c.y][c.x] === c) { c.dir = (c.dir + 1) % 4; audio.play('rotate'); }
    }
    drag = null;
  },
});

/* ---------- 道具の選択 ---------- */
document.querySelectorAll('.tool[data-tool]').forEach((b) => b.addEventListener('click', () => selectTool(b.dataset.tool)));
function selectTool(t) {
  S.tool = t;
  document.querySelectorAll('.tool[data-tool]').forEach((b) => b.classList.toggle('sel', b.dataset.tool === t));
}
$('rotBtn').addEventListener('click', () => { S.placeDir = (S.placeDir + 1) % 4; updateRot(); audio.play('rotate'); });
function updateRot() { $('rotArrow').textContent = ARROWS[S.placeDir]; drawToolIcons(); }

/* ---------- HUD ---------- */
const fmtTime = (s) => { s = Math.floor(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function hud() {
  const g = S.game;
  if (!g) return;
  $('coins').textContent = g.coins;
  $('score').textContent = g.earned;
  $('time').textContent = fmtTime(g.t);
  $('lvl').textContent = '経過時間 需要Lv' + (Math.floor(g.t / 60) + 1);
  const gf = $('gaugeFill');
  gf.style.width = Math.max(0, g.gauge) + '%';
  gf.classList.toggle('low', g.gauge < CONFIG.gauge.warnBelow);
  const grace = CONFIG.gauge.grace;
  $('gaugeText').textContent = (g.t < grace ? '準備時間 ' + Math.ceil(grace - g.t) + '秒 ・ ' : '') + '街への供給 ' + Math.ceil(g.gauge) + '%';
  $('orderT').textContent = Math.ceil(g.orderTimer) + 's';
  document.querySelectorAll('.tool[data-tool]').forEach((b) => {
    const c = CONFIG.cost[b.dataset.tool];
    if (c) b.classList.toggle('poor', g.coins < c);
  });
  let h = '';
  if (S.running) {
    const st = g.stats;
    if (!st.drill) h = '① 「採掘機」を選んで、鉱床（青灰＝鉄／茶＝銅）をタップ';
    else if (!st.delivered) h = '② 「コンベア」を選び、採掘機から出荷所まで指でなぞろう';
    else if (!st.furnace && g.t < 240) h = '③ 「精錬炉」で鉱石を加工すると、高く売れてゲージも大きく回復';
    else if (st.furnace && !st.asm && g.t < 600) h = '④ 「組立機」に鉄板と銅線を両方入れると「回路」に';
  }
  $('hint').textContent = h;
}

/* ---------- 起きたことへの反応 ---------- */
function handleEvents(events) {
  for (const ev of events) {
    if (ev.type === 'deliver') {
      S.hubPulse = 1;
      if (S.floats.length < CONFIG.ui.maxFloats) {
        S.floats.push({ x: ev.x + 0.5, y: ev.y + 0.3, txt: '+' + ev.value, life: 1, col: ev.bonus ? '#ffd166' : '#b9f6ca' });
      }
      audio.play(ev.bonus || ev.item === 'chip' ? 'deliver_big' : 'deliver');
    } else if (ev.type === 'order') {
      drawOrderIcon();
      audio.play('order');
    } else if (ev.type === 'warn') {
      audio.play('warn');
    } else if (ev.type === 'gameover') {
      gameOver();
    }
  }
}

/* ---------- 画面の切り替え ---------- */
function show(id, on) { $(id).classList.toggle('hide', !on); }
function newBoard() {
  S.game = createGame(CONFIG, randomSeed());
  S.floats = [];
  S.hubPulse = 0;
  drawOrderIcon();
}
function startGame() {
  audio.unlock();
  newBoard();
  selectTool('belt');
  S.placeDir = 1;
  updateRot();
  S.running = true;
  S.paused = false;
  S.anim = 0;
  show('startOv', false); show('overOv', false); show('pauseOv', false);
  resize(); hud();
  audio.play('start');
  audio.startBgm();
}
function gameOver() {
  if (!S.running) return;
  S.running = false;
  audio.stopBgm();
  audio.play('gameover');
  const g = S.game;
  const r = saveBest(storage, CONFIG.storageKey, g.earned);
  S.best = r.best;
  $('finalScore').textContent = g.earned;
  $('finalTime').textContent = fmtTime(g.t);
  $('finalBest').textContent = r.best;
  $('newRec').innerHTML = r.isNew && g.earned > 0 ? '<span class="newrec">NEW RECORD!</span>' : '';
  hud();
  setTimeout(() => show('overOv', true), 500);
}
function toTitle() {
  S.running = false; S.paused = false;
  audio.stopBgm();
  show('pauseOv', false); show('overOv', false); show('startOv', true);
  $('bestStart').textContent = 'ハイスコア ' + S.best;
}
function setPause(on) {
  if (!S.running) return;
  S.paused = on;
  show('pauseOv', on);
  if (on) audio.stopBgm(); else audio.startBgm();
}
$('startBtn').addEventListener('click', startGame);
$('retryBtn').addEventListener('click', startGame);
$('restartBtn').addEventListener('click', startGame);
$('overTitleBtn').addEventListener('click', toTitle);
$('toTitleBtn').addEventListener('click', toTitle);
$('pauseBtn').addEventListener('click', () => setPause(true));
$('resumeBtn').addEventListener('click', () => setPause(false));
$('soundBtn').addEventListener('click', () => {
  audio.setEnabled(!audio.isEnabled());
  $('soundBtn').textContent = '音：' + (audio.isEnabled() ? 'ON' : 'OFF');
});
document.addEventListener('visibilitychange', () => { if (document.hidden && S.running && !S.paused) setPause(true); });
['pointerdown', 'touchend', 'click'].forEach((ev) => document.addEventListener(ev, audio.unlock, { capture: true, passive: true }));

/* ---------- ループ ---------- */
let last = performance.now(), acc = 0, hudT = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (S.running && !S.paused) {
    acc += dt;
    while (acc >= CONFIG.ui.step && S.running) {
      handleEvents(step(S.game, CONFIG.ui.step));
      acc -= CONFIG.ui.step;
    }
    S.anim += dt;
    S.hubPulse = Math.max(0, S.hubPulse - dt * 3);
    for (const f of S.floats) { f.life -= dt * 1.2; f.y -= dt * 0.8; }
    S.floats = S.floats.filter((f) => f.life > 0);
    hudT -= dt;
    if (hudT <= 0) { hudT = 0.1; hud(); }
  }
  draw();
  requestAnimationFrame(frame);
}

/* ---------- 起動 ---------- */
preventBrowserGestures();
loadBoardImages(sprites, () => { drawToolIcons(); drawOrderIcon(); });
bindScreenImages(document);
document.querySelectorAll('canvas[data-fallback="mascot"]').forEach((c) => drawMascot(c.getContext('2d'), c.width));
newBoard();
selectTool('belt');
updateRot();
$('bestStart').textContent = 'ハイスコア ' + S.best;
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));
if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
resize(); hud();
requestAnimationFrame(frame);

// オフラインで遊べるようにする（https か localhost のときだけ動く）
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// 開発・テスト用（画面からは使わない）
window.__conveyor = { S, CONFIG, BUILDINGS };
