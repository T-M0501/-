import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import { Battle, type BattleConfig, type EnemyDef, type UnitDef } from '../src/systems/battle/battle';
import {
  buy,
  canBuy,
  computeModifiers,
  costFor,
  describeEffect,
  type UpgradeDef,
} from '../src/systems/upgrade/upgrades';
import upgradeData from '../data/upgrades.json';
import unitData from '../data/units.json';
import enemyData from '../data/enemies.json';
import battleData from '../data/battle.json';

const defs = upgradeData.upgrades as UpgradeDef[];
const def = (id: string) => defs.find((d) => d.id === id)!;
const cfg = battleData as BattleConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];

describe('データの整合性', () => {
  it('IDが重複しない', () => {
    expect(new Set(defs.map((d) => d.id)).size).toBe(defs.length);
  });
  it('ユニットの強化は、存在するユニットを指す', () => {
    const ids = new Set(units.map((u) => u.id));
    for (const d of defs) if (d.kind === 'unitLevel') expect(ids.has(d.unit!)).toBe(true);
  });
  it('すべてのユニットに強化がある', () => {
    for (const u of units) expect(defs.some((d) => d.kind === 'unitLevel' && d.unit === u.id)).toBe(true);
  });
});

describe('値段と購入', () => {
  it('レベルが上がるほど高くなる', () => {
    const d = def('lv_infantry');
    expect(costFor(d, 0)).toBe(d.baseCost);
    expect(costFor(d, 5)).toBeGreaterThan(costFor(d, 4));
  });
  it('コインが足りれば買え、レベルが上がってコインが減る', () => {
    const d = def('lv_infantry');
    const r = buy(d, {}, 100)!;
    expect(r.levels.lv_infantry).toBe(1);
    expect(r.coins).toBe(100 - d.baseCost);
  });
  it('コインが足りなければ買えない', () => {
    expect(buy(def('lv_infantry'), {}, 0)).toBeNull();
  });
  it('最大レベルでは買えない', () => {
    const d = def('max_units');
    expect(canBuy(d, { max_units: d.maxLevel }, 1e12)).toBe(false);
  });
});

describe('効果', () => {
  it('レベルに応じて補正がかかる', () => {
    const m = computeModifiers(defs, { lv_tesla: 2, max_units: 3, base_hp: 1, auto_speed: 2 });
    expect(m.unitMult.tesla).toBeCloseTo(1 + def('lv_tesla').valuePerLevel * 2);
    expect(m.unitMult.infantry).toBeCloseTo(1);
    expect(m.maxUnitsBonus).toBe(3);
    expect(m.baseHpBonus).toBe(def('base_hp').valuePerLevel);
    expect(m.autoTimeMult).toBeCloseTo(Math.pow(def('auto_speed').valuePerLevel, 2));
  });
  it('効果の説明文を作れる', () => {
    expect(describeEffect(def('lv_infantry'), 2)).toContain('30%');
    expect(describeEffect(def('max_units'), 2)).toContain('2');
  });
});

describe('戦闘への反映', () => {
  it('最大ユニット数が増える', () => {
    const b = new Battle(cfg, units, enemies, createRng(1));
    b.setModifiers(computeModifiers(defs, { max_units: 2 }));
    expect(b.maxUnits).toBe(cfg.maxUnits + 2);
    for (let i = 0; i < cfg.maxUnits + 2; i++) expect(b.spawnUnit('drone', 1)).not.toBeNull();
    expect(b.spawnUnit('drone', 1)).toBeNull();
  });
  it('ユニットの強化は、出撃中の味方にも、これから出る味方にも効く', () => {
    const b = new Battle(cfg, units, enemies, createRng(1));
    const before = b.spawnUnit('infantry', 1)!;
    const baseHp = before.maxHp;
    b.setModifiers(computeModifiers(defs, { lv_infantry: 2 }));
    const mult = 1 + def('lv_infantry').valuePerLevel * 2;
    expect(before.maxHp).toBeCloseTo(baseHp * mult);
    const after = b.spawnUnit('infantry', 1)!;
    expect(after.maxHp).toBeCloseTo(baseHp * mult);
    // ほかのユニットには効かない
    expect(b.spawnUnit('tesla', 1)!.maxHp).toBeCloseTo(units.find((u) => u.id === 'tesla')!.hp);
  });
  it('拠点の装甲を上げると、最大体力と今の体力が増える', () => {
    const b = new Battle(cfg, units, enemies, createRng(1));
    b.baseHp = 50;
    b.setModifiers(computeModifiers(defs, { base_hp: 1 }));
    expect(b.maxBaseHp).toBe(cfg.baseHp + def('base_hp').valuePerLevel);
    expect(b.baseHp).toBe(50 + def('base_hp').valuePerLevel);
  });
});

describe('上限を超えたレベル', () => {
  it('古いセーブで上限を超えていても、効果は上限まで', async () => {
    const { computeModifiers } = await import('../src/systems/upgrade/upgrades');
    const def = { id: 'mu', kind: 'maxUnits' as const, name: 'x', baseCost: 1, costGrowth: 1, maxLevel: 3, valuePerLevel: 1 };
    expect(computeModifiers([def], { mu: 12 }).maxUnitsBonus).toBe(3);
  });
});
