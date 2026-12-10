// 効果音の鳴らし方の決まり（同じ音の連打を間引く、同時に鳴る数の上限、BGMを下げる）。Phaserに依存しない。

export interface SfxRule {
  /** 同じ音を続けて鳴らすときの最短の間隔 */
  minIntervalMs?: number;
  /** 上限に達していても鳴らす（大事な音） */
  important?: boolean;
  /** 鳴ったときに BGM を下げる割合（0.4 = 40%下げる） */
  duck?: number;
}

export interface MixerConfig {
  maxVoices: number;
  duckMs: number;
  rules: Record<string, SfxRule>;
}

export class Mixer {
  private readonly lastAt = new Map<string, number>();
  private voices: number[] = [];
  private duckUntil = -Infinity;
  private duckAmount = 0;

  constructor(private readonly cfg: MixerConfig) {}

  /** 鳴らしてよいか。よければ、鳴っている数に数える（durMs のあいだ） */
  tryPlay(id: string, now: number, durMs: number): boolean {
    const rule = this.cfg.rules[id] ?? {};
    const last = this.lastAt.get(id);
    if (last !== undefined && now - last < (rule.minIntervalMs ?? 0)) return false;
    this.voices = this.voices.filter((end) => end > now);
    if (this.voices.length >= this.cfg.maxVoices && !rule.important) return false;
    this.lastAt.set(id, now);
    this.voices.push(now + durMs);
    if (rule.duck) {
      this.duckUntil = now + this.cfg.duckMs;
      this.duckAmount = Math.max(rule.duck, now < this.duckUntil ? this.duckAmount : 0);
    }
    return true;
  }

  /** 今の BGM の音量の倍率（下げている間は 1 より小さい） */
  bgmLevel(now: number): number {
    if (now >= this.duckUntil) {
      this.duckAmount = 0;
      return 1;
    }
    return 1 - this.duckAmount;
  }

  get playing(): number {
    return this.voices.length;
  }
}
