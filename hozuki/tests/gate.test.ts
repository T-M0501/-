import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { createRng } from '../src/systems/rng';
import { chooseGate, makeEnemy, newRun, rollGateOptions, step } from '../src/systems/run';
import { heroStats } from '../src/systems/stats';

/** 門の前まで進める（敵は倒せるよう強くしておく） */
function walkToGate(seed: number) {
  const rng = createRng(seed);
  const pot = { kenjutsu: 30, taijutsu: 30 };
  const run = newRun(DATA, pot);
  run.spawnTimer = 1e9; // 群れを出さずに門まで歩かせる
  for (let i = 0; i < 20000 && !run.gate && !run.dead; i++) step(run, 0.05, DATA, pot, rng);
  return { run, rng, pot };
}

describe('鳥居の門', () => {
  it('決まった距離で止まり、選ぶまで進まない', () => {
    const { run, rng, pot } = walkToGate(1);
    expect(run.gate).not.toBeNull();
    expect(run.distance).toBe(DATA.gates.firstAt);
    expect(run.gate!.options).toHaveLength(DATA.gates.choices);
    step(run, 0.05, DATA, pot, rng);
    expect(run.distance).toBe(DATA.gates.firstAt);
  });

  it('選択肢は重ならない', () => {
    for (let seed = 0; seed < 50; seed++) {
      const ids = rollGateOptions(DATA, createRng(seed)).map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('選ぶと効果が付き、次の門は every 先', () => {
    const { run, pot } = walkToGate(2);
    run.gate!.options = [DATA.gates.options.find((o) => o.id === 'atk')!];
    const before = heroStats(DATA, run.runLv, pot, run.buffs).atk;
    chooseGate(DATA, run, pot, 0);
    expect(run.gate).toBeNull();
    expect(heroStats(DATA, run.runLv, pot, run.buffs).atk).toBeGreaterThan(before);
    expect(run.nextGateAt).toBe(DATA.gates.firstAt + DATA.gates.every);
  });

  it('回復の門はその場で回復する', () => {
    const { run, pot } = walkToGate(3);
    run.hp = 1;
    run.gate!.options = [DATA.gates.options.find((o) => o.stat === 'healPct')!];
    chooseGate(DATA, run, pot, 0);
    expect(run.hp).toBeGreaterThan(1);
    expect(run.buffs).toEqual({});
  });

  it('放っておくと自動で選ばれて進む', () => {
    const { run, rng, pot } = walkToGate(4);
    for (let t = 0; t < DATA.gates.autoPickSeconds + 1; t += 0.05) step(run, 0.05, DATA, pot, rng);
    expect(run.gate).toBeNull();
    expect(run.distance).toBeGreaterThan(DATA.gates.firstAt);
  });

  it('まわりに妖怪がいる間は門が開かない', () => {
    const rng = createRng(5);
    const run = newRun(DATA, {});
    run.spawnTimer = 1e9;
    run.distance = DATA.gates.firstAt - 0.01;
    const e = makeEnemy(DATA, rng, 0, run.distance + 8, false, 1);
    e.speed = 0;
    e.hp = e.maxHp = 1e9;
    run.enemies.push(e);
    for (let i = 0; i < 20; i++) step(run, 0.05, DATA, {}, rng);
    expect(run.gate).toBeNull();
    expect(run.distance).toBe(DATA.gates.firstAt);
  });

  it('ボスの位置と重なる門は飛ばす', () => {
    const { run, pot } = walkToGate(6);
    run.nextGateAt = DATA.enemies.bossEvery - DATA.gates.every;
    chooseGate(DATA, run, pot, 0);
    expect(run.nextGateAt % DATA.enemies.bossEvery).not.toBe(0);
  });

  it('倒れたら門の効果は消える（新しい旅は空）', () => {
    expect(newRun(DATA, {}).buffs).toEqual({});
  });
});
