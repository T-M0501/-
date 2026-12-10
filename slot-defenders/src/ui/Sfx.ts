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

/** BGMの1曲。1段＝8分音符、1小節＝8段。数字は root からの半音、null は休み */
interface BgmPattern {
  tempoMult?: number;
  /** 1小節ずつの和音（パッドと分散和音に使う） */
  chords: number[][];
  bass: (number | null)[];
  bassGain: number;
  bassWave: OscillatorType;
  /** 分散和音：和音の何番目の音を鳴らすか（3つより大きい番号は1オクターブ上。null は休み） */
  arpShape: (number | null)[];
  arpOct: number;
  arpGain: number;
  arpWave: OscillatorType;
  padGain: number;
  padOct: number;
  lead: (number | null)[];
  leadGain: number;
  leadWave: OscillatorType;
  /** 音色の明るさ（ローパスの周波数）。低いほどこもった暗い音。省略すると元の値 */
  padFilter?: number;
  arpFilter?: number;
  leadFilter?: number;
  /** ドラム（1小節ぶん）：x=打つ、o=長く、-=休み */
  kick: string;
  snare: string;
  hat: string;
  drumMult: number;
  /** 何段ごとにシンバルを鳴らすか */
  crashEvery?: number;
}

type DrumKind = 'kick' | 'snare' | 'hat' | 'crash';

interface Jingle {
  tempo: number;
  root: number;
  voices: { wave: OscillatorType; gain: number; filter: number; notes: [number | null, number][] }[];
  drums: [number, DrumKind][];
}

/** prep：準備（回す）／ battle：戦闘 ／ boss：ボスの階層の戦闘 */
export type BgmMode = 'prep' | 'battle' | 'boss';

const recipes = audioData.sfx as Record<string, Recipe>;
const bgmCfg = audioData.bgm as unknown as { tempo: number; root: number; drum: Record<DrumKind, number> } & Record<BgmMode, BgmPattern>;
const jingles = audioData.jingles as unknown as Record<string, Jingle>;

class Sfx {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private readonly mixer = new Mixer(audioData.mixer as MixerConfig);
  private vol = { sfx: audioData.defaults.sfx, bgm: audioData.defaults.bgm };
  private bgmOn = false;
  private bgmMode: BgmMode = 'prep';
  /** ジングルが鳴り終わるまでBGMを止める（AudioContext の時刻） */
  private holdUntil = 0;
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
    // 外さずに残しておく：電話やSiriのあとで止まっても、次に触ったときに鳴らし直せるように
    const tryUnlock = (): void => {
      if (this.ctx?.state !== 'running') this.unlock();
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

  // ---------- 仮のBGM（ドラム・低音・和音・分散和音・メロディ）。TODO(仕様未定)：素材の曲に差し替える ----------

  startBgm(): void {
    this.bgmOn = true;
    if (this.ctx) this.startScheduler();
  }

  stopBgm(): void {
    this.bgmOn = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  /** 曲を変える。変えたときは頭から鳴らす */
  setBgmMode(mode: BgmMode): void {
    if (mode === this.bgmMode) return;
    this.bgmMode = mode;
    this.step = 0;
  }

  /** 大当たりなどの曲。鳴っている間はBGMを止め、終わったら頭から続ける */
  playJingle(id: string): void {
    const j = jingles[id];
    const ctx = this.ctx;
    if (!j || !ctx || !this.sfxGain || this.vol.sfx <= 0 || ctx.state !== 'running') return;
    const beat = 60 / j.tempo;
    const t0 = ctx.currentTime + 0.05;
    let end = t0;
    for (const v of j.voices) {
      let t = t0;
      for (const [semi, beats] of v.notes) {
        const dur = beats * beat;
        if (semi !== null) this.tone(this.sfxGain, v.wave, j.root * Math.pow(2, semi / 12), t, dur * 0.95, v.gain, v.filter, 0.01);
        t += dur;
      }
      end = Math.max(end, t);
    }
    for (const [b, kind] of j.drums) this.drum(this.sfxGain, kind, t0 + b * beat, 1);
    this.holdUntil = end + 0.1;
    this.step = 0;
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
    if (this.nextNote < this.holdUntil) {
      this.nextNote = this.holdUntil;
      this.step = 0;
    }
    const out = this.bgmGain;
    const root = bgmCfg.root;
    const hz = (semi: number) => root * Math.pow(2, semi / 12);
    while (this.nextNote < ctx.currentTime + 0.3) {
      const i = this.step;
      const at = this.nextNote;
      const inBar = i % 8;
      const chord = p.chords[Math.floor(i / 8) % p.chords.length];
      // 和音（小節の頭で、ゆっくり立ち上がって1小節のばす）
      if (inBar === 0 && p.padGain > 0) {
        for (const c of chord) for (const det of [-6, 6]) this.tone(out, 'sawtooth', hz(c + p.padOct) * Math.pow(2, det / 1200), at, stepDur * 8, p.padGain, p.padFilter ?? 900, stepDur * 2);
      }
      const bass = p.bass[i % p.bass.length];
      if (bass !== null) this.tone(out, p.bassWave, hz(bass), at, stepDur * 0.95, p.bassGain, 700, 0.01);
      const k = p.arpShape[i % p.arpShape.length];
      if (k !== null) {
        const arp = chord[k % chord.length] + 12 * Math.floor(k / chord.length) + p.arpOct;
        this.tone(out, p.arpWave, hz(arp), at, stepDur * 0.7, p.arpGain, p.arpFilter ?? 1800, 0.005);
      }
      const lead = p.lead[i % p.lead.length];
      if (lead !== null) {
        // 次の音までのばす（最大4段）
        let hold = 1;
        while (hold < 4 && p.lead[(i + hold) % p.lead.length] === null) hold++;
        this.tone(out, p.leadWave, hz(lead), at, stepDur * (hold - 0.1), p.leadGain, p.leadFilter ?? 2400, 0.02);
      }
      const m = p.drumMult;
      if (p.kick[inBar] === 'x') this.drum(out, 'kick', at, m);
      if (p.snare[inBar] === 'x') this.drum(out, 'snare', at, m);
      if (p.hat[inBar] !== '-') this.drum(out, 'hat', at, m, p.hat[inBar] === 'o');
      if (p.crashEvery && i % p.crashEvery === 0) this.drum(out, 'crash', at, m);
      this.nextNote += stepDur;
      this.step++;
    }
  }

  private tone(out: AudioNode, type: OscillatorType, freq: number, at: number, dur: number, gain: number, filter: number, attack: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = filter;
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + Math.min(attack, dur * 0.5));
    g.gain.setValueAtTime(gain, at + Math.max(attack, dur * 0.6));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(lp).connect(g).connect(out);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  /** ドラム：キックは下がる正弦波、スネア・ハイハット・シンバルは雑音を削って作る */
  private drum(out: AudioNode, kind: DrumKind, at: number, mult: number, open = false): void {
    const ctx = this.ctx!;
    const gain = bgmCfg.drum[kind] * mult;
    if (gain <= 0) return;
    const g = ctx.createGain();
    g.connect(out);
    if (kind === 'kick') {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(150, at);
      o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      o.connect(g);
      o.start(at);
      o.stop(at + 0.3);
      return;
    }
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    const len = kind === 'snare' ? 0.14 : kind === 'crash' ? 1.2 : open ? 0.12 : 0.03;
    f.type = kind === 'snare' ? 'bandpass' : 'highpass';
    f.frequency.value = kind === 'snare' ? 1800 : kind === 'crash' ? 4000 : 7000;
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    n.connect(f).connect(g);
    // 乱数の雑音の頭を毎回ずらして、同じ音に聞こえないようにする
    n.start(at, Math.random() * 0.5);
    n.stop(at + len + 0.05);
    if (kind === 'snare') {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(190, at);
      const og = ctx.createGain();
      og.gain.setValueAtTime(gain * 0.8, at);
      og.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
      o.connect(og).connect(out);
      o.start(at);
      o.stop(at + 0.1);
    }
  }
}

/** ゲーム全体で1つ */
export const sfx = new Sfx();
