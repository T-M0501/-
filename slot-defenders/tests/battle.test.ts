import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  Battle,
  enemyCountForFloor,
  floorScale,
  pickEnemy,
  type BattleConfig,
  type BattleEvent,
  type EnemyDef,
  type UnitDef,
} from '../src/systems/battle/battle';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import unitData from '../data/units.json';
import symbolData from '../data/symbols.json';

const cfg = battleData as BattleConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];

/** 時間を進めて、出たイベントをすべて返す */
function run(b: Battle, ms: number, dt = 50): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < ms; t += dt) all.push(...b.step(dt));
  return all;
}

describe('データの整合性', () => {
  it('図柄のユニットはすべて戦闘の数値を持つ', () => {
    for (const s of symbolData.symbols) {
      if (s.role !== 'unit') continue;
      const u = units.find((x) => x.id === s.unit);
      expect(u).toBeDefined();
      expect(u!.hp).toBeGreaterThan(0);
    }
  });
  it('階層1に出る敵がいる', () => {
    expect(enemies.some((e) => e.fromFloor <= 1)).toBe(true);
  });
});

describe('階層', () => {
  it('敵の数は階層とともに増え、上限で止まる', () => {
    expect(enemyCountForFloor(cfg, 1)).toBe(cfg.floor.enemyCountBase);
    expect(enemyCountForFloor(cfg, 2)).toBe(cfg.floor.enemyCountBase + cfg.floor.enemyCountPerFloor);
    expect(enemyCountForFloor(cfg, 9999)).toBe(cfg.floor.enemyCountMax);
  });
  it('階層が上がると敵が強くなる', () => {
    expect(floorScale(cfg, 1)).toEqual({ hp: 1, atk: 1, coins: 1 });
    expect(floorScale(cfg, 5).hp).toBeGreaterThan(1);
  });
  it('fromFloor より前の階層には、その敵は出ない', () => {
    const rng = createRng(1);
    for (let i = 0; i < 200; i++) expect(pickEnemy(enemies, 1, rng).id).not.toBe('raider');
  });
});

describe('戦闘', () => {
  it('最大ユニット数を超えて出撃できない', () => {
    const b = new Battle(cfg, units, enemies, createRng(1));
    for (let i = 0; i < cfg.maxUnits; i++) expect(b.spawnUnit('infantry', 1)).not.toBeNull();
    expect(b.spawnUnit('infantry', 1)).toBeNull();
    expect(b.allyCount).toBe(cfg.maxUnits);
  });

  it('tier が高いほど体力が多い', () => {
    const b = new Battle(cfg, units, enemies, createRng(1));
    const a = b.spawnUnit('heavy_mech', 1)!;
    const c = b.spawnUnit('heavy_mech', 3)!;
    expect(c.maxHp).toBeCloseTo(a.maxHp * cfg.tierMultiplier[3]);
  });

  it('味方がいないと敵は拠点に着き、拠点の体力が減り、やがて敗北する', () => {
    const b = new Battle(cfg, units, enemies, createRng(2));
    const events = run(b, 120_000);
    expect(events.some((e) => e.type === 'baseHit')).toBe(true);
    expect(events.some((e) => e.type === 'defeat')).toBe(true);
  });

  it('敗北すると戦場が片付き、拠点の体力が戻って同じ階層をやり直す', () => {
    const b = new Battle(cfg, units, enemies, createRng(2));
    let events: BattleEvent[] = [];
    for (let t = 0; t < 200_000 && !events.some((e) => e.type === 'defeat'); t += 50) events = b.step(50);
    expect(b.state).toBe('defeated');
    expect(b.fighters).toHaveLength(0);
    run(b, cfg.floor.defeatDelayMs + 100);
    expect(b.baseHp).toBe(cfg.baseHp);
    expect(b.floor).toBe(1);
  });

  it('十分な味方がいれば階層をクリアし、敵を倒すとコインが出て、次の階層へ進む', () => {
    const b = new Battle(cfg, units, enemies, createRng(3));
    for (let i = 0; i < 4; i++) b.spawnUnit('spider_tank', 3);
    for (let i = 0; i < 4; i++) b.spawnUnit('heavy_mech', 3);
    const events = run(b, 60_000);
    const coins = events.filter((e) => e.type === 'death' && e.side === 'enemy').reduce((s, e) => s + (e.type === 'death' ? e.coins : 0), 0);
    expect(coins).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'floorClear' && e.floor === 1)).toBe(true);
    expect(b.floor).toBeGreaterThanOrEqual(2);
  });

  it('同じシードと操作なら同じ結果になる', () => {
    const play = () => {
      const b = new Battle(cfg, units, enemies, createRng(7));
      b.spawnUnit('infantry', 2);
      b.spawnUnit('tesla', 1);
      run(b, 30_000);
      return { floor: b.floor, base: b.baseHp, n: b.fighters.length };
    };
    expect(play()).toEqual(play());
  });
});

describe('重なり防止', () => {
  it('同じ位置に出た味方は、時間がたつと離れる', () => {
    const b = new Battle(cfg, units, enemies, createRng(5));
    const a = b.spawnUnit('infantry', 1)!;
    const c = b.spawnUnit('infantry', 1)!;
    c.x = a.x;
    c.y = a.y;
    run(b, 500);
    expect(Math.hypot(a.x - c.x, a.y - c.y)).toBeGreaterThan(cfg.minSpacing * 0.9);
  });
});
