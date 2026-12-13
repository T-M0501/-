// 音。スマホは画面をタップするまで音が出せないので、最初のタップで準備する。
// assets/sounds/<名前>.mp3 があればそれを鳴らし、無ければ合成音を鳴らす。
import { SOUNDS, SOUND_DIR } from './assets.js';

let AC = null;
let enabled = true;
const buffers = {};
let bgmNode = null;
let lastBelt = 0, lastDeliver = 0;

export function isEnabled() { return enabled; }
export function setEnabled(v) {
  enabled = v;
  if (!v) stopBgm();
}

export function unlock() {
  try {
    if (!AC) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      AC = new C();
      const b = AC.createBuffer(1, 1, 22050), src = AC.createBufferSource();
      src.buffer = b; src.connect(AC.destination); src.start(0);
      loadFiles();
    }
    if (AC.state === 'suspended') AC.resume();
  } catch (e) { /* 音が出せない環境でもゲームは続ける */ }
}

function loadFiles() {
  for (const name of SOUNDS) {
    fetch(SOUND_DIR + name + '.mp3')
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((ab) => new Promise((res, rej) => AC.decodeAudioData(ab, res, rej)))
      .then((buf) => { buffers[name] = buf; })
      .catch(() => { /* ファイルが無ければ合成音 */ });
  }
}

const ready = () => AC && enabled && AC.state === 'running';

function playFile(name, vol = 0.7) {
  const buf = buffers[name];
  if (!buf) return false;
  const src = AC.createBufferSource(), g = AC.createGain();
  src.buffer = buf; g.gain.value = vol;
  src.connect(g); g.connect(AC.destination); src.start();
  return true;
}

function tone(f, d, type = 'sine', v = 0.08, f2 = 0, delay = 0) {
  const t0 = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
  g.gain.setValueAtTime(v, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  o.connect(g); g.connect(AC.destination); o.start(t0); o.stop(t0 + d + 0.03);
}

const SYNTH = {
  place: () => { tone(420, 0.07, 'square', 0.05); tone(630, 0.08, 'square', 0.04, 0, 0.05); },
  belt: () => tone(760, 0.035, 'triangle', 0.05),
  rotate: () => tone(900, 0.05, 'triangle', 0.06),
  remove: () => tone(260, 0.12, 'sawtooth', 0.05, 110),
  error: () => tone(150, 0.15, 'square', 0.05),
  deliver: () => tone(620, 0.07, 'sine', 0.045, 930),
  deliver_big: () => { tone(660, 0.1, 'sine', 0.08); tone(880, 0.1, 'sine', 0.08, 0, 0.07); tone(1320, 0.16, 'sine', 0.07, 0, 0.14); },
  order: () => { tone(523, 0.1, 'triangle', 0.07); tone(784, 0.14, 'triangle', 0.07, 0, 0.1); },
  warn: () => tone(440, 0.12, 'square', 0.04),
  start: () => { [392, 523, 659, 784].forEach((f, i) => tone(f, 0.12, 'triangle', 0.07, 0, i * 0.08)); },
  gameover: () => { [523, 415, 330, 220].forEach((f, i) => tone(f, 0.22, 'sawtooth', 0.05, 0, i * 0.16)); },
};

export function play(name) {
  if (!ready()) return;
  const now = performance.now();
  if (name === 'belt') { if (now - lastBelt < 45) return; lastBelt = now; }
  if (name === 'deliver') { if (now - lastDeliver < 110) return; lastDeliver = now; }
  try {
    if (!playFile(name) && SYNTH[name]) SYNTH[name]();
  } catch (e) { /* 無視 */ }
}

export function startBgm() {
  if (!ready() || bgmNode || !buffers.bgm) return;
  const src = AC.createBufferSource(), g = AC.createGain();
  src.buffer = buffers.bgm; src.loop = true; g.gain.value = 0.35;
  src.connect(g); g.connect(AC.destination); src.start();
  bgmNode = src;
}
export function stopBgm() {
  if (bgmNode) { try { bgmNode.stop(); } catch (e) { /* 無視 */ } bgmNode = null; }
}
