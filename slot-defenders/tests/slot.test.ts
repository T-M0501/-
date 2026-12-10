import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  detectRoles,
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
const config = slotData as unknown as SlotConfig;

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
  maxSlip: 4,
  coinPerGearOnDeployRow: 2,
  roles: [
    { id: 'bell', name: '装填', kind: 'line', symbol: 'gun', coins: 5 },
    { id: 'replay', name: '再始動', kind: 'line', symbol: 'propeller', coins: 0, replay: true },
    { id: 'cherry_weak', name: '角歯車', kind: 'leftCorner', symbol: 'gear', coins: 4, rare: true },
    { id: 'cherry_strong', name: '中段歯車', kind: 'leftMiddle', symbol: 'gear', coins: 4, rare: true },
    { id: 'big', name: '七の刻', kind: 'line', symbol: 'seven', coins: 0, bonus: 'big' },
  ],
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
        ['junk', 'gun', 'junk'],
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

  it('3つ揃いは精鋭（tier 3）で出撃し、役の配当も入る', () => {
    const r = evaluate(
      grid([
        ['junk', 'gun', 'junk'],
        ['gear', 'gun', 'junk'],
        ['seven', 'gun', 'cannon'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.spawns).toEqual([{ unit: 'infantry', tier: 3 }]);
    expect(r.lineWins).toEqual([{ line: 0, role: 'bell', symbol: 'gun', coins: 5 }]);
    expect(r.coins).toBe(5);
  });

  it('斜めの線でも揃いを判定し、再始動はリプレイになる', () => {
    const r = evaluate(
      grid([
        ['propeller', 'gun', 'junk'],
        ['junk', 'propeller', 'gun'],
        ['gun', 'junk', 'propeller'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.lineWins).toEqual([{ line: 3, role: 'replay', symbol: 'propeller', coins: 0 }]);
    expect(r.replay).toBe(true);
  });

  it('左リールの歯車：上段・下段は角歯車、中段は中段歯車', () => {
    const corner = detectRoles(grid([['gear', 'gun', 'junk'], ['junk', 'junk', 'junk'], ['junk', 'junk', 'junk']]), testConfig);
    expect(corner.map((w) => w.role)).toEqual(['cherry_weak']);
    const bottom = detectRoles(grid([['junk', 'gun', 'gear'], ['junk', 'junk', 'junk'], ['junk', 'junk', 'junk']]), testConfig);
    expect(bottom.map((w) => w.role)).toEqual(['cherry_weak']);
    const middle = detectRoles(grid([['junk', 'gear', 'gun'], ['junk', 'junk', 'junk'], ['junk', 'junk', 'junk']]), testConfig);
    expect(middle.map((w) => w.role)).toEqual(['cherry_strong']);
    // 左以外のリールの歯車は役にならない（中段ならコインだけ）
    const other = evaluate(grid([['junk', 'gun', 'junk'], ['gear', 'gear', 'gear'], ['junk', 'junk', 'junk']]), testConfig, symbols);
    expect(other.lineWins).toEqual([]);
    expect(other.coins).toBe(2);
  });

  it('中段のガラクタを数える', () => {
    const r = evaluate(
      grid([
        ['gun', 'junk', 'gun'],
        ['gun', 'junk', 'gear'],
        ['gear', 'gun', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.junk).toBe(2);
    expect(r.spawns).toEqual([{ unit: 'infantry', tier: 1 }]);
  });

  it('7が揃うとBIG', () => {
    const r = evaluate(
      grid([
        ['seven', 'gun', 'junk'],
        ['seven', 'gear', 'junk'],
        ['seven', 'hammer', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.bonus).toBe('big');
  });
});
