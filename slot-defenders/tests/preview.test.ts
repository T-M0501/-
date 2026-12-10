import { describe, expect, it } from 'vitest';
import data from '../data/presentations.json';
import { createRng } from '../src/systems/rng';
import type { SpinPlan } from '../src/systems/slot/machine';
import { pickPreview, previewCase, type PreviewConfig } from '../src/systems/slot/preview';

const cfg = data.preview as unknown as PreviewConfig;
const plan = (p: Partial<SpinPlan>): SpinPlan => ({ small: null, target: null, events: [], ...p });

describe('予告の場面', () => {
  it('役と当たりから場面を決める', () => {
    expect(previewCase(cfg, { plan: plan({}), inBonusGame: false, noticeNow: false })).toBe('none');
    expect(previewCase(cfg, { plan: plan({ small: 'suika' }), inBonusGame: false, noticeNow: false })).toBe('weakRare');
    expect(previewCase(cfg, { plan: plan({ small: 'chance' }), inBonusGame: false, noticeNow: false })).toBe('strongRare');
    const flag = plan({ events: [{ type: 'flag', bonus: 'big', withRole: null }] });
    expect(previewCase(cfg, { plan: flag, inBonusGame: false, noticeNow: false })).toBe('bonus');
    expect(previewCase(cfg, { plan: flag, inBonusGame: false, noticeNow: true })).toBe('gold');
    expect(previewCase(cfg, { plan: plan({ events: [{ type: 'notice', ceiling: true }] }), inBonusGame: false, noticeNow: false })).toBe('gold');
    expect(previewCase(cfg, { plan: flag, inBonusGame: true, noticeNow: true })).toBeNull();
  });
  it('金はボーナスの即告知と天井のときだけ。はずれの回はほとんど何も出ない', () => {
    const rng = createRng(5);
    let none = 0;
    for (let i = 0; i < 5000; i++) {
      const c = pickPreview(cfg, { plan: plan({}), inBonusGame: false, noticeNow: false }, rng);
      expect(c).not.toBe('gold');
      if (c === null) none++;
    }
    expect(none / 5000).toBeGreaterThan(0.85);
    for (const small of ['suika', 'chance', null]) {
      for (let i = 0; i < 500; i++) expect(pickPreview(cfg, { plan: plan({ small }), inBonusGame: false, noticeNow: false }, rng)).not.toBe('gold');
    }
    const flag = plan({ events: [{ type: 'flag', bonus: 'big', withRole: null }] });
    expect(pickPreview(cfg, { plan: flag, inBonusGame: false, noticeNow: true }, rng)).toBe('gold');
  });
});
