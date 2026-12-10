import { describe, expect, it } from 'vitest';
import { Mixer } from '../src/systems/audio/mixer';
import audioData from '../data/audio.json';

const cfg = { maxVoices: 3, duckMs: 500, rules: { shot: { minIntervalMs: 100 }, boom: { important: true, duck: 0.5 } } };

describe('効果音の鳴らし方', () => {
  it('同じ音は minIntervalMs より短い間隔では鳴らない', () => {
    const m = new Mixer(cfg);
    expect(m.tryPlay('shot', 0, 50)).toBe(true);
    expect(m.tryPlay('shot', 50, 50)).toBe(false);
    expect(m.tryPlay('shot', 120, 50)).toBe(true);
  });
  it('同時に鳴る数には上限がある（大事な音は別）', () => {
    const m = new Mixer(cfg);
    expect(m.tryPlay('a', 0, 1000)).toBe(true);
    expect(m.tryPlay('b', 0, 1000)).toBe(true);
    expect(m.tryPlay('c', 0, 1000)).toBe(true);
    expect(m.tryPlay('d', 0, 1000)).toBe(false);
    expect(m.tryPlay('boom', 0, 1000)).toBe(true);
    // 鳴り終わればまた鳴らせる
    expect(m.tryPlay('d', 1500, 100)).toBe(true);
  });
  it('大きな音のあいだは BGM を下げ、時間がたつと戻す', () => {
    const m = new Mixer(cfg);
    expect(m.bgmLevel(0)).toBe(1);
    m.tryPlay('boom', 0, 100);
    expect(m.bgmLevel(100)).toBeCloseTo(0.5);
    expect(m.bgmLevel(600)).toBe(1);
  });
  it('audio.json の効果音はすべて作り方を持つ', () => {
    const sfx = audioData.sfx as Record<string, { dur: number }>;
    expect(Object.keys(sfx).length).toBeGreaterThan(15);
    for (const [id, s] of Object.entries(sfx)) expect(s.dur, id).toBeGreaterThan(0);
  });
});
