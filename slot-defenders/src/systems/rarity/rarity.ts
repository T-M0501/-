// ユニットのレア度（ランク）。Phaserに依存しない。
// ★1 量産型 → ★2 改良型 → ★3 特注型 → ★4 試作型。強さの倍率は battle.json の tierMultiplier（添字がランク）
import type { Rng } from '../rng';

export interface RarityConfig {
  names: string[];
  colors: string[];
  /** 同じユニットの線が n 本揃ったときのランク（添字が本数。表より多ければ最後の値） */
  rankByLines: number[];
  /** 7だけの線が揃った回は、出るユニットのランクを足す */
  wildLineRankBonus: number;
  /** 大当たりのユニットのランク（「試作の許可」の上限を超えてよい） */
  jackpotRank: number;
  /** 永久強化なしで出せる最高のランク */
  baseMaxRank: number;
}

export interface RankInput {
  /** その図柄の線が何本揃ったか */
  lines: number;
  /** 7だけで揃った線の数 */
  wildLines: number;
  /** 大当たり（9マス全部）か */
  jackpot: boolean;
  /** 出せる最高のランク */
  maxRank: number;
  /** ランクがもう1つ上がる確率（金貨の強化） */
  upChance: number;
}

/** 出撃するユニットのランクを決める */
export function rankFor(cfg: RarityConfig, input: RankInput, rng: Rng): number {
  const top = cfg.names.length - 1;
  if (input.jackpot) return Math.min(top, cfg.jackpotRank);
  const table = cfg.rankByLines;
  let rank = table[Math.min(input.lines, table.length - 1)] + (input.wildLines > 0 ? cfg.wildLineRankBonus : 0);
  if (input.upChance > 0 && rng.chance(input.upChance)) rank++;
  return Math.max(1, Math.min(input.maxRank, top, rank));
}

/** 「★2 改良型」のような表示 */
export function rankLabel(cfg: RarityConfig, rank: number): string {
  return `★${rank} ${cfg.names[rank] ?? ''}`;
}
