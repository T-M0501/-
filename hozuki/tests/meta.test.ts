import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { buyPotential, gemsForRun, potentialCost } from '../src/systems/meta';
import { emptySave, parseSave } from '../src/systems/save';

describe('魂玉と潜在', () => {
  it('10mごとに魂玉、ボスでおまけ', () => {
    expect(gemsForRun(DATA, {}, 9, 0)).toBe(0);
    expect(gemsForRun(DATA, {}, 123, 1)).toBe(12 + DATA.enemies.bossGemBonus);
  });

  it('魂の器で魂玉が増える', () => {
    expect(gemsForRun(DATA, { tamashii: 5 }, 100, 0)).toBe(15);
  });

  it('魂玉で潜在を買える。足りなければ買えない', () => {
    const cost = potentialCost(DATA, {}, 'kenjutsu')!;
    expect(buyPotential(DATA, {}, cost - 1, 'kenjutsu')).toBeNull();
    const r = buyPotential(DATA, {}, cost, 'kenjutsu')!;
    expect(r.potLv.kenjutsu).toBe(1);
    expect(r.gems).toBe(0);
  });

  it('最大レベルでは買えない', () => {
    const def = DATA.potentials.potentials.find((p) => p.id === 'shingan')!;
    expect(potentialCost(DATA, { shingan: def.maxLevel }, 'shingan')).toBeNull();
  });
});

describe('セーブ', () => {
  it('壊れたデータは初期値になる', () => {
    expect(parseSave(null)).toEqual(emptySave());
    expect(parseSave({ gems: -5, potLv: { kenjutsu: 'x' }, bestDistance: 12.5 })).toMatchObject({ gems: 0, potLv: { kenjutsu: 0 }, bestDistance: 12.5 });
  });
});
