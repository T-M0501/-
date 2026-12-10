import { describe, expect, it } from 'vitest';
import { newMetaState } from '../src/systems/meta/meta';
import { makeSave, parseSave, SAVE_VERSION } from '../src/systems/save/save';

const sample = () =>
  makeSave({
    savedAt: 1_700_000_000_000,
    meta: { ...newMetaState(), gems: 42, levels: { m_all_units: 3 }, bestFloor: 12, rebirths: 2 },
    seen: ['t01', 'd01'],
    carry: 30,
    run: {
      floor: 7,
      farming: true,
      coins: 555,
      levels: { lv_infantry: 4 },
      runMaxFloor: 10,
      runStartFloor: 1,
      midKills: 1,
      bigKills: 0,
    },
  });

describe('セーブデータ', () => {
  it('保存した形をそのまま読み戻せる（JSONを通しても同じ）', () => {
    const s = sample();
    expect(s.version).toBe(SAVE_VERSION);
    expect(parseSave(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('無い・知らない版のデータは読まない', () => {
    expect(parseSave(undefined)).toBeNull();
    expect(parseSave('x')).toBeNull();
    expect(parseSave({ ...sample(), version: 999 })).toBeNull();
  });

  it('壊れた項目は初期値にする', () => {
    const raw = {
      version: SAVE_VERSION,
      savedAt: 'きのう',
      meta: { gems: -5, levels: { a: 2, b: 'x', c: -1 }, bestFloor: 0 },
      seen: ['t01', 3, null],
      run: { floor: 0, coins: 1.7, runMaxFloor: 0 },
    };
    const s = parseSave(raw)!;
    expect(s.savedAt).toBe(0);
    expect(s.meta.gems).toBe(0);
    expect(s.meta.levels).toEqual({ a: 2 });
    expect(s.meta.bestFloor).toBe(1);
    expect(s.seen).toEqual(['t01']);
    expect(s.carry).toBe(0);
    expect(s.run).toEqual({
      floor: 1,
      farming: false,
      coins: 1,
      levels: {},
      runMaxFloor: 1,
      runStartFloor: 1,
      midKills: 0,
      bigKills: 0,
    });
  });

  it('零時質店にいるあいだは周の状態が無い', () => {
    const s = makeSave({ ...sample(), run: null });
    expect(parseSave(s)!.run).toBeNull();
  });
});
