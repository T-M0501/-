// 排出（ユニットを出す回転）：出目の良さでレア度の抽選率が変わる。天井つき。Phaserに依存しない。
import type { Rng } from '../rng';

/** 出目の良さ。hazure 揃わず／small 1本／rare 2本以上／bonus 7の線 */
export type SummonGrade = 'hazure' | 'small' | 'rare' | 'bonus';

export interface SummonConfig {
  /** 1回の値段（100mごとに growthPer100m ずつ上がる） */
  cost: { base: number; growthPer100m: number };
  /** 出目の良さごとの、ランクの重み（添字がランク。0 は使わない） */
  rankWeights: Record<SummonGrade, number[]>;
  /** 天井：minRank 以上が every 回出なければ、次はかならず minRank 以上 */
  pity: { every: number; minRank: number };
  /** 線が揃ったとき、その図柄のユニットが出る確率（残りは全ユニットから。無ければ1） */
  lineUnitChance?: number;
  /** 大当たりのランク（開放の上限を超えてよい） */
  jackpotRank: number;
}

export function summonGrade(r: { lineCount: number; wildLines: number; jackpot: boolean }): SummonGrade {
  if (r.jackpot || r.wildLines > 0) return 'bonus';
  if (r.lineCount >= 2) return 'rare';
  if (r.lineCount === 1) return 'small';
  return 'hazure';
}

export function summonCost(cfg: SummonConfig, m: number): number {
  return Math.max(1, Math.round(cfg.cost.base * Math.pow(1 + cfg.cost.growthPer100m, Math.max(0, m) / 100)));
}

export interface SummonInput {
  grade: SummonGrade;
  jackpot: boolean;
  /** 出せる最高のランク（永久強化で開放） */
  maxRank: number;
  /** 高いランク（天井の minRank 以上）の重みに掛ける上乗せ（0.2 = +20%） */
  rateBonus: number;
  /** ランクがもう1つ上がる確率（金貨の強化「鋳型の精度」） */
  upChance: number;
  /** 天井の minRank 以上が、最後に出てから何回たったか */
  sinceHigh: number;
}

export interface SummonRoll {
  rank: number;
  /** 天井で上がった */
  pity: boolean;
  /** 次の sinceHigh */
  sinceHigh: number;
}

/** 出すユニットのランクを決める */
export function rollSummonRank(cfg: SummonConfig, input: SummonInput, rng: Rng): SummonRoll {
  const high = Math.min(cfg.pity.minRank, input.maxRank);
  const after = (rank: number, pity: boolean): SummonRoll => ({ rank, pity, sinceHigh: rank >= high ? 0 : input.sinceHigh + 1 });
  if (input.jackpot) return after(cfg.jackpotRank, false);
  const w = cfg.rankWeights[input.grade];
  // 開放していないランクの重みは、出せる最高のランクに寄せる
  const weights: number[] = [];
  for (let r = 1; r < w.length; r++) {
    const k = Math.min(r, input.maxRank);
    const add = (w[r] ?? 0) * (r >= cfg.pity.minRank ? 1 + input.rateBonus : 1);
    weights[k] = (weights[k] ?? 0) + add;
  }
  const total = weights.reduce((n, x) => n + (x ?? 0), 0);
  let x = rng.next() * total;
  let rank = 1;
  for (let r = 1; r < weights.length; r++) {
    x -= weights[r] ?? 0;
    if (x < 0) {
      rank = r;
      break;
    }
    rank = r;
  }
  if (input.upChance > 0 && rng.chance(input.upChance)) rank = Math.min(input.maxRank, rank + 1);
  if (rank < high && input.sinceHigh + 1 >= cfg.pity.every) return after(high, true);
  return after(rank, false);
}
