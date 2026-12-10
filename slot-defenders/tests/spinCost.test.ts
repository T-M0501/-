import { describe, expect, it } from 'vitest';
import { betCharge, spinCharge, spinPrice, type SpinCostConfig } from '../src/systems/slot/spinCost';

const cfg: SpinCostConfig = { base: 2, perSpin: 0.5, floorGrowth: 0.1, freeReplay: true, freeInBonus: true, rescueWhenNoUnits: true, rescueInPrep: true };
const base = { floor: 1, paidSpins: 0, coins: 100, replay: false, inBonus: false, allies: 3, inPrep: false };

describe('spinPrice', () => {
  it('同じ階層で回すほど高くなる', () => {
    expect(spinPrice(cfg, 1, 0)).toBe(2);
    expect(spinPrice(cfg, 1, 2)).toBe(4);
    expect(spinPrice(cfg, 1, 4)).toBe(6);
  });
  it('深い階層ほど高い。最低でも1', () => {
    expect(spinPrice(cfg, 11, 0)).toBe(Math.round(2 * Math.pow(1.1, 10)));
    expect(spinPrice({ ...cfg, base: 0.1 }, 1, 0)).toBe(1);
  });
});

describe('spinCharge', () => {
  it('ふつうは値段を払い、回数に数える', () => {
    expect(spinCharge(cfg, base)).toEqual({ ok: true, cost: 2, price: 2, counts: true, free: null });
  });
  it('再始動の次とボーナス中は無料で、数えない', () => {
    expect(spinCharge(cfg, { ...base, replay: true })).toMatchObject({ ok: true, cost: 0, counts: false, free: 'replay' });
    expect(spinCharge(cfg, { ...base, inBonus: true })).toMatchObject({ ok: true, cost: 0, counts: false, free: 'bonus' });
  });
  it('足りなければ回せない。味方が0なら無料、準備中なら全部払って回せる', () => {
    expect(spinCharge(cfg, { ...base, coins: 1 })).toMatchObject({ ok: false, cost: 2 });
    expect(spinCharge(cfg, { ...base, coins: 1, allies: 0 })).toMatchObject({ ok: true, cost: 0, free: 'rescue' });
    // 準備中は、持っているコインを全部払って回す（強化で使い切って無料にする抜け道をふさぐ）
    expect(spinCharge(cfg, { ...base, coins: 1, inPrep: true })).toMatchObject({ ok: true, cost: 1, counts: true, free: 'rescue' });
    expect(spinCharge({ ...cfg, rescueWhenNoUnits: false }, { ...base, coins: 1, allies: 0 }).ok).toBe(false);
  });
});

describe('betCharge（倍掛け）', () => {
  const bets = [
    { id: 'x1', name: '等倍', costMult: 1, rareMult: 1 },
    { id: 'x2', name: '倍掛け', costMult: 2, rareMult: 1.5 },
  ];
  it('倍掛けは2倍払う', () => {
    expect(betCharge(cfg, base, bets, 1, 0)).toEqual({ charge: expect.objectContaining({ cost: 4, ok: true }), bet: 1, fellBack: false });
  });
  it('払えなければ等倍に下げる', () => {
    expect(betCharge(cfg, { ...base, coins: 3 }, bets, 1, 0)).toMatchObject({ charge: { cost: 2, ok: true }, bet: 0, fellBack: true });
  });
  it('再始動の次は前の賭け方を引き継ぎ、助けの無料は等倍', () => {
    expect(betCharge(cfg, { ...base, replay: true }, bets, 0, 1)).toMatchObject({ charge: { cost: 0 }, bet: 1 });
    expect(betCharge(cfg, { ...base, coins: 0, inPrep: true }, bets, 1, 0)).toMatchObject({ charge: { cost: 0, free: 'rescue' }, bet: 0 });
    // 味方0で、等倍は払えるが倍掛けは払えない：無料にはせず、等倍で払う
    expect(betCharge(cfg, { ...base, coins: 3, allies: 0 }, bets, 1, 0)).toMatchObject({ charge: { cost: 2, free: null }, bet: 0, fellBack: true });
  });
  it('等倍でも払えなければ回せない', () => {
    expect(betCharge(cfg, { ...base, coins: 1 }, bets, 1, 0)).toMatchObject({ charge: { ok: false }, bet: 1 });
  });
});
