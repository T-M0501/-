import type { Buffs, GameData, Levels } from './types';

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

/** 道中の強化（runLv）・潜在（potLv）・鳥居の門（buffs）から主人公の能力を計算する */
export function heroStats(data: GameData, runLv: Levels, potLv: Levels, buffs: Buffs = {}): HeroStats {
  const b = (k: string): number => buffs[k] ?? 0;
  const h = data.hero;
  const u = data.upgrades.upgrades;
  const p = data.potentials.potentials;
  const atkPct = (sum(p, potLv, 'atkPct') + b('atkPct')) / 100;
  const hpPct = (sum(p, potLv, 'hpPct') + b('hpPct')) / 100;
  const speedPct = (sum(u, runLv, 'speed') + b('speedPct')) / 100;
  return {
    maxHp: Math.round((h.baseHp + sum(u, runLv, 'hp')) * (1 + hpPct)),
    atk: Math.round((h.baseAtk + sum(u, runLv, 'atk')) * (1 + atkPct)),
    attackInterval: Math.max(h.minAttackInterval, h.attackInterval / (1 + speedPct)),
    regen: h.baseRegen + sum(u, runLv, 'regen') + b('regen'),
    critRate: Math.min(1, h.critRate + (sum(p, potLv, 'critPct') + b('critPct')) / 100),
    critMultiplier: h.critMultiplier,
    walkSpeed: h.walkSpeed * (1 + sum(p, potLv, 'walkPct') / 100),
    coinMul: 1 + (sum(p, potLv, 'coinPct') + b('coinPct')) / 100,
    gemMul: 1 + sum(p, potLv, 'gemPct') / 100,
  };
}
