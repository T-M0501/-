// 音：WebAudio で合成して鳴らす（効果音と、仮のBGM）。BGMはあとで音の素材に差し替えられるよう、ここに閉じこめる。
import audioData from '../../data/audio.json';
import { Mixer, type MixerConfig } from '../systems/audio/mixer';

interface Recipe {
  wave: OscillatorType | 'noise';
  freq?: number;
  freqEnd?: number;
  dur: number;
  gain: number;
  attack?: number;
  filter?: number;
  /** 音階（半音）を順に鳴らす */
  notes?: number[];
  step?: number;
  /** 鳴らしたあとに続けて鳴らす音 */
  then?: string;
}

interface BgmPattern {
  bass: number[];
  arp: number[];
  arpGain: number;
  bassGain: number;
  tick: number;
  tempoMult?: number;
}

const recipes = audioData.sfx as Record<string, Recipe>;
const bgmCfg = audioData.bgm as { tempo: number; root: number; normal: BgmPattern; bonus: BgmPattern };

class Sfx {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private readonly mixer = new Mixer(audioData.mixer as MixerConfig);
  private vol = { sfx: audioData.defaults.sfx, bgm: audioData.defaults.bgm };
  private bgmOn = false;
  private bgmMode: 'normal' | 'bonus' = 'normal';
  private nextNote = 0;
  private step = 0;
  private timer: number | null = null;
  private unlockBound = false;

  /**
   * タップで音を出せるようにする。ブラウザは「ユーザーの操作の中」でしか音を始めさせない。
   * Android の Chrome は指を離したとき（pointerup / touchend / click）しか操作と認めないので、
   * 触れたときだけでなく離したときにも試し、実際に鳴る状態になるまで毎回試し直す
   */
  unlockOn(): void {
    if (this.unlockBound) return;
    this.unlockBound = true;
    const events = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
    const tryUnlock = (): void => {
      this.unlock();
      if (this.ctx?.state === 'running') {
        for (const ev of events) document.removeEventListener(ev, tryUnlock, true);
      }
    };
    for (const ev of events) document.addEventListener(ev, tryUnlock, true);
  }

  /** 音が鳴る状態か（☰メニューなどで知らせる用） */
  get ready(): boolean {
    return this.ctx?.state === 'running';
  }

  private unlock(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.sfxGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain.connect(this.ctx.destination);
      this.bgmGain.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolume();
      // 裏に回ったら止め、戻ったら再開する
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) void this.ctx.suspend();
        else void this.ctx.resume();
      });
    }
    // 無音を1つ鳴らす（古い Android / iPhone は、操作の中で音を1つ始めないと有効にならない）
    const buf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    src.start(0);
    const ctx = this.ctx;
    void ctx.resume().then(() => {
      if (ctx.state === 'running' && this.bgmOn) this.startScheduler();
    });
    if (this.bgmOn) this.startScheduler();
  }

  setVolume(v: { sfx: number; bgm: number }): void {
    this.vol = { sfx: v.sfx, bgm: v.bgm };
    this.applyVolume();
  }

  private applyVolume(): void {
    if (!this.ctx || !this.sfxGain || !this.bgmGain) return;
    this.sfxGain.gain.value = this.vol.sfx;
    this.bgmGain.gain.value = this.vol.bgm;
  }

  /** 効果音を鳴らす（id は audio.json の sfx） */
  play(id: string, detune = 0): void {
    const r = recipes[id];
    const ctx = this.ctx;
    if (!r || !ctx || !this.sfxGain || this.vol.sfx <= 0 || ctx.state !== 'running') return;
    const notes = r.notes ?? [0];
    const total = (notes.length - 1) * (r.step ?? 0) + r.dur;
    if (!this.mixer.tryPlay(id, performance.now(), total * 1000)) return;
    const t0 = ctx.currentTime;
    notes.forEach((semi, i) => this.voice(r, t0 + i * (r.step ?? 0), semi + detune));
    if (r.then) {
      const next = recipes[r.then];
      if (next) this.voice(next, t0 + total * 0.6, 0);
    }
    this.duckBgm();
  }

  private voice(r: Recipe, at: number, semi: number): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const attack = r.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, r.gain), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + r.dur);
    let src: AudioScheduledSourceNode;
    if (r.wave === 'noise') {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf;
      src = n;
    } else {
      const o = ctx.createOscillator();
      o.type = r.wave;
      const f = (r.freq ?? 440) * Math.pow(2, semi / 12);
      o.frequency.setValueAtTime(f, at);
      if (r.freqEnd) o.frequency.exponentialRampToValueAtTime(r.freqEnd * Math.pow(2, semi / 12), at + r.dur);
      src = o;
    }
    let node: AudioNode = src;
    if (r.filter) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = r.filter;
      node.connect(lp);
      node = lp;
    }
    node.connect(g);
    g.connect(this.sfxGain!);
    src.start(at);
    src.stop(at + r.dur + 0.05);
  }

  private duckBgm(): void {
    if (!this.ctx || !this.bgmGain) return;
    const level = this.mixer.bgmLevel(performance.now());
    const g = this.bgmGain.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setTargetAtTime(this.vol.bgm * level, this.ctx.currentTime, 0.05);
    if (level < 1) g.setTargetAtTime(this.vol.bgm, this.ctx.currentTime + (audioData.mixer.duckMs / 1000), 0.3);
  }

  // ---------- 仮のBGM（低音・分散和音・時計の音）。TODO(仕様未定)：素材の曲に差し替える ----------

  startBgm(): void {
    this.bgmOn = true;
    if (this.ctx) this.startScheduler();
  }

  stopBgm(): void {
    this.bgmOn = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  setBgmMode(mode: 'normal' | 'bonus'): void {
    this.bgmMode = mode;
  }

  private startScheduler(): void {
    if (this.timer !== null || !this.ctx) return;
    this.nextNote = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 100);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.bgmGain || ctx.state !== 'running') return;
    const p = bgmCfg[this.bgmMode];
    const stepDur = 60 / (bgmCfg.tempo * (p.tempoMult ?? 1)) / 2;
    // 止まっていた間の音をまとめて鳴らさない（裏から戻ったとき・音が有効になったとき）
    if (this.nextNote < ctx.currentTime) this.nextNote = ctx.currentTime + 0.05;
    while (this.nextNote < ctx.currentTime + 0.3) {
      const i = this.step % 16;
      const at = this.nextNote;
      if (i % 2 === 0) this.bgmTone('triangle', bgmCfg.root * Math.pow(2, p.bass[(i / 2) % p.bass.length] / 12), at, stepDur * 1.8, p.bassGain);
      this.bgmTone('square', bgmCfg.root * Math.pow(2, p.arp[i % p.arp.length] / 12), at, stepDur * 0.8, p.arpGain);
      if (i % 4 === 0) this.bgmTick(at, p.tick);
      this.nextNote += stepDur;
      this.step++;
    }
  }

  private bgmTone(type: OscillatorType, freq: number, at: number, dur: number, gain: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(lp).connect(g).connect(this.bgmGain!);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  /** 時計のカチッという音 */
  private bgmTick(at: number, gain: number): void {
    const ctx = this.ctx!;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
    n.connect(hp).connect(g).connect(this.bgmGain!);
    n.start(at);
    n.stop(at + 0.05);
  }
}

/** ゲーム全体で1つ */
export const sfx = new Sfx();
