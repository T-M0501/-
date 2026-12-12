import type { GameData, Levels } from './types';

export interface HeroStats {
  maxHp: number;
  atk: number;
  attackInterval: number;
  regen: number;
  critRate: number;
  critMultiplier: number;
  walkSpeed: number;
  coinMul: number;
  gemMul: number;
}

function sum(defs: { id: string; stat: string; perLevel: number }[], levels: Levels, stat: string): number {
  return defs.filter((d) => d.stat === stat).reduce((s, d) => s + d.perLevel * (levels[d.id] ?? 0), 0);
}

/** 道中の強化（runLv）と潜在（potLv）から主人公の能力を計算する */
export function heroStats(data: GameData, runLv: Levels, potLv: Levels): HeroStats {
  const h = data.hero;
  const u = data.upgrades.upgrades;
  const p = data.potentials.potentials;
  const atkPct = sum(p, potLv, 'atkPct') / 100;
  const hpPct = sum(p, potLv, 'hpPct') / 100;
  const speedPct = sum(u, runLv, 'speed') / 100;
  return {
    maxHp: Math.round((h.baseHp + sum(u, runLv, 'hp')) * (1 + hpPct)),
    atk: Math.round((h.baseAtk + sum(u, runLv, 'atk')) * (1 + atkPct)),
    attackInterval: Math.max(h.minAttackInterval, h.attackInterval / (1 + speedPct)),
    regen: h.baseRegen + sum(u, runLv, 'regen'),
    critRate: Math.min(1, h.critRate + sum(p, potLv, 'critPct') / 100),
    critMultiplier: h.critMultiplier,
    walkSpeed: h.walkSpeed * (1 + sum(p, potLv, 'walkPct') / 100),
    coinMul: 1 + sum(p, potLv, 'coinPct') / 100,
    gemMul: 1 + sum(p, potLv, 'gemPct') / 100,
  };
}
