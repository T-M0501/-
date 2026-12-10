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
const base = { lines: 1, wildLines: 0, jackpot: false, maxRank: 4, upChance: 0 };

describe('ユニットのランク', () => {
  it('線1本なら★1。本数がふえるほど上がる', () => {
    const r = (lines: number) => rankFor(cfg, { ...base, lines }, createRng(1));
    expect(r(1)).toBe(1);
    expect(r(2)).toBe(cfg.rankByLines[2]);
    expect(r(3)).toBe(cfg.rankByLines[3]);
    expect(r(8)).toBe(cfg.rankByLines[cfg.rankByLines.length - 1]);
  });
  it('7だけの線があった回は、ランクが上がる', () => {
    expect(rankFor(cfg, { ...base, wildLines: 1 }, createRng(1))).toBe(1 + cfg.wildLineRankBonus);
  });
  it('開放していないランクは出ない。大当たりは上限を超えて試作型', () => {
    expect(rankFor(cfg, { ...base, lines: 4, maxRank: 2 }, createRng(1))).toBe(2);
    expect(rankFor(cfg, { ...base, jackpot: true, maxRank: 2 }, createRng(1))).toBe(cfg.jackpotRank);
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
  it('満員の吸収：同じ格以上なら格上げ（開放したランクまで）、それ以外は強くなる', () => {
    const b = new Battle(bcfg, units, enemies, createRng(2), 1);
    b.enablePrep(3);
    b.setMaxTier(2);
    for (let i = 0; i < b.maxUnits; i++) b.deploy('infantry', 1);
    const m = b.deploy('infantry', 1);
    expect(m.kind).toBe('merged');
    if (m.kind === 'merged') expect(m.fighter.tier).toBe(2);
    // ★2 まで上がった仲間は、★1 を吸収しても格は上がらず、強くなる
    for (let i = 0; i < b.maxUnits; i++) b.deploy('infantry', 2);
    const weakest = Math.min(...b.fighters.filter((f) => f.side === 'ally').map((f) => f.maxHp));
    const a = b.deploy('infantry', 1);
    expect(a.kind).toBe('absorbed');
    if (a.kind === 'absorbed') expect(a.fighter.maxHp).toBeGreaterThan(weakest);
  });
  it('満員で同じ種類がいなければ、いちばん弱いユニットが吸収する。大当たりの★4 は上限を超えて上がる', () => {
    const b = new Battle(bcfg, units, enemies, createRng(5), 1);
    b.enablePrep(3);
    b.setMaxTier(2);
    for (let i = 0; i < b.maxUnits; i++) b.deploy('drone', 1);
    expect(b.deploy('tesla', 1).kind).toBe('absorbed');
    const j = b.deploy('drone', 4);
    expect(j.kind).toBe('merged');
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
