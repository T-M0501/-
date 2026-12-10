import { describe, expect, it } from 'vitest';
import chars from '../../public/assets/slot-defenders/fonts/chars.txt?raw';

// 同梱の書体（public/assets/slot-defenders/fonts/game-gothic.woff2）は、使う文字だけを切り出している。
// 文章に新しい文字を足したら、slot-defenders/tools/subset-font.py で作り直す
const sources = import.meta.glob(['../data/*.json', '../src/**/*.ts', '../index.html'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('同梱の書体', () => {
  it('文章に使っている文字がすべて入っている', () => {
    const have = new Set(chars);
    const used = new Set<string>();
    for (const text of Object.values(sources)) for (const c of text) if (c.codePointAt(0)! >= 0x20) used.add(c);
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const missing = [...used].filter((c) => !have.has(c));
    expect(missing.join(''), 'slot-defenders/tools/subset-font.py を実行して書体を作り直す').toBe('');
  });
});
