import { describe, expect, it } from 'vitest';
import { createRng } from '../src/systems/rng';
import {
  detectLines,
  evaluate,
  gridFromStops,
  matchOf,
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
const testConfig: SlotConfig = { ...config, coinPerGear: 2, wildLineCoins: 20, jackpotCoins: 150 };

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
  it('当たりの線は8本（横3・縦3・斜め2）で、盤の範囲に収まる', () => {
    expect(config.lines).toHaveLength(8);
    for (const line of config.lines) {
      expect(line).toHaveLength(3);
      for (const [reel, row] of line) expect(reel >= 0 && reel < config.reels.length && row >= 0 && row < 3).toBe(true);
    }
  });
  it('7（wild）の図柄がある', () => {
    expect(symbols.find((x) => x.id === config.wild)?.role).toBe('wild');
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
  it('7は何にでもなる。2種類が混ざれば揃わない。7だけなら7', () => {
    expect(matchOf(['gun', 'seven', 'gun'], 'seven')).toBe('gun');
    expect(matchOf(['gun', 'seven', 'hammer'], 'seven')).toBeNull();
    expect(matchOf(['seven', 'seven', 'seven'], 'seven')).toBe('seven');
  });

  it('横・縦・斜めの線で揃いを判定する', () => {
    const g = grid([
      ['gun', 'gun', 'gun'],
      ['junk', 'gun', 'gear'],
      ['hammer', 'cannon', 'gun'],
    ]);
    // 左の縦、左上から右下の斜め
    expect(detectLines(g, config).map((w) => w.line).sort()).toEqual([3, 6]);
  });

  it('同じユニットの線はまとめて1体（本数を数える）。歯車は金貨、ガラクタは数える', () => {
    const r = evaluate(
      grid([
        ['gun', 'gun', 'gun'],
        ['junk', 'gun', 'gear'],
        ['hammer', 'cannon', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.summons).toEqual([{ unit: 'infantry', lines: 2 }]);
    expect(r.junk).toBe(1);
    expect(r.gears).toBe(1);
    expect(r.coins).toBe(2);
    expect(r.jackpot).toBeNull();
  });

  it('7を含む線は、その図柄の線になる。7だけの線は金貨', () => {
    const r = evaluate(
      grid([
        ['seven', 'hammer', 'gun'],
        ['seven', 'hammer', 'gear'],
        ['seven', 'hammer', 'gun'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.wildLines).toBe(1);
    expect(r.summons).toEqual([{ unit: 'heavy_mech', lines: 1 }]);
    expect(r.coins).toBe(20 + 2);
  });

  it('9マス全部が同じ図柄（7を含む）なら大当たり', () => {
    const r = evaluate(
      grid([
        ['cannon', 'cannon', 'seven'],
        ['cannon', 'cannon', 'cannon'],
        ['seven', 'cannon', 'cannon'],
      ]),
      testConfig,
      symbols,
    );
    expect(r.jackpot).toBe('cannon');
    expect(r.summons).toEqual([{ unit: 'spider_tank', lines: 8 }]);
    expect(r.coins).toBe(150);
  });

  it('本物の帯で：ユニットが出る回は半分より多く、大当たりはめったに無い', () => {
    const rng = createRng(3);
    let hit = 0;
    let jackpot = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const r = evaluate(gridFromStops(config.reels, randomStops(config.reels, rng)), config, symbols);
      if (r.summons.length > 0) hit++;
      if (r.jackpot) jackpot++;
    }
    expect(hit / n).toBeGreaterThan(0.5);
    expect(hit / n).toBeLessThan(0.9);
    expect(jackpot / n).toBeLessThan(1 / 300);
  });
});
