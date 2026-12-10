import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  Battle,
  enemyCountForFloor,
  floorScale,
  groupSizeForFloor,
  pickEnemy,
  type BattleConfig,
  type BossConfig,
  type BattleEvent,
  type EnemyDef,
  type UnitDef,
} from '../src/systems/battle/battle';
import battleData from '../data/battle.json';
import enemyData from '../data/enemies.json';
import unitData from '../data/units.json';
import bossData from '../data/bosses.json';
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
    // 1階層あたりの増え方は小数でもよい（切り捨てて数える）
    expect(enemyCountForFloor(cfg, 3)).toBe(Math.floor(cfg.floor.enemyCountBase + cfg.floor.enemyCountPerFloor * 2));
    expect(enemyCountForFloor(cfg, 5)).toBeGreaterThan(enemyCountForFloor(cfg, 1));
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

describe('毎階層の準備', () => {
  it('準備の回数を使い切るまで敵は出ず、使い切ると戦闘が始まる', () => {
    const b = new Battle(cfg, units, enemies, createRng(3), 1);
    b.enablePrep(3);
    expect(b.inPrep).toBe(true);
    run(b, 20000);
    expect(b.fighters.some((f) => f.side === 'enemy')).toBe(false);
    expect(b.usePrepSpin()).toBe(2);
    expect(b.usePrepSpin()).toBe(1);
    expect(b.usePrepSpin()).toBe(0);
    // 使い切っても、出撃するまでは準備のまま
    expect(b.inPrep).toBe(true);
    expect(b.startBattle()).toBe(true);
    expect(b.inPrep).toBe(false);
    run(b, cfg.floor.startDelayMs + 3000);
    expect(b.fighters.some((f) => f.side === 'enemy')).toBe(true);
  });
  it('残りの回数があっても、出撃すれば戦闘が始まる（残りは消える）', () => {
    const b = new Battle(cfg, units, enemies, createRng(8), 1);
    b.enablePrep(6);
    b.usePrepSpin();
    expect(b.startBattle()).toBe(true);
    expect(b.prepLeft).toBe(0);
    expect(b.startBattle()).toBe(false);
  });
  it('次の階層へユニットは持ち越し、傷は治る（防壁も残る）', () => {
    const b = new Battle(cfg, units, enemies, createRng(4), 1);
    b.enablePrep(1);
    const r = b.deploy('spider_tank', 3);
    b.addJunk(cfg.junkWall.junkPerWall);
    if (r.kind === 'spawned') r.fighter.hp = 1;
    b.startFloor(2);
    expect(b.inPrep).toBe(true);
    expect(b.allyCount).toBe(1);
    const f = b.fighters.find((x) => x.side === 'ally' && !x.wall)!;
    expect(f.hp).toBe(f.maxHp);
    expect(b.wall).not.toBeNull();
  });
  it('残ったユニットは書き出して戻せる（吸収の倍率も）', () => {
    const b = new Battle(cfg, units, enemies, createRng(4), 1);
    b.enablePrep(3);
    for (let i = 0; i < b.maxUnits; i++) b.deploy('drone', 1);
    b.deploy('tesla', 1);
    const saved = b.exportAllies();
    expect(saved.some((a) => a.boost > 1)).toBe(true);
    const c = new Battle(cfg, units, enemies, createRng(5), 1);
    c.restoreAllies(saved);
    expect(c.exportAllies()).toEqual(saved);
  });
  it('ボスの階層の準備中に止めた列は、ボスが出たときに効く', () => {
    const b = new Battle(cfg, units, enemies, createRng(4), 5, bossData as unknown as BossConfig);
    b.enablePrep(3);
    expect(b.jamBoss(2)).toBe(2);
    b.startBattle();
    let jams = -1;
    for (let t = 0; t < 120000 && jams < 0; t += 50) {
      b.step(50);
      if (b.boss?.boss) jams = b.boss.boss.jams;
    }
    expect(jams).toBe(2);
  });
  it('満員なら、同じ種類でいちばん格の低い兵を格上げする', () => {
    const b = new Battle(cfg, units, enemies, createRng(5), 1);
    b.enablePrep(3);
    const first = b.deploy('infantry', 1);
    for (let i = 1; i < b.maxUnits; i++) b.deploy('drone', 1);
    expect(b.allyCount).toBe(b.maxUnits);
    const before = first.kind === 'spawned' ? first.fighter.atk : 0;
    const r = b.deploy('infantry', 1);
    expect(r.kind).toBe('merged');
    if (r.kind === 'merged') {
      expect(r.fighter.tier).toBe(2);
      expect(r.fighter.atk).toBeGreaterThanOrEqual(before);
      expect(r.fighter.hp).toBe(r.fighter.maxHp);
    }
    expect(b.allyCount).toBe(b.maxUnits);
    // 同じ種類がいなければ、いちばん弱いユニットが吸収する（無駄にならない）
    expect(b.deploy('heavy_mech', 1).kind).toBe('absorbed');
  });
  it('戦闘中、味方は待機線より前へ進む', () => {
    const b = new Battle(cfg, units, enemies, createRng(6), 1);
    b.enablePrep(1);
    const r = b.deploy('heavy_mech', 1);
    run(b, 8000);
    const f = r.kind === 'spawned' ? r.fighter : null;
    expect(f).not.toBeNull();
    const waiting = f!.y;
    b.startBattle();
    run(b, cfg.floor.startDelayMs + 2000);
    expect(f!.y).toBeLessThan(waiting);
  });
});

describe('立ち位置（前衛・中衛・後衛）', () => {
  const noDeployRoll = cfg;
  it('後衛は前衛より前に出ない', () => {
    const b = new Battle(noDeployRoll, units, enemies, createRng(2), 1);
    b.deploy('heavy_mech', 1);
    b.deploy('spider_tank', 1);
    for (let t = 0; t < 20000; t += 50) {
      b.step(50);
      const front = b.fighters.find((f) => f.side === 'ally' && f.kind === 'heavy_mech' && f.hp > 0);
      const back = b.fighters.find((f) => f.side === 'ally' && f.kind === 'spider_tank' && f.hp > 0);
      if (!front || !back) break;
      // 1歩ぶんの遅れは許す
      expect(back.y).toBeGreaterThanOrEqual(Math.min(cfg.field.baseY, front.y + cfg.formation!.back) - back.speed * 0.05 - 1);
    }
  });
  it('射程の長いユニットは、敵に近づかれると下がる', () => {
    const b = new Battle(noDeployRoll, units, enemies, createRng(3), 1);
    const tank = (b.deploy('spider_tank', 1) as { fighter: { y: number; x: number } }).fighter;
    const foe = (b.deploy('heavy_mech', 1) as { fighter: { side: string; y: number; x: number } }).fighter;
    tank.y = 300;
    foe.side = 'enemy';
    foe.x = tank.x;
    foe.y = 260; // 射程230の6割（138）より近い
    const before = tank.y;
    b.step(100);
    expect(tank.y).toBeGreaterThan(before);
  });
});

describe('戦闘中の回転で出る技', () => {
  /** 敵が数体出たところまで進める（準備なし） */
  function withEnemies(seed = 3): Battle {
    const b = new Battle(cfg, units, enemies, createRng(seed));
    for (let t = 0; t < 60_000 && b.fighters.filter((f) => f.side === 'enemy').length < 3; t += 50) b.step(50);
    return b;
  }
  const foes = (b: Battle) => b.fighters.filter((f) => f.side === 'enemy');

  it('どのユニットにも技がある', () => {
    for (const u of units) expect(u.skill, u.id).toBeTruthy();
  });

  it('準備中は技が出ない', () => {
    const b = new Battle({ ...cfg, prep: { spins: 3 } }, units, enemies, createRng(1));
    b.enablePrep(3);
    expect(b.inPrep).toBe(true);
    expect(b.castSkill('infantry', 1)).toBe(0);
  });

  it('一斉射撃は拠点に近い敵から targets 体に当たり、威力は味方の攻撃の合計 × mult', () => {
    const b = withEnemies();
    const ally = b.spawnUnit('infantry', 1)!;
    const def = units.find((u) => u.id === 'infantry')!.skill!;
    const list = foes(b).sort((a, c) => c.y - a.y);
    const before = list.map((f) => f.hp);
    b.step(0);
    const hit = b.castSkill('infantry', 1);
    expect(hit).toBe(Math.min(def.targets!, list.length));
    expect(before[0] - list[0].hp).toBeCloseTo(ally.atk * def.mult);
    const ev = b.step(0).find((e) => e.type === 'skill');
    expect(ev).toMatchObject({ type: 'skill', kind: 'infantry', name: def.name });
  });

  it('線が多いほど強い。味方がいなければ拠点から弱く撃つ', () => {
    const b = withEnemies();
    const f = foes(b).sort((a, c) => c.y - a.y)[0];
    f.hp = 1e9;
    const def = units.find((u) => u.id === 'infantry')!;
    b.castSkill('infantry', 1);
    const one = 1e9 - f.hp;
    expect(one).toBeCloseTo(def.atk * cfg.skills!.absentMult * def.skill!.mult);
    f.hp = 1e9;
    b.castSkill('infantry', 3);
    expect(1e9 - f.hp).toBeCloseTo(one * (1 + cfg.skills!.linesBonus * 2));
  });

  it('掃射は敵全員に当たる', () => {
    const b = withEnemies();
    expect(b.castSkill('drone', 1)).toBe(foes(b).length);
  });

  it('7の線：しばらく味方の攻撃が上がり、時間がたつと戻る', () => {
    const b = withEnemies();
    const f = foes(b)[0];
    f.hp = 1e9;
    b.castSkill('infantry', 1);
    const normal = 1e9 - f.hp;
    b.rally(1);
    expect(b.rallyMs).toBe(cfg.skills!.rally.durationMs);
    f.hp = 1e9;
    b.castSkill('infantry', 1);
    expect(1e9 - f.hp).toBeCloseTo(normal);
    // 味方がいれば上がる
    const ally = b.spawnUnit('infantry', 1)!;
    f.hp = 1e9;
    b.castSkill('infantry', 1);
    expect(1e9 - f.hp).toBeCloseTo(ally.atk * (1 + cfg.skills!.rally.atkBonus) * units[0].skill!.mult);
    b.step(cfg.skills!.rally.durationMs + 10);
    expect(b.rallyMs).toBe(0);
  });
});

describe('敵の群れ', () => {
  it('深い階層ほど、まとまって出てくる（上限あり）', () => {
    const f = cfg.floor;
    expect(groupSizeForFloor(cfg, 1)).toBe(f.groupBase);
    expect(groupSizeForFloor(cfg, 1 + f.groupEvery!)).toBe(f.groupBase! + 1);
    expect(groupSizeForFloor(cfg, 999)).toBe(f.groupMax);
  });
  it('1度に群れの数だけ出る', () => {
    const b = new Battle(cfg, units, enemies, createRng(5));
    const ev = run(b, cfg.floor.startDelayMs + 100);
    expect(ev.filter((e) => e.type === 'spawn' && e.fighter.side === 'enemy')).toHaveLength(groupSizeForFloor(cfg, 1));
  });
});
