import { describe, expect, it } from 'vitest';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import presentationData from '../data/presentations.json';
import unitData from '../data/units.json';
import { Battle, type BattleConfig, type BattleEvent, type EnemyDef, type UnitDef } from '../src/systems/battle/battle';
import { createRng } from '../src/systems/rng';
import { pickEffect, situationOf, SITUATIONS, type PresentationConfig } from '../src/systems/slot/presentation';

const cfg = battleData as BattleConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];
const pres = presentationData as unknown as PresentationConfig;

function run(b: Battle, ms: number, dt = 50): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < ms; t += dt) all.push(...b.step(dt));
  return all;
}

/** 開始の待ち時間を過ぎ、敵が何体か出たところまで進めた戦闘 */
function fighting(seed = 1): Battle {
  const b = new Battle(cfg, units, enemies, createRng(seed));
  run(b, cfg.floor.startDelayMs + cfg.floor.spawnIntervalMs * 3);
  return b;
}

describe('演出が起こす事件', () => {
  it('落雷：敵全員に最大体力の割合でダメージ', () => {
    const b = fighting();
    const foes = b.fighters.filter((f) => f.side === 'enemy');
    expect(foes.length).toBeGreaterThan(0);
    const before = foes.map((f) => f.hp);
    expect(b.strikeEnemies(0.35, 0.05)).toBe(foes.length);
    foes.forEach((f, i) => expect(f.hp).toBeCloseTo(before[i] - f.maxHp * 0.35));
    expect(b.step(1)).toContainEqual(expect.objectContaining({ type: 'strike' }));
  });

  it('回復：兵と拠点が回復し、最大値を超えない', () => {
    const b = fighting();
    b.spawnUnit('infantry', 1);
    const ally = b.fighters.find((f) => f.side === 'ally')!;
    ally.hp = 1;
    b.baseHp = 10;
    b.heal(0.5, 0.05);
    expect(ally.hp).toBeCloseTo(1 + ally.maxHp * 0.5);
    expect(b.baseHp).toBeCloseTo(10 + b.maxBaseHp * 0.05);
    b.heal(5, 5);
    expect(ally.hp).toBe(ally.maxHp);
    expect(b.baseHp).toBe(b.maxBaseHp);
  });

  it('定刻警報：この階層の敵が増える', () => {
    const b = fighting();
    const left = b.enemiesLeft;
    expect(b.reinforceEnemies(3)).toBe(3);
    expect(b.enemiesLeft).toBe(left + 3);
  });

  it('援軍：満員でも1体だけ上限を超えて出撃できる', () => {
    const b = fighting();
    for (let i = 0; i < b.maxUnits; i++) b.spawnUnit('drone', 1);
    expect(b.spawnUnit('drone', 1)).toBeNull();
    expect(b.spawnReinforcement('heavy_mech', 3)).not.toBeNull();
    expect(b.spawnReinforcement('heavy_mech', 3)).toBeNull();
  });
});

describe('ガラクタの防壁', () => {
  const per = cfg.junkWall.junkPerWall;

  it('決まった数のガラクタが溜まると防壁を積み、余りは残る', () => {
    const b = fighting();
    expect(b.addJunk(per - 1)).toBe(0);
    expect(b.wall).toBeNull();
    expect(b.addJunk(2)).toBe(1);
    expect(b.wall).not.toBeNull();
    expect(b.junk).toBe(1);
  });

  it('防壁は兵の数に入らず、敵は防壁を越えられない', () => {
    const b = fighting();
    b.addJunk(per);
    const wall = b.wall!;
    expect(b.allyCount).toBe(0);
    // 防壁を積んだ時点ですでに防壁より下にいた敵は対象外
    const below = new Set(b.fighters.filter((f) => f.side === 'enemy' && f.y >= wall.y).map((f) => f.id));
    let crossed = false;
    const hp0 = wall.hp;
    for (let t = 0; t < 20000 && b.wall; t += 50) {
      b.step(50);
      if (b.fighters.some((f) => f.side === 'enemy' && !below.has(f.id) && f.y > wall.y)) crossed = true;
    }
    expect(crossed).toBe(false);
    expect(wall.hp).toBeLessThan(hp0);
  });

  it('防壁があるときにもう一度積むと、修理して厚くなる（上限あり）', () => {
    const b = fighting();
    b.addJunk(per);
    const w = b.wall!;
    const one = w.maxHp;
    w.hp = one / 2;
    b.addJunk(per);
    expect(b.wall).toBe(w);
    expect(w.maxHp).toBeCloseTo(one * 2);
    expect(w.hp).toBeCloseTo(one * 1.5);
    b.addJunk(per * 5);
    expect(w.maxHp).toBeCloseTo(one * cfg.junkWall.maxHpStack);
  });
});

describe('演出の抽選', () => {
  const res = (lines: number, wildLines = 0, jackpot: string | null = null) => ({
    lineWins: Array.from({ length: lines }, (_, i) => ({ line: i, symbol: 'gun' })),
    wildLines,
    jackpot,
  });

  it('状況：大当たり・7の線 > 2本以上 > 1本 > 揃わず', () => {
    expect(situationOf(res(8, 0, 'gun'))).toBe('bonus');
    expect(situationOf(res(1, 1))).toBe('bonus');
    expect(situationOf(res(2))).toBe('rare');
    expect(situationOf(res(1))).toBe('small');
    expect(situationOf(res(0))).toBe('hazure');
  });

  it('データ：確率は0〜1で、起きうる状況には選ばれうる演出がある', () => {
    for (const s of SITUATIONS) {
      expect(pres.fireChance[s]).toBeGreaterThanOrEqual(0);
      expect(pres.fireChance[s]).toBeLessThanOrEqual(1);
      if (pres.fireChance[s] > 0) expect(pres.effects.some((e) => e.weights[s] > 0)).toBe(true);
    }
  });

  it('良い出目ほど演出が起きやすい', () => {
    const count = (s: 'hazure' | 'rare') => {
      const rng = createRng(3);
      let n = 0;
      for (let i = 0; i < 20000; i++) if (pickEffect(pres, s, rng)) n++;
      return n;
    };
    expect(count('rare')).toBeGreaterThan(count('hazure') * 3);
  });
});
