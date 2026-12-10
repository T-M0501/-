import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  BOSS_SEVEN,
  Battle,
  JAMMED,
  bossTypeForFloor,
  enemyCountForFloor,
  rollBossReels,
  type BattleConfig,
  type BattleEvent,
  type BossConfig,
  type EnemyDef,
  type UnitDef,
} from '../src/systems/battle/battle';
import battleData from '../data/battle.json';
import bossData from '../data/bosses.json';
import enemyData from '../data/enemies.json';
import unitData from '../data/units.json';
import symbolData from '../data/symbols.json';

const cfg = battleData as BattleConfig;
const bossCfg = bossData as BossConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];

function run(b: Battle, ms: number, dt = 50): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < ms; t += dt) all.push(...b.step(dt));
  return all;
}

/** 指定の出来事が起きるまで進める */
function runUntil(b: Battle, pred: (e: BattleEvent) => boolean, limit = 600_000): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < limit; t += 50) {
    const ev = b.step(50);
    all.push(...ev);
    if (ev.some(pred)) return all;
  }
  throw new Error('起きなかった');
}

describe('データの整合性', () => {
  it('中ボスと大ボスが1体ずつ定義されている', () => {
    expect(bossCfg.bosses.filter((b) => b.type === 'mid')).toHaveLength(1);
    expect(bossCfg.bosses.filter((b) => b.type === 'big')).toHaveLength(1);
  });
  it('ボスのリールの図柄はすべて定義済み', () => {
    const ids = new Set(symbolData.symbols.map((s) => s.id));
    for (const b of bossCfg.bosses) for (const id of b.reel.otherSymbols) expect(ids.has(id)).toBe(true);
    expect(ids.has(BOSS_SEVEN)).toBe(true);
  });
});

describe('ボスの階層', () => {
  it('5階層ごとに中ボス、10階層ごとに大ボス', () => {
    expect(bossTypeForFloor(bossCfg, 4)).toBeNull();
    expect(bossTypeForFloor(bossCfg, 5)).toBe('mid');
    expect(bossTypeForFloor(bossCfg, 10)).toBe('big');
    expect(bossTypeForFloor(bossCfg, 15)).toBe('mid');
    expect(bossTypeForFloor(bossCfg, 20)).toBe('big');
  });
  it('ボスの階層では、ボス1体＋減らした雑魚が出る', () => {
    const b = new Battle(cfg, units, enemies, createRng(1), 5, bossCfg);
    expect(b.enemiesLeft).toBe(Math.round(enemyCountForFloor(cfg, 5) * bossCfg.minionRatio) + 1);
    const ev = runUntil(b, (e) => e.type === 'bossSpawn');
    const spawn = ev.find((e) => e.type === 'bossSpawn');
    expect(spawn && spawn.type === 'bossSpawn' && spawn.bossType).toBe('mid');
    expect(b.boss).not.toBeNull();
  });
  it('ボスの設定がなければ、ボスは出ない（以前と同じ）', () => {
    const b = new Battle(cfg, units, enemies, createRng(1), 5);
    expect(b.enemiesLeft).toBe(enemyCountForFloor(cfg, 5));
  });
});

describe('ボスのリール', () => {
  const def = bossCfg.bosses[0];
  it('止められた列はかならず外れ、必殺技にならない', () => {
    const rng = createRng(3);
    for (let i = 0; i < 200; i++) {
      const r = rollBossReels({ ...def, reel: { ...def.reel, sevenChance: 1 } }, 1, rng);
      expect(r.symbols[1]).toBe(JAMMED);
      expect(r.special).toBe(false);
    }
  });
  it('7が3つ揃うと必殺技', () => {
    const r = rollBossReels({ ...def, reel: { ...def.reel, sevenChance: 1 } }, -1, createRng(1));
    expect(r.symbols).toEqual([BOSS_SEVEN, BOSS_SEVEN, BOSS_SEVEN]);
    expect(r.special).toBe(true);
  });
  it('必殺技は味方全員と拠点にダメージ', () => {
    const always = { ...bossCfg, bosses: bossCfg.bosses.map((x) => ({ ...x, reel: { ...x.reel, sevenChance: 1 } })) };
    const b = new Battle(cfg, units, enemies, createRng(1), 5, always);
    runUntil(b, (e) => e.type === 'bossSpawn');
    b.spawnUnit('heavy_mech', 3);
    const hpBefore = b.baseHp;
    const ev = runUntil(b, (e) => e.type === 'bossSpecial');
    expect(ev.some((e) => e.type === 'bossSpinStart')).toBe(true);
    expect(b.baseHp).toBeLessThan(hpBefore);
  });
  it('妨害を溜めると、次の回転で1列止まる（上限あり）', () => {
    const always = { ...bossCfg, bosses: bossCfg.bosses.map((x) => ({ ...x, reel: { ...x.reel, sevenChance: 1 } })) };
    const b = new Battle(cfg, units, enemies, createRng(1), 5, always);
    expect(b.jamBoss(1)).toBe(1); // ボスが出る前は、出てきたときのために取っておく
    runUntil(b, (e) => e.type === 'bossSpawn');
    expect(b.boss!.boss!.jams).toBe(1);
    expect(b.jamBoss(10)).toBe(bossCfg.maxJams - 1);
    const ev = runUntil(b, (e) => e.type === 'bossSpinResult');
    const r = ev.find((e) => e.type === 'bossSpinResult');
    expect(r && r.type === 'bossSpinResult' && r.jammed).toBe(true);
    expect(r && r.type === 'bossSpinResult' && r.special).toBe(false);
    expect(b.boss!.boss!.jams).toBe(bossCfg.maxJams - 1);
  });
});

describe('ボスに負けたとき', () => {
  it('1つ前の階層に戻って周回し、クリアしても同じ階層をくり返す', () => {
    const b = new Battle(cfg, units, enemies, createRng(2), 5, bossCfg);
    const ev = runUntil(b, (e) => e.type === 'defeat');
    const d = ev.find((e) => e.type === 'defeat');
    expect(d && d.type === 'defeat' && d.bossFailed).toBe(true);
    runUntil(b, (e) => e.type === 'farming');
    expect(b.floor).toBe(4);
    expect(b.farming).toBe(true);
    // 強い味方を置いて、周回の階層をクリアさせる
    for (let i = 0; i < 8; i++) b.spawnUnit('spider_tank', 3);
    runUntil(b, (e) => e.type === 'floorClear');
    run(b, cfg.floor.clearDelayMs + 100);
    expect(b.floor).toBe(4);
  });
  it('「ボスに再挑戦」で、ボスの階層に戻る', () => {
    const b = new Battle(cfg, units, enemies, createRng(2), 5, bossCfg);
    runUntil(b, (e) => e.type === 'farming');
    expect(b.retryBoss()).toBe(true);
    expect(b.floor).toBe(5);
    expect(b.farming).toBe(false);
    expect(b.retryBoss()).toBe(false);
  });
  it('ふつうの階層で負けたときは、周回にならない', () => {
    const b = new Battle(cfg, units, enemies, createRng(2), 3, bossCfg);
    const ev = runUntil(b, (e) => e.type === 'defeat');
    const d = ev.find((e) => e.type === 'defeat');
    expect(d && d.type === 'defeat' && d.bossFailed).toBe(false);
    run(b, cfg.floor.defeatDelayMs + 100);
    expect(b.floor).toBe(3);
    expect(b.farming).toBe(false);
  });
});
