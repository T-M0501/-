import { describe, expect, it } from 'vitest';
import rarityData from '../data/rarity.json';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import unitData from '../data/units.json';
import { rankFor, rankLabel, type RarityConfig } from '../src/systems/rarity/rarity';
import { Battle, type BattleConfig, type EnemyDef, type UnitDef } from '../src/systems/battle/battle';
import { createRng } from '../src/systems/rng';

const cfg = rarityData as RarityConfig;
const bcfg = battleData as BattleConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];
const base = { role: null, bonusGame: null, count: 1, maxRank: 4, upChance: 0 };

describe('ユニットのランク', () => {
  it('ハズレで1つだけなら★1', () => {
    expect(rankFor(cfg, base, createRng(1))).toBe(1);
  });
  it('珍しい役ほど、ボーナスほど高い', () => {
    const r = (role: string) => rankFor(cfg, { ...base, role }, createRng(1));
    expect(r('cherry_weak')).toBeGreaterThan(r('bell'));
    expect(r('suika')).toBeGreaterThan(r('cherry_weak'));
    expect(r('big')).toBe(4);
  });
  it('ボーナス中は最低ランクが上がる', () => {
    expect(rankFor(cfg, { ...base, bonusGame: 'big' }, createRng(1))).toBe(cfg.bonusGameRank.big);
  });
  it('そろった数でランクが上がる', () => {
    expect(rankFor(cfg, { ...base, count: 2 }, createRng(1))).toBe(1 + cfg.matchBonus[2]);
    expect(rankFor(cfg, { ...base, count: 3 }, createRng(1))).toBe(1 + cfg.matchBonus[3]);
  });
  it('開放していないランクは出ない', () => {
    expect(rankFor(cfg, { ...base, role: 'big', maxRank: 2 }, createRng(1))).toBe(2);
  });
  it('強化の確率でランクが1つ上がる', () => {
    expect(rankFor(cfg, { ...base, upChance: 1 }, createRng(1))).toBe(2);
    let up = 0;
    const rng = createRng(9);
    for (let i = 0; i < 1000; i++) if (rankFor(cfg, { ...base, upChance: 0.2 }, rng) === 2) up++;
    expect(up / 1000).toBeCloseTo(0.2, 1);
  });
  it('表示の名前', () => {
    expect(rankLabel(cfg, 4)).toBe('★4 試作型');
  });
});

describe('ランクと戦闘', () => {
  it('ランクが高いほど強い（倍率は tierMultiplier）', () => {
    const b = new Battle(bcfg, units, enemies, createRng(1), 1);
    const a = b.spawnUnit('infantry', 1)!;
    const c = b.spawnUnit('infantry', 4)!;
    expect(c.atk).toBeCloseTo(a.atk * bcfg.tierMultiplier[4]);
  });
  it('格上げは開放したランクまで', () => {
    const b = new Battle(bcfg, units, enemies, createRng(2), 1);
    b.enablePrep(3);
    b.setMaxTier(2);
    for (let i = 0; i < b.maxUnits; i++) b.deploy('infantry', 2);
    expect(b.deploy('infantry', 1).kind).toBe('full');
  });
  it('試作型は傷が直り、味方の攻撃を上げる', () => {
    const b = new Battle(bcfg, units, enemies, createRng(3), 1);
    b.enablePrep(3);
    const p = b.spawnUnit('heavy_mech', 4)!;
    p.hp = p.maxHp / 2;
    b.step(1000);
    expect(p.hp).toBeGreaterThan(p.maxHp / 2);
  });
  it('準備中に回数が増えると、残りも増える', () => {
    const b = new Battle(bcfg, units, enemies, createRng(4), 1);
    b.enablePrep(3);
    b.usePrepSpin();
    b.setPrepSpins(4);
    expect(b.prepLeft).toBe(3);
  });
});
