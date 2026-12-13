import { describe, it, expect } from 'vitest';
import { loadBest, saveBest } from '../js/storage.js';
import { createRng } from '../js/rng.js';

const memStorage = () => {
  const m = {};
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } };
};

describe('ハイスコアの保存', () => {
  it('はじめは0', () => {
    expect(loadBest(memStorage(), 'k')).toBe(0);
  });
  it('高いスコアだけ保存し、新記録かどうかを返す', () => {
    const st = memStorage();
    expect(saveBest(st, 'k', 30)).toEqual({ best: 30, isNew: true });
    expect(saveBest(st, 'k', 10)).toEqual({ best: 30, isNew: false });
    expect(loadBest(st, 'k')).toBe(30);
  });
  it('保存できない端末でも止まらない', () => {
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(loadBest(broken, 'k')).toBe(0);
    expect(saveBest(broken, 'k', 5).best).toBe(5);
  });
  it('壊れた値は0として扱う', () => {
    const st = memStorage();
    st.setItem('k', 'abc');
    expect(loadBest(st, 'k')).toBe(0);
  });
});

describe('シード付き乱数', () => {
  it('同じシードなら同じ並び、違うシードなら違う並び', () => {
    const a = createRng(7), b = createRng(7), c = createRng(8);
    const sa = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(sa);
  });
  it('0以上1未満、int は範囲内', () => {
    const r = createRng(1);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      const n = r.int(5);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(5);
    }
  });
});
