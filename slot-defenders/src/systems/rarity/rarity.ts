// ユニットのレア度（ランク）。Phaserに依存しない。
// ★1 量産型 → ★2 改良型 → ★3 特注型 → ★4 試作型。強さの倍率は battle.json の tierMultiplier（添字がランク）
import type { Rng } from '../rng';

export interface RarityConfig {
  names: string[];
  colors: string[];
  /** 役が無いとき（ハズレ）のランク */
  noRoleRank: number;
  /** 内部抽選の役 → 最低のランク */
  roleRank: Record<string, number>;
  /** ボーナス中の最低のランク */
  bonusGameRank: Record<string, number>;
  /** 中段に同じ図柄が n 個そろったときに足すランク（添字が個数） */
  matchBonus: number[];
  /** 永久強化なしで出せる最高のランク */
  baseMaxRank: number;
}

export interface RankInput {
  /** この回の内部抽選の役（無ければ null） */
  role: string | null;
  /** ボーナス中なら種類 */
  bonusGame: string | null;
  /** 中段にそろった数（1〜3） */
  count: number;
  /** 出せる最高のランク */
  maxRank: number;
  /** ランクがもう1つ上がる確率（金貨の強化） */
  upChance: number;
}

/** 出撃するユニットのランクを決める */
export function rankFor(cfg: RarityConfig, input: RankInput, rng: Rng): number {
  const byRole = input.role ? (cfg.roleRank[input.role] ?? cfg.noRoleRank) : cfg.noRoleRank;
  const byBonus = input.bonusGame ? (cfg.bonusGameRank[input.bonusGame] ?? 1) : 1;
  let rank = Math.max(byRole, byBonus) + (cfg.matchBonus[input.count] ?? 0);
  if (input.upChance > 0 && rng.chance(input.upChance)) rank++;
  return Math.max(1, Math.min(input.maxRank, rank));
}

/** 「★2 改良型」のような表示 */
export function rankLabel(cfg: RarityConfig, rank: number): string {
  return `★${rank} ${cfg.names[rank] ?? ''}`;
}
