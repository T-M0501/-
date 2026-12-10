import { describe, expect, it } from 'vitest';
import { spinCharge, spinPrice, type SpinCostConfig } from '../src/systems/slot/spinCost';

const cfg: SpinCostConfig = { base: 10, perSpin: 0.5, floorGrowth: 0.1, rescueWhenNoUnits: true };
const base = { floor: 1, used: 0, left: 6, coins: 100, allies: 3 };

describe('spinPrice', () => {
  it('同じ階層で回すほど高くなる（10→15→20…）', () => {
    expect(spinPrice(cfg, 1, 0)).toBe(10);
    expect(spinPrice(cfg, 1, 1)).toBe(15);
    expect(spinPrice(cfg, 1, 4)).toBe(30);
  });
  it('深い階層ほど高い。最低でも1', () => {
    expect(spinPrice(cfg, 11, 0)).toBe(Math.round(10 * Math.pow(1.1, 10)));
    expect(spinPrice({ ...cfg, base: 0.1 }, 1, 0)).toBe(1);
  });
});

describe('spinCharge', () => {
  it('ふつうは値段を払う', () => {
    expect(spinCharge(cfg, base)).toEqual({ ok: true, cost: 10, price: 10, reason: null, rescue: false });
  });
  it('回数が残っていなければ回せない（金貨があっても）', () => {
    expect(spinCharge(cfg, { ...base, left: 0 })).toMatchObject({ ok: false, reason: 'noSpins' });
    expect(spinCharge(cfg, { ...base, left: 0, allies: 0, coins: 0 })).toMatchObject({ ok: false, reason: 'noSpins' });
  });
  it('足りなければ回せない。味方が0なら無料で回せる（詰まないように）', () => {
    expect(spinCharge(cfg, { ...base, coins: 9 })).toMatchObject({ ok: false, reason: 'noCoins' });
    expect(spinCharge(cfg, { ...base, coins: 9, allies: 0 })).toMatchObject({ ok: true, cost: 0, rescue: true });
    expect(spinCharge({ ...cfg, rescueWhenNoUnits: false }, { ...base, coins: 9, allies: 0 })).toMatchObject({ ok: false });
  });
});
