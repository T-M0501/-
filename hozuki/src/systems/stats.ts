import type { GameData, Levels } from './types';

/** 潜在で決まる、その旅の部隊の能力 */
export interface SquadStats {
  startCount: number;
  /** 攻撃の倍率（武器の damage に掛ける） */
  atkMul: number;
  /** 投げる速さの倍率（武器の interval を割る） */
  rateMul: number;
  statueAtk: number;
  gemMul: number;
}

function sum(data: GameData, potLv: Levels, stat: string): number {
  return data.potentials.potentials.filter((d) => d.stat === stat).reduce((s, d) => s + d.perLevel * (potLv[d.id] ?? 0), 0);
}

export function squadStats(data: GameData, potLv: Levels): SquadStats {
  const q = data.squad;
  return {
    startCount: Math.min(q.maxCount, q.startCount + sum(data, potLv, 'startCount')),
    atkMul: 1 + sum(data, potLv, 'atkPct') / 100,
    rateMul: 1 + sum(data, potLv, 'ratePct') / 100,
    statueAtk: data.statues.atk * (1 + sum(data, potLv, 'statuePct') / 100),
    gemMul: 1 + sum(data, potLv, 'gemPct') / 100,
  };
}

/** いまの武器で、1発の強さと投げる間隔 */
export function weaponStats(data: GameData, s: SquadStats, weapon: number): { damage: number; interval: number } {
  const w = data.weapons.weapons[Math.min(weapon, data.weapons.weapons.length - 1)];
  return { damage: w.damage * s.atkMul, interval: Math.max(data.squad.minAttackInterval, w.interval / s.rateMul) };
}
