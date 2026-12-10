import { describe, expect, it } from 'vitest';
import { newMetaState } from '../src/systems/meta/meta';
import { makeSave, parseSave, SAVE_VERSION, type ParseOptions } from '../src/systems/save/save';
import { SlotMachine, type BonusDef, type LotteryConfig } from '../src/systems/slot/machine';
import type { BonusType, SlotConfig } from '../src/systems/slot/slot';
import { createRng } from '../src/systems/rng';
import slotData from '../data/slot.json';

const opt: ParseOptions = { defaultSettings: { sfx: 0.6, bgm: 0.3 }, stages: ['works', 'steam', 'prelude'] };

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
      slot: {
        mode: 'high',
        stage: 'steam',
        carried: 'big',
        noticed: true,
        preludeLeft: 0,
        preludeReal: false,
        pendingNotice: false,
        gamesSinceBonus: 432,
        bonusGame: null,
      },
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

  it('版1のデータは、スロットの状態と設定を初期値で埋めて読む', () => {
    const v1 = JSON.parse(JSON.stringify(sample()));
    v1.version = 1;
    delete v1.settings;
    delete v1.run.slot;
    const s = parseSave(v1, opt)!;
    expect(s.version).toBe(SAVE_VERSION);
    expect(s.settings).toEqual(opt.defaultSettings);
    expect(s.run!.slot).toBeNull();
    expect(s.meta.gems).toBe(42);
  });

  it('壊れた項目は初期値にする', () => {
    const raw = {
      version: SAVE_VERSION,
      savedAt: 'きのう',
      meta: { gems: -5, levels: { a: 2, b: 'x', c: -1 }, bestFloor: 0 },
      seen: ['t01', 3, null],
      settings: { sfx: 5, bgm: 'x' },
      run: { floor: 0, coins: 1.7, runMaxFloor: 0, slot: { mode: 'ultra', stage: 'works' } },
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
      slot: null,
    });
  });

  it('知らないステージのスロットの状態は捨てる', () => {
    const raw = JSON.parse(JSON.stringify(sample()));
    raw.run.slot.stage = 'nowhere';
    expect(parseSave(raw, opt)!.run!.slot).toBeNull();
  });

  it('零時質店にいるあいだは周の状態が無い', () => {
    const s = makeSave({ ...sample(), run: null });
    expect(parseSave(s, opt)!.run).toBeNull();
  });
});

describe('スロットの内部状態の保存', () => {
  const config = slotData as unknown as SlotConfig;
  const lottery = slotData.lottery as unknown as LotteryConfig;
  const bonus = slotData.bonus as Record<BonusType, BonusDef>;
  const rare = new Set(config.roles.filter((r) => r.rare).map((r) => r.id));
  const make = () => new SlotMachine(lottery, bonus, rare, { big: 'big', reg: 'reg' });

  it('取り出した状態を戻すと、その後の抽選まで同じになる', () => {
    const a = make();
    const rng = createRng(7);
    for (let i = 0; i < 300; i++) {
      a.beginSpin(rng);
      a.endSpin(rng, a.carried && rng.chance(0.5) ? a.carried : null);
    }
    const b = make();
    b.restore(JSON.parse(JSON.stringify(a.snapshot())));
    expect(b.snapshot()).toEqual(a.snapshot());
    const ra = createRng(99);
    const rb = createRng(99);
    for (let i = 0; i < 200; i++) {
      const pa = a.beginSpin(ra);
      const pb = b.beginSpin(rb);
      expect(pb).toEqual(pa);
      const hit = ra.chance(0.5);
      rb.chance(0.5);
      a.endSpin(ra, hit ? a.carried : null);
      b.endSpin(rb, hit ? b.carried : null);
    }
  });
});
