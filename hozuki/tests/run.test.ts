import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { createRng } from '../src/systems/rng';
import { buyUpgrade, chooseGate, makeEnemy, newRun, spawnRate, step, upgradeCost, type RunState } from '../src/systems/run';
import { heroStats } from '../src/systems/stats';

function simulate(seed: number, potLv = {}, maxSec = 3600) {
  const rng = createRng(seed);
  const run = newRun(DATA, potLv);
  let t = 0;
  while (!run.dead && t < maxSec) {
    step(run, 0.05, DATA, potLv, rng);
    if (run.gate) chooseGate(DATA, run, potLv, 0);
    t += 0.05;
  }
  return run;
}

/** 妖怪1体だけを置いた道（群れは出さない） */
function lone(pos: number, hp = 1000): { run: RunState; rng: ReturnType<typeof createRng> } {
  const rng = createRng(9);
  const run = newRun(DATA, {});
  run.spawnTimer = 1e9;
  const e = makeEnemy(DATA, rng, 0, pos, false, 99);
  e.hp = e.maxHp = hp;
  run.enemies.push(e);
  return { run, rng };
}

describe('道中（撃つ遊び）', () => {
  it('0m・体力満タンで始まる', () => {
    const run = newRun(DATA, {});
    expect(run.distance).toBe(0);
    expect(run.hp).toBe(heroStats(DATA, {}, {}).maxHp);
    expect(run.enemies).toEqual([]);
  });

  it('同じシードなら同じ結果になる', () => {
    const a = simulate(42);
    const b = simulate(42);
    expect(a.distance).toBe(b.distance);
    expect(a.kills).toBe(b.kills);
  });

  it('強化しなければいずれ倒れる', () => {
    const run = simulate(1);
    expect(run.dead).toBe(true);
    expect(run.distance).toBeGreaterThan(0);
    expect(run.kills).toBeGreaterThan(0);
  });

  it('群れが右から出てきて迫ってくる', () => {
    const rng = createRng(3);
    const run = newRun(DATA, {});
    for (let i = 0; i < 200 && run.enemies.length === 0; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.enemies.length).toBeGreaterThan(0);
    const e = run.enemies[0];
    expect(e.pos - run.distance).toBeGreaterThan(DATA.hero.range);
    const gap = e.pos - run.distance;
    step(run, 0.05, DATA, {}, rng);
    expect(run.enemies[0].pos - run.distance).toBeLessThan(gap);
  });

  it('射程の外の妖怪には投げない', () => {
    const { run, rng } = lone(DATA.hero.range + 5);
    run.enemies[0].speed = 0;
    const ev = step(run, 0.05, DATA, {}, rng);
    expect(ev.some((e) => e.type === 'throw')).toBe(false);
  });

  it('射程内なら手裏剣を投げ、飛んでいって当たる', () => {
    const { run, rng } = lone(5);
    run.enemies[0].speed = 0;
    const hp = run.enemies[0].hp;
    const thrown = step(run, 0.05, DATA, {}, rng);
    expect(thrown.some((e) => e.type === 'throw')).toBe(true);
    for (let i = 0; i < 20; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.enemies[0].hp).toBeLessThan(hp);
  });

  it('妖怪に触れている間は進めず、殴られる', () => {
    const { run, rng } = lone(0.5);
    const hp = run.hp;
    for (let i = 0; i < 40; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.distance).toBe(0);
    expect(run.hp).toBeLessThan(hp);
  });

  it('貫通があれば、並んだ妖怪を2体まとめて倒せる', () => {
    const rng = createRng(1);
    const run = newRun(DATA, {});
    run.spawnTimer = 1e9;
    run.buffs = { pierce: 1 };
    for (const [uid, pos] of [[1, 5], [2, 6]] as const) {
      const e = makeEnemy(DATA, rng, 0, pos, false, uid);
      e.speed = 0;
      e.hp = e.maxHp = 1;
      run.enemies.push(e);
    }
    for (let i = 0; i < 20; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.kills).toBe(2);
  });

  it('手裏剣の本数が増えると、別々の妖怪を狙う', () => {
    const rng = createRng(1);
    const run = newRun(DATA, {});
    run.spawnTimer = 1e9;
    run.buffs = { projectiles: 1 };
    for (const [uid, pos] of [[1, 5], [2, 8]] as const) {
      const e = makeEnemy(DATA, rng, 0, pos, false, uid);
      e.speed = 0;
      run.enemies.push(e);
    }
    const ev = step(run, 0.05, DATA, {}, rng);
    const targets = ev.flatMap((e) => (e.type === 'throw' ? [e.projectile.targetUid] : []));
    expect(new Set(targets)).toEqual(new Set([1, 2]));
  });

  it('遠いほど群れが多く、敵が強い', () => {
    expect(spawnRate(DATA, 300).interval).toBeLessThan(spawnRate(DATA, 0).interval);
    expect(spawnRate(DATA, 300).groupMax).toBeGreaterThan(spawnRate(DATA, 0).groupMax);
    expect(makeEnemy(DATA, createRng(5), 500, 0, false).atk).toBeGreaterThan(makeEnemy(DATA, createRng(5), 0, 0, false).atk);
  });

  it('ボスを倒すまで、ボスの位置より先へ進めない', () => {
    const rng = createRng(2);
    const pot = { kenjutsu: 5 };
    const run = newRun(DATA, pot);
    run.distance = DATA.enemies.bossEvery - 2;
    run.nextGateAt = 1e9;
    run.spawnTimer = 1e9;
    let maxDist = 0;
    let sawBoss = false;
    for (let i = 0; i < 400 && !run.dead; i++) {
      step(run, 0.05, DATA, pot, rng);
      if (run.bossUid !== null) {
        sawBoss = true;
        maxDist = Math.max(maxDist, run.distance);
      }
    }
    expect(sawBoss).toBe(true);
    expect(maxDist).toBeLessThanOrEqual(DATA.enemies.bossEvery);
  });

  it('同時に出る妖怪の数には上限がある', () => {
    const rng = createRng(4);
    const pot = { taijutsu: 100 };
    const run = newRun(DATA, pot);
    run.distance = 400;
    run.nextGateAt = 1e9;
    run.nextBossAt = 1e9;
    let max = 0;
    for (let i = 0; i < 2000 && !run.dead; i++) {
      step(run, 0.05, DATA, pot, rng);
      max = Math.max(max, run.enemies.length);
    }
    expect(max).toBeLessThanOrEqual(DATA.enemies.spawn.maxAlive);
  });

  it('小判で強化を買うと値段が上がり、体力の分は回復する', () => {
    const run = newRun(DATA, {});
    run.coins = 1000;
    const c0 = upgradeCost(DATA, run, 'hp');
    const hp0 = run.hp;
    expect(buyUpgrade(DATA, run, {}, 'hp')).toBe(true);
    expect(run.coins).toBe(1000 - c0);
    expect(upgradeCost(DATA, run, 'hp')).toBeGreaterThan(c0);
    expect(run.hp).toBe(hp0 + DATA.upgrades.upgrades.find((u) => u.id === 'hp')!.perLevel);
  });

  it('小判が足りなければ買えない', () => {
    expect(buyUpgrade(DATA, newRun(DATA, {}), {}, 'atk')).toBe(false);
  });

  it('潜在を上げると遠くまで進める', () => {
    const weak = simulate(7);
    const strong = simulate(7, { kenjutsu: 30, taijutsu: 30 });
    expect(strong.distance).toBeGreaterThan(weak.distance);
  });
});
