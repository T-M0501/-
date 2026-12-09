import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  evaluate,
  gridFromStops,
  randomStops,
  stopFromPosition,
  targetPosition,
  visibleIndices,
  type SlotConfig,
  type SymbolDef,
} from '../src/systems/slot/slot';
import slotData from '../data/slot.json';
import symbolData from '../data/symbols.json';
import unitData from '../data/units.json';

const symbols = symbolData.symbols as SymbolDef[];
const config = slotData as SlotConfig;

const testConfig: SlotConfig = {
  reels: [[], [], []],
  paylines: [
    [1, 1, 1],
    [0, 0, 0],
    [2, 2, 2],
    [0, 1, 2],
    [2, 1, 0],
  ],
  deployRow: 1,
  lineWinCoins: { gear: 30, gun: 5, seven: 100, junk: 0 },
  coinPerGearOnDeployRow: 2,
};

// grid[リール][行]
const grid = (cols: string[][]) => cols;

describe('データの整合性', () => {
  it('リールの図柄はすべて定義済み', () => {
    const ids = new Set(symbols.map((s) => s.id));
    for (const strip of config.reels) for (const id of strip) expect(ids.has(id)).toBe(true);
  });
  it('ユニットの図柄は存在するユニットを指す', () => {
    const units = new Set(unitData.units.map((u) => u.id));
    for (const s of symbols) if (s.role === 'unit') expect(units.has(s.unit!)).toBe(true);
  });
  it('当たりの線はリールの数と行の範囲に収まる', () => {
    for (const line of config.paylines) {
      expect(line).toHaveLength(config.reels.length);
      for (const row of line) expect(row >= 0 && row < 3).toBe(true);
    }
  });
});

describe('リールの位置', () => {
  it('表示される3行は上段=次の図柄、下段=前の図柄', () => {
    expect(visibleIndices(0, 20)).toEqual([1, 0, 19]);
    expect(visibleIndices(19, 20)).toEqual([0, 19, 18]);
  });
  it('目押し：次に中段へ来る図柄で止まる（戻らない）', () => {
    expect(stopFromPosition(4, 20)).toBe(4);
    expect(stopFromPosition(4.1, 20)).toBe(5);
    expect(stopFromPosition(39.7, 20)).toBe(0);
  });
  it('止まる位置は最低移動量より先で、指定の図柄に一致する', () => {
    const p = targetPosition(10.3, 2, 20, 3);
    expect(p).toBeGreaterThanOrEqual(13.3);
    expect(p % 20).toBe(2);
    expect(p - 10.3).toBeLessThan(3 + 20);
  });
  it('同じシードなら同じ停止位置', () => {
    const a = randomStops(config.reels, createRng(42));
    const b = randomStops(config.reels, createRng(42));
    expect(a).toEqual(b);
  });
  it('gridFromStops は帯から3行を取り出す', () => {
    const g = gridFromStops([['a', 'b', 'c', 'd']], [0]);
    expect(g).toEqual([['b', 'a', 'd']]);
  });
});

describe('出目の判定', () => {
  it('中段の図柄の数だけ、ユニットが出撃する（同じ図柄はまとめて強化）', () => {
    const r = evaluate(
      grid([
        ['junk', 'gun', 'gear'],
        ['gear', 'gun', 'junk'],
        ['seven', 'hammer', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.spawns).toEqual(
      expect.arrayContaining([
        { unit: 'infantry', tier: 2 },
        { unit: 'heavy_mech', tier: 1 },
      ]),
    );
    expect(r.spawns).toHaveLength(2);
    expect(r.lineWins).toEqual([]);
    expect(r.coins).toBe(0);
  });

  it('3つ揃いは精鋭（tier 3）で出撃し、線の配当も入る', () => {
    const r = evaluate(
      grid([
        ['junk', 'gun', 'gear'],
        ['gear', 'gun', 'junk'],
        ['seven', 'gun', 'cannon'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.spawns).toEqual([{ unit: 'infantry', tier: 3 }]);
    expect(r.lineWins).toEqual([{ line: 0, symbol: 'gun', coins: 5 }]);
    expect(r.coins).toBe(5);
  });

  it('斜めの線でも揃いを判定する', () => {
    const r = evaluate(
      grid([
        ['gear', 'gun', 'junk'],
        ['junk', 'gear', 'gun'],
        ['gun', 'junk', 'gear'],
      ]),
      testConfig,
      symbols,
    );
    // 左上→右下の斜め（[0,1,2]）に歯車が揃う。中段の歯車1つぶんのコインも入る
    expect(r.lineWins).toEqual([{ line: 3, symbol: 'gear', coins: 30 }]);
    expect(r.coins).toBe(30 + 2);
  });

  it('中段のガラクタを数える', () => {
    const r = evaluate(
      grid([
        ['gear', 'junk', 'gun'],
        ['gun', 'junk', 'gear'],
        ['gear', 'gun', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.junk).toBe(2);
    expect(r.spawns).toEqual([{ unit: 'infantry', tier: 1 }]);
  });

  it('7が揃うとボーナス', () => {
    const r = evaluate(
      grid([
        ['seven', 'gun', 'gear'],
        ['seven', 'gear', 'junk'],
        ['seven', 'hammer', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.bonus).toBe(true);
    expect(r.lineWins).toEqual([{ line: 1, symbol: 'seven', coins: 100 }]);
  });
});
