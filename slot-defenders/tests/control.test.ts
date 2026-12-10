import { describe, expect, it } from 'vitest';
import slotData from '../data/slot.json';
import { createRng } from '../src/systems/rng';
import { aimPress, chooseStop } from '../src/systems/slot/control';
import { detectRoles, gridFromStops, mod, type SlotConfig } from '../src/systems/slot/slot';

const config = slotData as unknown as SlotConfig;

/** 指定の順に、指定の位置で押して止めたときの盤面の役 */
function play(target: string | null, presses: number[], order = [0, 1, 2]): string[] {
  const stops: (number | null)[] = [null, null, null];
  for (const reel of order) {
    const stop = chooseStop(config, { stops, reel, press: presses[reel], target });
    // 押した位置から最大 maxSlip コマ以内に止まる
    expect(mod(stop - presses[reel], config.reels[reel].length)).toBeLessThanOrEqual(config.maxSlip);
    stops[reel] = stop;
  }
  return detectRoles(gridFromStops(config.reels, stops as number[]), config).map((w) => w.role);
}

describe('リール帯の設計', () => {
  it('装填（蒸気銃）と再始動（プロペラ）は、どのリールでも5コマ以内の間隔で並ぶ（必ず引き込める）', () => {
    for (const symbol of ['gun', 'propeller']) {
      for (const strip of config.reels) {
        const idx = strip.flatMap((s, i) => (s === symbol ? [i] : []));
        const gaps = idx.map((v, k) => mod(idx[(k + 1) % idx.length] - v, strip.length));
        expect(Math.max(...gaps)).toBeLessThanOrEqual(config.maxSlip + 1);
      }
    }
  });
  it('7と蒸気弁は各リールに1つだけ（目押しが要る）', () => {
    for (const strip of config.reels) {
      expect(strip.filter((s) => s === 'seven')).toHaveLength(1);
      expect(strip.filter((s) => s === 'valve')).toHaveLength(1);
    }
  });
});

describe('リール制御', () => {
  const rng = createRng(2024);
  const targets = [null, ...config.roles.map((r) => r.id)];
  const randomPresses = () => [0, 1, 2].map((r) => rng.int(0, config.reels[r].length - 1));

  it('当たっていない役は、どこで押しても、どの順で押しても揃わない', () => {
    for (const target of targets) {
      for (const order of [
        [0, 1, 2],
        [2, 1, 0],
        [1, 0, 2],
      ]) {
        for (let n = 0; n < 60; n++) {
          const roles = play(target, randomPresses(), order);
          for (const r of roles) expect(r).toBe(target);
        }
      }
    }
  });

  it('左から押せば、装填と再始動は必ず揃う（取りこぼしなし）', () => {
    for (const target of ['bell', 'replay']) {
      for (let n = 0; n < 80; n++) expect(play(target, randomPresses())).toContain(target);
    }
  });

  it('7と蒸気弁は、図柄を狙って押せば揃う。適当に押すとほとんど揃わない', () => {
    for (const [target, symbol] of [
      ['big', 'seven'],
      ['reg', 'valve'],
    ]) {
      const aimed = [0, 1, 2].map((r) => aimPress(config, r, symbol)!);
      expect(play(target, aimed)).toContain(target);
      let hits = 0;
      for (let n = 0; n < 100; n++) if (play(target, randomPresses()).includes(target)) hits++;
      expect(hits).toBeLessThan(15);
    }
  });

  it('角歯車は、左リールの歯車を狙えば取れる', () => {
    const gear = config.reels[0].indexOf('gear');
    // 歯車が上段に来る少し手前で押す
    expect(play('cherry_weak', [mod(gear - 3, 21), 0, 0])).toContain('cherry_weak');
  });
});
