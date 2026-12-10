import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import { rollSummonRank, summonCost, summonGrade, type SummonConfig, type SummonInput } from '../src/systems/rarity/summon';
import rarityData from '../data/rarity.json';

const cfg = rarityData.summon as unknown as SummonConfig;
const base: SummonInput = { grade: 'hazure', jackpot: false, maxRank: 4, rateBonus: 0, upChance: 0, sinceHigh: 0 };

function avgRank(input: SummonInput, n = 4000): number {
  const rng = createRng(7);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += rollSummonRank(cfg, { ...input, sinceHigh: 0 }, rng).rank;
  return sum / n;
}

describe('排出', () => {
  it('出目の良さ', () => {
    expect(summonGrade({ lineCount: 0, wildLines: 0, jackpot: false })).toBe('hazure');
    expect(summonGrade({ lineCount: 1, wildLines: 0, jackpot: false })).toBe('small');
    expect(summonGrade({ lineCount: 3, wildLines: 0, jackpot: false })).toBe('rare');
    expect(summonGrade({ lineCount: 1, wildLines: 1, jackpot: false })).toBe('bonus');
  });

  it('出目が良いほど、高いランクが出やすい', () => {
    const h = avgRank(base);
    const s = avgRank({ ...base, grade: 'small' });
    const r = avgRank({ ...base, grade: 'rare' });
    const b = avgRank({ ...base, grade: 'bonus' });
    expect(h).toBeLessThan(s);
    expect(s).toBeLessThan(r);
    expect(r).toBeLessThan(b);
  });

  it('開放していないランクは出ない', () => {
    const rng = createRng(3);
    for (let i = 0; i < 500; i++) expect(rollSummonRank(cfg, { ...base, grade: 'bonus', maxRank: 2 }, rng).rank).toBeLessThanOrEqual(2);
  });

  it('大当たりは上限を超えて★4', () => {
    expect(rollSummonRank(cfg, { ...base, jackpot: true, maxRank: 2 }, createRng(1)).rank).toBe(cfg.jackpotRank);
  });

  it('天井：★3以上が続けて出ないと、かならず★3以上', () => {
    const rng = createRng(11);
    let since = 0;
    let maxGap = 0;
    for (let i = 0; i < 3000; i++) {
      const r = rollSummonRank(cfg, { ...base, sinceHigh: since }, rng);
      since = r.sinceHigh;
      maxGap = Math.max(maxGap, since);
      if (r.pity) expect(r.rank).toBeGreaterThanOrEqual(cfg.pity.minRank);
    }
    expect(maxGap).toBeLessThan(cfg.pity.every);
  });

  it('上乗せで高いランクが出やすくなる', () => {
    expect(avgRank({ ...base, grade: 'rare', rateBonus: 1 })).toBeGreaterThan(avgRank({ ...base, grade: 'rare' }));
  });

  it('値段は深いほど高い', () => {
    expect(summonCost(cfg, 0)).toBe(cfg.cost.base);
    expect(summonCost(cfg, 500)).toBeGreaterThan(summonCost(cfg, 100));
  });
});
