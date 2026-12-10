import { describe, expect, it } from 'vitest';
import { autoMayBattleSpin, battleSpinPrice, spinCharge, spinPrice, type SpinCostConfig } from '../src/systems/slot/spinCost';

const cfg: SpinCostConfig = { base: 10, perSpin: 0.5, floorGrowth: 0.1, rescueWhenNoUnits: true, battle: { base: 4, autoReserve: 2 } };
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

describe('戦闘中の回転（技）', () => {
  it('値段は一定で、回数の制限がない（階層の倍率だけ掛かる）', () => {
    expect(battleSpinPrice(cfg, 1)).toBe(4);
    expect(spinCharge(cfg, { ...base, left: 0, used: 9, battle: true })).toMatchObject({ ok: true, cost: 4 });
    expect(battleSpinPrice(cfg, 11)).toBe(Math.round(4 * Math.pow(1.1, 10)));
  });
  it('金貨が足りなければ回せない（無料の助けはない）', () => {
    expect(spinCharge(cfg, { ...base, coins: 3, allies: 0, battle: true })).toMatchObject({ ok: false, reason: 'noCoins' });
  });
  it('オートは次の準備の最初の2回分を残す', () => {
    const keep = spinPrice(cfg, 2, 0) + spinPrice(cfg, 2, 1);
    expect(autoMayBattleSpin(cfg, 1, keep + 4)).toBe(true);
    expect(autoMayBattleSpin(cfg, 1, keep + 3)).toBe(false);
  });
});
