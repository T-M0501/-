import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { createRng } from '../src/systems/rng';
import {
  applyGate, formation, hitGate, makeBoss, members, newRun, rollGatePair, spawnRate, squadLimit, step,
  type Enemy, type RunState,
} from '../src/systems/run';

const DT = 1 / 30;

/** 群れ・門・仁王像・ボスを出さない、静かな道 */
function quiet(count = 1): { run: RunState; rng: ReturnType<typeof createRng> } {
  const run = newRun(DATA, {});
  run.count = count;
  run.spawnTimer = 1e9;
  run.nextGateAt = 1e9;
  run.nextStatueAt = 1e9;
  run.nextBossAt = 1e9;
  return { run, rng: createRng(1) };
}

function enemyAt(run: RunState, x: number, y: number, hp = 1, speed = 0): Enemy {
  const e: Enemy = { uid: run.nextUid++, kind: 'kooni', name: '小鬼', glyph: '鬼', color: '#000', boss: false, x, y, radius: DATA.enemies.radius, speed, hp, maxHp: hp, bite: 0 };
  run.enemies.push(e);
  return e;
}

function simulate(seed: number, potLv = {}, maxSec = 1800) {
  const rng = createRng(seed);
  const run = newRun(DATA, potLv);
  for (let t = 0; t < maxSec && !run.dead; t += DT) {
    const g = run.gates.filter((g) => !g.passed).sort((a, b) => a.y - b.y)[0];
    if (g) run.targetX = applyGate(run.count, g.left) > applyGate(run.count, g.right) ? -2 : 2;
    step(run, DT, DATA, potLv, rng);
  }
  return run;
}

describe('部隊', () => {
  it('0m・最初の人数で始まる', () => {
    const run = newRun(DATA, {});
    expect(run.distance).toBe(0);
    expect(run.count).toBe(DATA.squad.startCount);
    expect(newRun(DATA, { ninzu: 2 }).count).toBe(DATA.squad.startCount + 2);
  });

  it('並びは前の列から rowWidth 人ずつ、左右対称', () => {
    const f = formation(DATA, DATA.squad.rowWidth + 1);
    expect(f.filter((o) => o.dy === 0)).toHaveLength(DATA.squad.rowWidth);
    expect(f[f.length - 1].dy).toBeLessThan(0);
    const front = f.filter((o) => o.dy === 0).reduce((s, o) => s + o.dx, 0);
    expect(front).toBeCloseTo(0);
  });

  it('自動で奥へ進み、指で動かした方へ寄る（道からははみ出さない）', () => {
    const { run, rng } = quiet(3);
    run.targetX = 100;
    for (let i = 0; i < 60; i++) step(run, DT, DATA, {}, rng);
    expect(run.distance).toBeGreaterThan(0);
    expect(run.squadX).toBeCloseTo(squadLimit(DATA, 3));
  });

  it('全員がまっすぐ奥へ手裏剣を投げ、当たった妖怪は倒れる', () => {
    const { run, rng } = quiet(2);
    const m = members(DATA, run);
    const e = enemyAt(run, m[0].x, 6);
    step(run, DT, DATA, {}, rng);
    expect(run.bullets.length).toBe(2);
    for (let i = 0; i < 30; i++) step(run, DT, DATA, {}, rng);
    expect(run.enemies.includes(e)).toBe(false);
    expect(run.kills).toBe(1);
  });

  it('妖怪に触れた侍は相打ちで減る。0人で倒れる', () => {
    const { run, rng } = quiet(2);
    run.cooldown = 1e9; // 投げない
    enemyAt(run, run.squadX - 0.35, run.distance + 0.2);
    step(run, DT, DATA, {}, rng);
    expect(run.count).toBe(1);
    expect(run.kills).toBe(0);
    enemyAt(run, run.squadX, run.distance + 0.2);
    const ev = step(run, DT, DATA, {}, rng);
    expect(run.dead).toBe(true);
    expect(ev.some((e) => e.type === 'dead')).toBe(true);
  });

  it('同じシードなら同じ結果になる', () => {
    const a = simulate(42);
    const b = simulate(42);
    expect(a.distance).toBe(b.distance);
    expect(a.kills).toBe(b.kills);
  });

  it('いずれ倒れる。潜在を上げると遠くまで行ける', () => {
    const weak = simulate(7);
    const strong = simulate(7, { ninzu: 5, kenjutsu: 20 });
    expect(weak.dead).toBe(true);
    expect(strong.distance).toBeGreaterThan(weak.distance);
  });
});

describe('門', () => {
  it('+N・-N・×N で人数が変わる', () => {
    expect(applyGate(3, { op: 'add', value: 2, hits: 0 })).toBe(5);
    expect(applyGate(3, { op: 'add', value: -2, hits: 0 })).toBe(1);
    expect(applyGate(3, { op: 'mul', value: 3, hits: 0 })).toBe(9);
  });

  it('少なくとも片方は良い門', () => {
    for (let seed = 0; seed < 200; seed++) {
      const g = rollGatePair(DATA, createRng(seed), 10, 1);
      const good = (s: typeof g.left) => s.op === 'mul' || s.value > 0;
      expect(good(g.left) || good(g.right)).toBe(true);
    }
  });

  it('撃つと数が良くなる（-3 → -2 …、+0 は飛ばす）', () => {
    const side = { op: 'add' as const, value: -1, hits: 0 };
    for (let i = 0; i < DATA.gates.hitsPerStep; i++) hitGate(DATA, side);
    expect(side.value).toBe(1);
  });

  it('部隊の中心がいる側の門が効き、人数の上限は超えない', () => {
    const { run, rng } = quiet(2);
    run.cooldown = 1e9;
    run.squadX = -1;
    run.targetX = -1;
    run.gates.push({ uid: 999, y: 0.01, left: { op: 'mul', value: 100, hits: 0 }, right: { op: 'add', value: -5, hits: 0 }, passed: false });
    step(run, DT, DATA, {}, rng);
    expect(run.count).toBe(DATA.squad.maxCount);
  });

  it('悪い門で0人になると倒れる', () => {
    const { run, rng } = quiet(2);
    run.gates.push({ uid: 999, y: 0.01, left: { op: 'add', value: -5, hits: 0 }, right: { op: 'add', value: -5, hits: 0 }, passed: false });
    step(run, DT, DATA, {}, rng);
    expect(run.dead).toBe(true);
  });

  it('手裏剣は門に当たると消え、門の数が上がる', () => {
    const { run, rng } = quiet(1);
    const g = { uid: 999, y: 3, left: { op: 'add' as const, value: 1, hits: 0 }, right: { op: 'add' as const, value: 1, hits: 0 }, passed: false };
    run.gates.push(g);
    run.distance = 0;
    for (let i = 0; i < 10; i++) {
      step(run, DT, DATA, {}, rng);
      run.distance = 0; // 進まないようにする
    }
    expect(g.right.hits).toBeGreaterThan(0);
  });
});

describe('仁王像', () => {
  it('手裏剣を当てると目覚め、近くの妖怪を撃つ', () => {
    const { run, rng } = quiet(1);
    const st = { uid: 500, y: 4, side: 1 as const, hits: DATA.statues.hitsToWake - 1, awake: false, cooldown: 0 };
    run.statues.push(st);
    run.squadX = run.targetX = DATA.statues.x;
    let woke = false;
    for (let i = 0; i < 40 && !woke; i++) {
      woke = step(run, DT, DATA, {}, rng).some((e) => e.type === 'statueWake');
      run.distance = 0;
    }
    expect(st.awake).toBe(true);
    const e = enemyAt(run, -3, 6, 1);
    let shot = false;
    for (let i = 0; i < 10 && !shot; i++) {
      shot = step(run, DT, DATA, {}, rng).some((x) => x.type === 'statueShot' && x.target === e);
      run.distance = 0;
    }
    expect(shot).toBe(true);
  });
});

describe('群れとボス', () => {
  it('遠いほど群れが多く、間隔が短い', () => {
    expect(spawnRate(DATA, 300).interval).toBeLessThan(spawnRate(DATA, 0).interval);
    expect(spawnRate(DATA, 300).clusterMax).toBeGreaterThan(spawnRate(DATA, 0).clusterMax);
  });

  it('同時に出る妖怪の数には上限がある', () => {
    const rng = createRng(4);
    const run = newRun(DATA, {});
    run.count = 40;
    run.distance = 400;
    run.nextBossAt = 1e9;
    run.cooldown = 1e9;
    let max = 0;
    for (let i = 0; i < 1500 && !run.dead; i++) {
      step(run, DT, DATA, {}, rng);
      run.cooldown = 1e9;
      max = Math.max(max, run.enemies.length);
    }
    expect(max).toBeLessThanOrEqual(DATA.enemies.spawn.maxAlive);
  });

  it('100mでボスが出て、倒すまで進めない。倒すと次は200m', () => {
    const { run, rng } = quiet(1);
    run.nextBossAt = DATA.enemies.bossEvery;
    run.distance = DATA.enemies.bossEvery - DATA.enemies.bossAhead;
    run.cooldown = 1e9;
    const ev = step(run, DT, DATA, {}, rng);
    expect(ev.some((e) => e.type === 'bossAppear')).toBe(true);
    const d = run.distance;
    step(run, DT, DATA, {}, rng);
    expect(run.distance).toBe(d);
    run.enemies.find((e) => e.boss)!.hp = 0;
    step(run, DT, DATA, {}, rng);
    expect(run.bossKills).toBe(1);
    expect(run.nextBossAt).toBe(DATA.enemies.bossEvery * 2);
  });

  it('ボスは一巡すると強くなる', () => {
    const n = DATA.enemies.bosses.length;
    const first = makeBoss(DATA, DATA.enemies.bossEvery, 0, 1);
    const again = makeBoss(DATA, DATA.enemies.bossEvery * (n + 1), 0, 2);
    expect(again.kind).toBe(first.kind);
    expect(again.maxHp).toBeGreaterThan(first.maxHp);
  });
});
