import { levelCost } from './cost';
import { heroStats } from './stats';
import type { GameData, Levels } from './types';

/** 倒れたときにもらえる魂玉。進んだ距離とボスの数で決まる */
export function gemsForRun(data: GameData, potLv: Levels, distance: number, bossKills: number): number {
  const base = Math.floor(distance / 10) * data.potentials.gemsPer10m + bossKills * data.enemies.bossGemBonus;
  return Math.floor(base * heroStats(data, {}, potLv).gemMul);
}

export function potentialCost(data: GameData, potLv: Levels, id: string): number | null {
  const def = data.potentials.potentials.find((p) => p.id === id);
  if (!def) throw new Error(`unknown potential: ${id}`);
  const lv = potLv[id] ?? 0;
  if (lv >= def.maxLevel) return null;
  return levelCost(def.baseCost, def.costGrowth, lv);
}

/** 魂玉で潜在を1つ上げる。新しいレベルと残りの魂玉を返す。買えなければ null */
export function buyPotential(data: GameData, potLv: Levels, gems: number, id: string): { potLv: Levels; gems: number } | null {
  const cost = potentialCost(data, potLv, id);
  if (cost === null || gems < cost) return null;
  return { potLv: { ...potLv, [id]: (potLv[id] ?? 0) + 1 }, gems: gems - cost };
}
