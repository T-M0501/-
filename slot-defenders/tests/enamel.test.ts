import { describe, expect, it } from 'vitest';
import symbolData from '../data/symbols.json';
import { applyEnamel, hslToRgb, rgbToHsl } from '../src/systems/art/enamel';

/** 一色で塗った正方形の画像 */
const solid = (size: number, rgb: [number, number, number]) => {
  const d = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < d.length; i += 4) d.set([...rgb, 255], i);
  return d;
};
const px = (d: Uint8ClampedArray, size: number, x: number, y: number) => Array.from(d.slice((y * size + x) * 4, (y * size + x) * 4 + 4));

describe('図柄の色分け', () => {
  it('HSLとRGBの変換は往復で元に戻る', () => {
    for (const rgb of [
      [0.7, 0.45, 0.2],
      [0.1, 0.8, 0.3],
      [0.5, 0.5, 0.5],
    ] as [number, number, number][]) {
      const [h, s, l] = rgbToHsl(...rgb);
      const back = hslToRgb(h, s, l);
      back.forEach((v, i) => expect(v).toBeCloseTo(rgb[i], 5));
    }
  });

  it('中心は指定の色相に寄り、縁（外側）は元の色のまま、透明度は変えない', () => {
    const size = 64;
    const brass: [number, number, number] = [170, 120, 60];
    const d = solid(size, brass);
    applyEnamel(d, size, size, { hue: 210, amount: 1, rim: 0.8 });
    const [r, , b, a] = px(d, size, 32, 32);
    expect(b).toBeGreaterThan(r); // 青っぽくなる
    expect(a).toBe(255);
    expect(px(d, size, 0, 32)).toEqual([...brass, 255]);
  });

  it('灰色の指定では色が抜ける', () => {
    const size = 32;
    const d = solid(size, [170, 120, 60]);
    applyEnamel(d, size, size, { hue: 0, amount: 1, gray: true, rim: 0.8 });
    const [r, g, b] = px(d, size, 16, 16);
    expect(r).toBe(g);
    expect(g).toBe(b);
  });

  it('ユニットの図柄は、それぞれ違う色で塗られている（同じ色が重ならない）', () => {
    const hues = symbolData.symbols
      .map((s) => (s as { enamel?: { hue: number; gray?: boolean } }).enamel)
      .filter((e): e is { hue: number } => !!e && !(e as { gray?: boolean }).gray)
      .map((e) => e.hue);
    for (let i = 0; i < hues.length; i++)
      for (let j = i + 1; j < hues.length; j++) {
        const diff = Math.abs(hues[i] - hues[j]) % 360;
        expect(Math.min(diff, 360 - diff)).toBeGreaterThanOrEqual(40);
      }
  });
});
