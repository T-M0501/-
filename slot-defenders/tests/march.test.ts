import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import { March, enemyScale, groupSizeAt, nextBossAt, relayMoveCost, type MarchConfig } from '../src/systems/battle/march';
import type { BattleEvent, BossDef, EnemyDef, UnitDef } from '../src/systems/battle/battle';
import marchData from '../data/march.json';
import enemyData from '../data/enemies.json';
import unitData from '../data/units.json';
import bossData from '../data/bosses.json';

const cfg = marchData as MarchConfig;
const units = unitData.units as UnitDef[];
const enemies = enemyData.enemies as EnemyDef[];
const bosses = bossData.bosses as unknown as BossDef[];

function make(seed = 1, startM = 0, c: MarchConfig = cfg): March {
  return new March(c, units, enemies, bosses, createRng(seed), startM);
}
function run(m: March, ms: number, dt = 50): BattleEvent[] {
  const out: BattleEvent[] = [];
  for (let t = 0; t < ms; t += dt) out.push(...m.step(dt));
  return out;
}

describe('距離の計算', () => {
  it('敵は100mごとに強くなる', () => {
    expect(enemyScale(cfg, 0).hp).toBe(1);
    expect(enemyScale(cfg, 100).hp).toBeCloseTo(1 + cfg.enemies.hpGrowthPer100m);
    expect(enemyScale(cfg, 200).atk).toBeCloseTo(Math.pow(1 + cfg.enemies.atkGrowthPer100m, 2));
  });
  it('群れは深いほど大きい（上限あり）', () => {
    expect(groupSizeAt(cfg, 0)).toBe(cfg.enemies.groupBase);
    expect(groupSizeAt(cfg, 100)).toBe(cfg.enemies.groupBase + cfg.enemies.groupPer100m);
    expect(groupSizeAt(cfg, 1e6)).toBe(cfg.enemies.groupMax);
  });
  it('ボスは決まった距離ごと。大ボスが優先', () => {
    expect(nextBossAt(cfg, 0)).toEqual({ m: cfg.boss.midEveryM, type: 'mid' });
    expect(nextBossAt(cfg, cfg.boss.bigEveryM - 1)).toEqual({ m: cfg.boss.bigEveryM, type: 'big' });
    expect(nextBossAt(cfg, cfg.boss.midEveryM)).toEqual({ m: cfg.boss.midEveryM * 2, type: 'mid' });
  });
  it('中継の釜を動かす値段は、深いほど高い', () => {
    expect(relayMoveCost(cfg, 0)).toBe(cfg.relay.moveCost.base);
    expect(relayMoveCost(cfg, 300)).toBeGreaterThan(relayMoveCost(cfg, 100));
  });
});

describe('行軍', () => {
  it('ユニットは中継の釜の位置に出て、最大数を超えない', () => {
    const m = make();
    for (let i = 0; i < cfg.maxUnits; i++) expect(m.summon('infantry', 1)).not.toBeNull();
    expect(m.summon('infantry', 1)).toBeNull();
    expect(m.fighters.every((f) => m.pos(f) === m.relayPos)).toBe(true);
  });

  it('ユニットは前へ進み、距離がのびる。敵は前方に群れで置かれる', () => {
    const m = make(2);
    m.summon('heavy_mech', 4);
    m.summon('spider_tank', 4);
    const ev = run(m, 20_000);
    expect(m.distance).toBeGreaterThan(5);
    expect(ev.some((e) => e.type === 'spawn' && e.fighter.side === 'enemy')).toBe(true);
    expect(ev.some((e) => e.type === 'attack' && e.side === 'ally')).toBe(true);
  });

  it('敵は道で待ちかまえる。味方が近づくまで、中継の釜へは来ない', () => {
    const m = make(3);
    const ev = run(m, 60_000);
    expect(ev.some((e) => e.type === 'spawn')).toBe(true);
    expect(ev.some((e) => e.type === 'baseHit')).toBe(false);
    expect(m.relayHp).toBe(m.maxRelayHp);
    // 最初の群れは中継の釜から離れている
    const nearest = Math.min(...m.fighters.filter((f) => f.side === 'enemy').map((f) => m.pos(f)));
    expect(nearest - m.relayPos).toBeGreaterThan(300);
  });

  it('起きた敵は、味方がいなくなると中継の釜を壊して敗北させる', () => {
    const m = make(3);
    m.reinforceEnemies(6); // 押し寄せる敵は最初から起きている
    const ev = run(m, 240_000);
    expect(ev.some((e) => e.type === 'baseHit')).toBe(true);
    expect(m.state).toBe('defeated');
    expect(ev.some((e) => e.type === 'defeat')).toBe(true);
  });

  it('中継の釜は前線の少し後ろへ動かせる。前に行けなければ動かない', () => {
    const m = make(4);
    expect(m.moveRelay()).toBe(false);
    const f = m.summon('drone', 1)!;
    m.fighters.forEach((x) => (x.y = cfg.field.baseY - 1000));
    expect(m.relayTarget()).toBeCloseTo(1000 - cfg.relay.gapPx);
    expect(m.moveRelay()).toBe(true);
    expect(m.relayPos).toBeCloseTo(1000 - cfg.relay.gapPx);
    // 新しいユニットはそこに出る
    const g = m.summon('drone', 1)!;
    expect(m.pos(g)).toBeCloseTo(m.relayPos);
    expect(f).toBeTruthy();
  });

  it('ボスの手前でボスが出て、倒すまで先へ行けない。倒すと次のボスへ', () => {
    const start = cfg.boss.midEveryM - 50;
    const m = make(5, start);
    const ally = m.summon('heavy_mech', 4)!;
    ally.hp = ally.maxHp = 1e9;
    ally.atk = 0;
    const ev = run(m, 60_000);
    expect(ev.some((e) => e.type === 'bossSpawn')).toBe(true);
    expect(m.distance).toBeLessThan(cfg.boss.midEveryM);
    const boss = m.boss!;
    boss.hp = 0;
    const ev2 = run(m, 100);
    expect(ev2.some((e) => e.type === 'bossDown')).toBe(true);
    expect(m.nextBoss.m).toBe(cfg.boss.midEveryM * 2);
    expect(m.midKills).toBe(1);
  });

  it('歯車はボスがいなければ次のボスに取っておく（上限あり）', () => {
    const m = make();
    expect(m.jamBoss(2)).toBe(2);
    expect(m.jamBoss(5)).toBe(cfg.boss.maxJams - 2);
    expect(m.reservedJams).toBe(cfg.boss.maxJams);
  });

  it('ガラクタで中継の釜が直る', () => {
    const m = make();
    m.relayHp = 50;
    m.repair(2);
    expect(m.relayHp).toBeCloseTo(50 + m.maxRelayHp * cfg.relay.repairPerJunk * 2);
  });

  it('技は前線に近い敵に当たる。7の線で攻撃が上がる', () => {
    const m = make(6);
    m.summon('infantry', 1);
    for (let t = 0; t < 60_000 && m.fighters.filter((f) => f.side === 'enemy').length < 2; t += 50) m.step(50);
    expect(m.castSkill('infantry', 1)).toBeGreaterThan(0);
    m.rally(1);
    expect(m.rallyMs).toBe(cfg.skills!.rally.durationMs);
  });

  it('その種類のユニットがいなければ技は出ない。撃たれた敵は起きて向かってくる', () => {
    const m = make(6);
    run(m, 1000);
    expect(m.canCast('drone')).toBe(false);
    expect(m.castSkill('drone', 1)).toBe(0);
    m.summon('drone', 1);
    expect(m.canCast('drone')).toBe(true);
    run(m, 1500); // 少し前へ出る
    const hit = m.castSkill('drone', 1);
    expect(hit).toBeGreaterThan(0);
    // 撃たれた敵は待たずに前へ（釜の方へ）来る
    const before = Math.min(...m.fighters.filter((f) => f.side === 'enemy').map((f) => m.pos(f)));
    run(m, 2000);
    const after = Math.min(...m.fighters.filter((f) => f.side === 'enemy').map((f) => m.pos(f)));
    expect(after).toBeLessThan(before);
  });

  it('同じ種類が多くても、技の威力は合計ではなく少しずつしか増えない', () => {
    const one = make(7);
    one.summon('heavy_mech', 1);
    const many = make(7);
    for (let i = 0; i < 5; i++) many.summon('heavy_mech', 1);
    const dmg = (m: March) => {
      run(m, 1);
      const ev: BattleEvent[] = [];
      m.castSkill('heavy_mech', 1);
      ev.push(...m.step(1));
      const s = ev.find((e) => e.type === 'skill');
      return s && s.type === 'skill' ? s.hits[0]?.damage ?? 0 : 0;
    };
    const d1 = dmg(one);
    const d5 = dmg(many);
    expect(d1).toBeGreaterThan(0);
    expect(d5 / d1).toBeCloseTo(1 + cfg.skills!.casterStack! * 4, 5);
  });
});
