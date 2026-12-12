import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { createRng } from '../src/systems/rng';
import { buyUpgrade, makeEnemy, newRun, step, upgradeCost } from '../src/systems/run';
import { heroStats } from '../src/systems/stats';

function simulate(seed: number, potLv = {}, maxSec = 3600) {
  const rng = createRng(seed);
  const run = newRun(DATA, potLv);
  let t = 0;
  while (!run.dead && t < maxSec) {
    step(run, 0.05, DATA, potLv, rng);
    t += 0.05;
  }
  return run;
}

describe('道中', () => {
  it('0m・体力満タンで始まる', () => {
    const run = newRun(DATA, {});
    expect(run.distance).toBe(0);
    expect(run.hp).toBe(heroStats(DATA, {}, {}).maxHp);
  });

  it('同じシードなら同じ結果になる', () => {
    expect(simulate(42).distance).toBe(simulate(42).distance);
  });

  it('強化しなければいずれ倒れる', () => {
    const run = simulate(1);
    expect(run.dead).toBe(true);
    expect(run.distance).toBeGreaterThan(0);
    expect(run.kills).toBeGreaterThan(0);
  });

  it('敵の位置で止まって戦う', () => {
    const rng = createRng(3);
    const run = newRun(DATA, {});
    for (let i = 0; i < 200 && !run.enemy; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.enemy).not.toBeNull();
    const d = run.distance;
    step(run, 0.05, DATA, {}, rng);
    expect(run.distance).toBe(d);
  });

  it('100mごとにボスが出る', () => {
    const e = makeEnemy(DATA, createRng(1), 100, true);
    expect(e.boss).toBe(true);
    expect(e.id).toBe(DATA.enemies.bosses[0].id);
  });

  it('遠いほど敵が強い', () => {
    const a = makeEnemy(DATA, createRng(5), 0, false);
    const b = makeEnemy(DATA, createRng(5), 500, false);
    expect(b.atk).toBeGreaterThan(a.atk);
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
    const run = newRun(DATA, {});
    expect(buyUpgrade(DATA, run, {}, 'atk')).toBe(false);
  });

  it('潜在を上げると遠くまで進める', () => {
    const weak = simulate(7);
    const strong = simulate(7, { kenjutsu: 15, taijutsu: 15 });
    expect(strong.distance).toBeGreaterThan(weak.distance);
  });
});
