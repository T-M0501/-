import { describe, expect, it } from 'vitest';
import { newMetaState } from '../src/systems/meta/meta';
import { makeSave, parseSave, SAVE_VERSION, type ParseOptions } from '../src/systems/save/save';

const opt: ParseOptions = { defaultSettings: { sfx: 0.6, bgm: 0.3 }, units: ['infantry', 'drone'], maxTier: 4 };

const sample = () =>
  makeSave({
    savedAt: 1_700_000_000_000,
    meta: { ...newMetaState(), gems: 42, levels: { m_all_units: 3 }, bestFloor: 12, rebirths: 2 },
    seen: ['t01', 'd01'],
    carry: 30,
    settings: { sfx: 0.2, bgm: 0 },
    run: {
      floor: 7,
      farming: true,
      coins: 555,
      levels: { lv_infantry: 4 },
      runMaxFloor: 10,
      runStartFloor: 1,
      midKills: 1,
      bigKills: 0,
      allies: [
        { kind: 'infantry', tier: 2, boost: 1.25 },
        { kind: 'drone', tier: 4, boost: 1 },
      ],
    },
  });

describe('セーブデータ', () => {
  it('保存した形をそのまま読み戻せる（JSONを通しても同じ）', () => {
    const s = sample();
    expect(s.version).toBe(SAVE_VERSION);
    expect(parseSave(JSON.parse(JSON.stringify(s)), opt)).toEqual(s);
  });

  it('無い・知らない版のデータは読まない', () => {
    expect(parseSave(undefined, opt)).toBeNull();
    expect(parseSave('x', opt)).toBeNull();
    expect(parseSave({ ...sample(), version: 999 }, opt)).toBeNull();
  });

  it('版1・2のデータは、設定とユニットを初期値で埋めて読む（版2のスロットの状態は捨てる）', () => {
    const v1 = JSON.parse(JSON.stringify(sample()));
    v1.version = 1;
    delete v1.settings;
    delete v1.run.allies;
    const s = parseSave(v1, opt)!;
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.settings).toEqual(opt.defaultSettings);
    expect(s.run!.allies).toEqual([]);
    const v2 = JSON.parse(JSON.stringify(sample()));
    v2.version = 2;
    delete v2.run.allies;
    v2.run.slot = { mode: 'high', stage: 'works' };
    const s2 = parseSave(v2, opt)!;
    expect(s2.run!.allies).toEqual([]);
    expect('slot' in s2.run!).toBe(false);
    expect(s.meta.gems).toBe(42);
  });

  it('壊れた項目は初期値にする', () => {
    const raw = {
      version: SAVE_VERSION,
      savedAt: 'きのう',
      meta: { gems: -5, levels: { a: 2, b: 'x', c: -1 }, bestFloor: 0 },
      seen: ['t01', 3, null],
      settings: { sfx: 5, bgm: 'x' },
      run: { floor: 0, coins: 1.7, runMaxFloor: 0, allies: [{ kind: 'ghost', tier: 1 }, { kind: 'drone', tier: 9, boost: 'x' }] },
    };
    const s = parseSave(raw, opt)!;
    expect(s.savedAt).toBe(0);
    expect(s.meta.gems).toBe(0);
    expect(s.meta.levels).toEqual({ a: 2 });
    expect(s.meta.bestFloor).toBe(1);
    expect(s.seen).toEqual(['t01']);
    expect(s.carry).toBe(0);
    expect(s.settings).toEqual({ sfx: 1, bgm: 0.3 });
    expect(s.run).toEqual({
      floor: 1,
      farming: false,
      coins: 1,
      levels: {},
      runMaxFloor: 1,
      runStartFloor: 1,
      midKills: 0,
      bigKills: 0,
      allies: [{ kind: 'drone', tier: 4, boost: 1 }],
    });
  });

  it('零時質店にいるあいだは周の状態が無い', () => {
    const s = makeSave({ ...sample(), run: null });
    expect(parseSave(s, opt)!.run).toBeNull();
  });
});
