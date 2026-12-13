import { describe, expect, it } from 'vitest';
import { DATA } from '../src/data';
import { createRng } from '../src/systems/rng';
import { hitGate, isUnlocked, newRun, rollGatePair, step, type Enemy, type GateSide, type RunState } from '../src/systems/run';
import { squadStats, weaponStats } from '../src/systems/stats';

const DT = 1 / 30;

function quiet(count = 1): { run: RunState; rng: ReturnType<typeof createRng> } {
  const run = newRun(DATA, {});
  run.count = count;
  run.spawnTimer = 1e9;
  run.nextGateAt = 1e9;
  run.nextStatueAt = 1e9;
  run.nextBossAt = 1e9;
  return { run, rng: createRng(1) };
}

function enemyAt(run: RunState, x: number, y: number, hp: number): Enemy {
  const e: Enemy = { uid: run.nextUid++, kind: 'kooni', name: '小鬼', glyph: '鬼', color: '#000', boss: false, x, y, radius: DATA.enemies.radius, speed: 0, hp, maxHp: hp, bite: 0 };
  run.enemies.push(e);
  return e;
}

function weaponGate(next: number, hits: number): GateSide {
  return { op: 'weapon', value: next, hits, need: DATA.weapons.gate.hitsToUnlock[next] };
}

describe('武器', () => {
  it('旅は最初の武器（手裏剣）から', () => {
    expect(newRun(DATA, {}).weapon).toBe(0);
    expect(DATA.weapons.weapons[0].id).toBe('shuriken');
  });

  it('後の武器ほど1発が強い', () => {
    const s = squadStats(DATA, {});
    const dmg = DATA.weapons.weapons.map((_, i) => weaponStats(DATA, s, i).damage);
    for (let i = 1; i < dmg.length; i++) expect(dmg[i]).toBeGreaterThan(dmg[i - 1]);
  });

  it('武器の門は数を当てると開き、開いた門をくぐると武器が変わる', () => {
    const side = weaponGate(1, 0);
    expect(isUnlocked(side)).toBe(false);
    for (let i = 0; i < (side.need ?? 0); i++) hitGate(DATA, side);
    expect(isUnlocked(side)).toBe(true);
    const { run, rng } = quiet(1);
    run.squadX = run.targetX = -1;
    run.gates.push({ uid: 900, y: 0.01, left: side, right: { op: 'add', value: 1, hits: 0 }, passed: false });
    const ev = step(run, DT, DATA, {}, rng);
    expect(run.weapon).toBe(1);
    expect(ev.some((e) => e.type === 'weaponChange')).toBe(true);
    expect(run.count).toBe(1); // 武器の門は人数を変えない
  });

  it('開いていない武器の門をくぐっても変わらない', () => {
    const { run, rng } = quiet(1);
    run.squadX = run.targetX = -1;
    run.gates.push({ uid: 900, y: 0.01, left: weaponGate(1, 0), right: { op: 'add', value: 1, hits: 0 }, passed: false });
    const ev = step(run, DT, DATA, {}, rng);
    expect(run.weapon).toBe(0);
    expect(ev.some((e) => e.type === 'weaponLocked')).toBe(true);
  });

  it('武器の門は「次の武器」だけ出て、最後の武器のあとは出ない', () => {
    const last = DATA.weapons.weapons.length - 1;
    for (let seed = 0; seed < 100; seed++) {
      const g = rollGatePair(DATA, createRng(seed), 10, 1, 1);
      for (const s of [g.left, g.right]) if (s.op === 'weapon') expect(s.value).toBe(2);
      const h = rollGatePair(DATA, createRng(seed), 10, 1, last);
      expect(h.left.op === 'weapon' || h.right.op === 'weapon').toBe(false);
    }
  });

  it('武器の門の隣は、人数の良い門', () => {
    for (let seed = 0; seed < 200; seed++) {
      const g = rollGatePair(DATA, createRng(seed), 10, 1, 0);
      if (g.left.op === 'weapon') expect(g.right.op === 'mul' || g.right.value > 0).toBe(true);
      if (g.right.op === 'weapon') expect(g.left.op === 'mul' || g.left.value > 0).toBe(true);
    }
  });

  it('火縄銃は並んだ妖怪を貫く', () => {
    const { run, rng } = quiet(1);
    run.weapon = DATA.weapons.weapons.findIndex((w) => w.id === 'hinawa');
    const a = enemyAt(run, 0, 4, 1);
    const b = enemyAt(run, 0, 5, 1);
    for (let i = 0; i < 20; i++) step(run, DT, DATA, {}, rng);
    expect(run.enemies.includes(a)).toBe(false);
    expect(run.enemies.includes(b)).toBe(false);
  });

  it('手裏剣は1体で止まる', () => {
    const { run, rng } = quiet(1);
    run.cooldown = 0;
    enemyAt(run, 0, 4, 1);
    const b = enemyAt(run, 0, 5, 1);
    step(run, DT, DATA, {}, rng);
    run.cooldown = 1e9; // 1発だけ
    for (let i = 0; i < 20; i++) step(run, DT, DATA, {}, rng);
    expect(run.enemies.includes(b)).toBe(true);
  });

  it('大筒は当たった所のまわりの妖怪にも効く', () => {
    const { run, rng } = quiet(1);
    run.weapon = DATA.weapons.weapons.findIndex((w) => w.id === 'ozutsu');
    run.cooldown = 0;
    enemyAt(run, 0, 4, 1);
    const side = enemyAt(run, 1.0, 4.2, 1);
    step(run, DT, DATA, {}, rng);
    run.cooldown = 1e9;
    for (let i = 0; i < 20; i++) step(run, DT, DATA, {}, rng);
    expect(run.enemies.includes(side)).toBe(false);
  });
});
