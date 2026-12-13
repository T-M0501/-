import type { GameData, Levels } from './types';

/** 潜在で決まる、その旅の部隊の能力 */
export interface SquadStats {
  startCount: number;
  atk: number;
  attackInterval: number;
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
    atk: q.atk * (1 + sum(data, potLv, 'atkPct') / 100),
    attackInterval: Math.max(q.minAttackInterval, q.attackInterval / (1 + sum(data, potLv, 'ratePct') / 100)),
    statueAtk: data.statues.atk * (1 + sum(data, potLv, 'statuePct') / 100),
    gemMul: 1 + sum(data, potLv, 'gemPct') / 100,
  };
}
