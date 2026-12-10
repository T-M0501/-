import { describe, expect, it } from 'vitest';
import metaData from '../data/meta.json';
import dialogueData from '../data/dialogue.json';
import {
  applyRebirth,
  buyMeta,
  canRebirthManually,
  carriedCoins,
  combineModifiers,
  gemsFor,
  greetingTrigger,
  metaModifiers,
  newMetaState,
  startFloorFor,
  type MetaConfig,
  type RunSummary,
} from '../src/systems/meta/meta';

const cfg = metaData as MetaConfig;
const run = (maxFloor: number, extra: Partial<RunSummary> = {}): RunSummary => ({
  maxFloor,
  midBosses: 0,
  bigBosses: 0,
  coins: 0,
  manual: false,
  ...extra,
});

describe('結晶の獲得量', () => {
  it('階層1では0、高い階層ほど大きく増える', () => {
    expect(gemsFor(cfg, run(1)).total).toBe(0);
    const g5 = gemsFor(cfg, run(5)).total;
    const g10 = gemsFor(cfg, run(10)).total;
    const g20 = gemsFor(cfg, run(20)).total;
    expect(g5).toBeGreaterThan(0);
    expect(g10).toBeGreaterThan(g5 * 2);
    expect(g20).toBeGreaterThan(g10 * 2);
  });

  it('倒したボスの分が足される', () => {
    const base = gemsFor(cfg, run(10, { manual: true })).total;
    const r = gemsFor(cfg, run(10, { manual: true, midBosses: 1, bigBosses: 1 }));
    expect(r.boss).toBe(cfg.gems.perMidBoss + cfg.gems.perBigBoss);
    expect(r.total).toBe(base + r.boss);
  });

  it('倒れて戻ると、自分で帰還したときより少ない（deathRate）', () => {
    const manual = gemsFor(cfg, run(10, { manual: true, midBosses: 1 })).total;
    const death = gemsFor(cfg, run(10, { manual: false, midBosses: 1 })).total;
    expect(death).toBeLessThan(manual);
    expect(death).toBeCloseTo(manual * cfg.gems.deathRate!, -1);
  });
});

describe('転生', () => {
  it('結晶とコインの持ち越しと、最高階層を記録する', () => {
    const o = applyRebirth(cfg, newMetaState(), run(7, { coins: 1000 }));
    expect(o.state.gems).toBe(gemsFor(cfg, run(7)).total);
    expect(o.carried).toBe(Math.floor(1000 * cfg.carry.baseRate));
    expect(o.state.bestFloor).toBe(7);
    expect(o.state.rebirths).toBe(1);
    expect(o.firstVisit).toBe(true);
    expect(greetingTrigger(o, run(7))).toBe('dross_first');
  });

  it('来店の台詞：最高更新、自分から、早い負け、同じ階層3回', () => {
    let s = applyRebirth(cfg, newMetaState(), run(4)).state;
    s = applyRebirth(cfg, s, run(3)).state; // 2回目
    const best = applyRebirth(cfg, s, run(9));
    expect(best.newBest).toBe(true);
    expect(greetingTrigger(best, run(9))).toBe('dross_newBest');
    const manual = applyRebirth(cfg, best.state, run(6, { manual: true }));
    expect(greetingTrigger(manual, run(6, { manual: true }))).toBe('dross_manual');
    const early = applyRebirth(cfg, best.state, run(2));
    expect(greetingTrigger(early, run(2))).toBe('dross_early');
    let t = best.state;
    let last = applyRebirth(cfg, t, run(6));
    for (let i = 0; i < cfg.sameFloorStreak - 1; i++) {
      t = last.state;
      last = applyRebirth(cfg, t, run(6));
    }
    expect(last.sameFloorStreak).toBe(true);
  });

  it('初めて中ボスを倒した周は、それを優先して話す', () => {
    const s = applyRebirth(cfg, newMetaState(), run(4)).state;
    const o = applyRebirth(cfg, s, run(6, { midBosses: 1 }));
    expect(greetingTrigger(o, run(6, { midBosses: 1 }))).toBe('dross_firstMidBoss');
    const o2 = applyRebirth(cfg, o.state, run(6, { midBosses: 1 }));
    expect(o2.firstMidBoss).toBe(false);
  });

  it('裏話は最高階層が届いたときに1つずつ', () => {
    const o = applyRebirth(cfg, newMetaState(), run(12));
    expect(o.lore).toBe(5);
    const o2 = applyRebirth(cfg, o.state, run(3));
    expect(o2.lore).toBe(10);
    const o3 = applyRebirth(cfg, o2.state, run(3));
    expect(o3.lore).toBeNull();
  });

  it('来店の台詞のきっかけは、すべて dialogue.json にある', () => {
    const triggers = new Set(dialogueData.lines.map((l) => l.trigger));
    for (const m of cfg.countMilestones) expect(triggers.has(`dross_count_${m}`)).toBe(true);
    for (const f of cfg.loreFloors) expect(triggers.has(`dross_lore_${f}`)).toBe(true);
    for (const t of ['dross_first', 'dross_second', 'dross_greet', 'dross_manual', 'dross_newBest', 'dross_early', 'dross_firstMidBoss', 'dross_firstBigBoss', 'dross_sameFloor']) {
      expect(triggers.has(t)).toBe(true);
    }
    for (const u of cfg.upgrades) expect(triggers.has(`dross_buy_${u.category}`) || u.category === 'count').toBe(true);
  });

  it('自分で転生できるのは決まった階層から、1階層以上登ってから', () => {
    expect(canRebirthManually(cfg, cfg.manualMinFloor - 1, 1)).toBe(false);
    expect(canRebirthManually(cfg, cfg.manualMinFloor, 1)).toBe(true);
    // 始めた階層から登っていなければ、まだ転生できない
    expect(canRebirthManually(cfg, cfg.manualMinFloor + 2, cfg.manualMinFloor + 2)).toBe(false);
  });
});

describe('永久強化', () => {
  const def = (kind: string) => cfg.upgrades.find((u) => u.kind === kind)!;

  it('結晶で買え、足りなければ買えない', () => {
    const s = { ...newMetaState(), gems: def('allUnits').baseCost };
    const r = buyMeta(def('allUnits'), s)!;
    expect(r.gems).toBe(0);
    expect(r.levels[def('allUnits').id]).toBe(1);
    expect(buyMeta(def('allUnits'), r)).toBeNull();
  });

  it('効果を、その周の強化と合わせる', () => {
    const levels = { [def('allUnits').id]: 2, [def('maxUnits').id]: 1, [def('baseHp').id]: 1 };
    const m = metaModifiers(cfg, levels);
    const c = combineModifiers(
      { unitMult: { infantry: 1.5 }, maxUnitsBonus: 2, baseHpBonus: 40, autoTimeMult: 0.9, rankChance: 0, prepSpinsBonus: 0, skillMult: 1.4 },
      m,
      ['infantry', 'drone'],
    );
    expect(c.unitMult.infantry).toBeCloseTo(1.5 * (1 + 2 * def('allUnits').valuePerLevel));
    expect(c.unitMult.drone).toBeCloseTo(1 + 2 * def('allUnits').valuePerLevel);
    expect(c.maxUnitsBonus).toBe(3);
    expect(c.baseHpBonus).toBe(40 + def('baseHp').valuePerLevel);
    expect(c.autoTimeMult).toBe(0.9);
  });

  it('持ち越しの割合は上限まで', () => {
    const m = metaModifiers(cfg, { [def('carryRate').id]: 999 });
    expect(m.carryRate).toBe(cfg.carry.maxRate);
    expect(carriedCoins(m, 100)).toBe(Math.floor(100 * cfg.carry.maxRate));
  });

  it('予備の燃料：1階層で回せる回数がふえる（上限のレベルまで）', () => {
    expect(metaModifiers(cfg, { [def('spins').id]: 2 }).spinsBonus).toBe(2 * def('spins').valuePerLevel);
    expect(metaModifiers(cfg, { [def('spins').id]: 99 }).spinsBonus).toBe(def('spins').maxLevel * def('spins').valuePerLevel);
  });

  it('開始階層は最高階層まで。ボスの階層なら1つ手前', () => {
    const lv = { [def('startFloor').id]: 2 }; // +4 → 階層5
    const m = metaModifiers(cfg, lv);
    const isBoss = (f: number) => f % 5 === 0;
    expect(startFloorFor({ ...newMetaState(), bestFloor: 20 }, m, isBoss)).toBe(4);
    expect(startFloorFor({ ...newMetaState(), bestFloor: 3 }, m, isBoss)).toBe(3);
    expect(startFloorFor(newMetaState(), metaModifiers(cfg, {}), isBoss)).toBe(1);
  });
});
