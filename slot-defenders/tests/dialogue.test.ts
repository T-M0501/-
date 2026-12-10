import { describe, expect, it } from 'vitest';
import { DialogueBook, parseRuby, plainText, splitLines, type DialogueLine } from '../src/systems/dialogue/dialogue';
import { createRng } from '../src/systems/rng';
import dialogueData from '../data/dialogue.json';

const lines = dialogueData.lines as DialogueLine[];

describe('フリガナ', () => {
  it('[漢字|よみ] を分けて読む', () => {
    expect(parseRuby('倒すと[歯車貨|はぐるまか]が落ちる。')).toEqual([
      { text: '倒すと' },
      { text: '歯車貨', ruby: 'はぐるまか' },
      { text: 'が落ちる。' },
    ]);
  });
  it('フリガナがなければそのまま1つ', () => {
    expect(parseRuby('起きな、回し手。')).toEqual([{ text: '起きな、回し手。' }]);
  });
  it('1行に複数あっても読める', () => {
    expect(parseRuby('[歯車貨|はぐるまか]と[蒸気結晶|じょうきけっしょう]')).toHaveLength(3);
  });
  it('表示される文字だけを取り出せる', () => {
    expect(plainText('[歯車貨|はぐるまか]が落ちる')).toBe('歯車貨が落ちる');
  });
});

describe('台詞のデータ', () => {
  it('IDが重複しない', () => {
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
  });
  it('話し手はすべて定義済み', () => {
    for (const l of lines) expect(Object.keys(dialogueData.speakers)).toContain(l.speaker);
  });
  it('スマホで読めるよう、2行以内・1行20文字以内', () => {
    for (const l of lines) {
      const rows = splitLines(l.text);
      expect(rows.length, l.id).toBeLessThanOrEqual(2);
      for (const r of rows) expect(plainText(r).length, `${l.id}: ${r}`).toBeLessThanOrEqual(20);
    }
  });
  it('歯車貨にはかならずフリガナが付いている', () => {
    for (const l of lines) {
      const bare = l.text.replace(/\[歯車貨\|はぐるまか\]/g, '');
      expect(bare.includes('歯車貨'), l.id).toBe(false);
    }
  });
});

describe('台詞の選び方', () => {
  const book = () =>
    new DialogueBook([
      { id: 'a', trigger: 'x', speaker: 'teko', text: '1', once: true },
      { id: 'b', trigger: 'x', speaker: 'teko', text: '2', once: true },
      { id: 'c', trigger: 'y', speaker: 'gatan', text: '3', once: false },
    ]);
  it('チュートリアル（once）は一度だけ', () => {
    const d = book();
    expect(d.take('x').map((l) => l.id)).toEqual(['a', 'b']);
    expect(d.take('x')).toEqual([]);
    expect(d.hasUnseen('x')).toBe(false);
  });
  it('くり返しの台詞は毎回出る', () => {
    const d = book();
    expect(d.take('y')).toHaveLength(1);
    expect(d.take('y')).toHaveLength(1);
  });
});

describe('台詞を1つだけ選ぶ', () => {
  const lines: DialogueLine[] = [
    { id: 'a', trigger: 'pool', speaker: 'dross', once: false, text: 'A' },
    { id: 'b', trigger: 'pool', speaker: 'dross', once: false, text: 'B' },
    { id: 'c', trigger: 'one', speaker: 'dross', once: true, text: 'C' },
  ];

  it('候補から1つだけ返し、いくつか回すと両方出る', () => {
    const book = new DialogueBook(lines);
    const rng = createRng(1);
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const r = book.takeOne('pool', rng);
      expect(r).toHaveLength(1);
      seen.add(r[0].id);
    }
    expect(seen).toEqual(new Set(['a', 'b']));
  });

  it('一度きりの台詞は二度目は出ない', () => {
    const book = new DialogueBook(lines);
    const rng = createRng(2);
    expect(book.takeOne('one', rng)).toHaveLength(1);
    expect(book.takeOne('one', rng)).toHaveLength(0);
  });
});
