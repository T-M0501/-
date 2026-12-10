// 台詞の選び方とフリガナの読み取り。Phaserに依存しない。

import type { Rng } from '../rng';

export interface RubySegment {
  text: string;
  /** フリガナ（なければ undefined） */
  ruby?: string;
}

/**
 * 台詞の1行を、フリガナつきの部分とそれ以外に分ける。
 * 記法：[漢字|よみ]  例：「[歯車貨|はぐるまか]が落ちる」
 */
export function parseRuby(line: string): RubySegment[] {
  const out: RubySegment[] = [];
  const re = /\[([^\]|]+)\|([^\]]+)\]/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    out.push({ text: m[1], ruby: m[2] });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

/** フリガナの記法を取り除いた、表示される文字だけの文 */
export function plainText(line: string): string {
  return parseRuby(line)
    .map((s) => s.text)
    .join('');
}

/** 台詞の本文を行に分ける（\n で改行） */
export function splitLines(text: string): string[] {
  return text.split('\n');
}

export interface DialogueLine {
  id: string;
  trigger: string;
  speaker: string;
  text: string;
  /** true なら一度出したら二度と出さない（チュートリアル） */
  once: boolean;
}

/** きっかけ（trigger）に合う台詞を返す。once の台詞は一度だけ */
export class DialogueBook {
  private seen = new Set<string>();

  constructor(private readonly lines: readonly DialogueLine[]) {}

  take(trigger: string): DialogueLine[] {
    const out: DialogueLine[] = [];
    for (const l of this.lines) {
      if (l.trigger !== trigger) continue;
      if (l.once && this.seen.has(l.id)) continue;
      this.seen.add(l.id);
      out.push(l);
    }
    return out;
  }

  /** 候補の中から1つだけ選ぶ（同じ状況の台詞がいくつかあるとき）。一度きりの台詞は、まだ出していないものだけ */
  takeOne(trigger: string, rng: Rng): DialogueLine[] {
    const c = this.lines.filter((l) => l.trigger === trigger && !(l.once && this.seen.has(l.id)));
    if (c.length === 0) return [];
    const l = rng.pick(c);
    this.seen.add(l.id);
    return [l];
  }

  /** まだ出していないチュートリアルがあるか */
  hasUnseen(trigger: string): boolean {
    return this.lines.some((l) => l.trigger === trigger && !(l.once && this.seen.has(l.id)));
  }

  /** 保存しておいた「出した台詞」を戻す */
  restoreSeen(ids: readonly string[]): void {
    for (const id of ids) this.seen.add(id);
  }

  /** 出した台詞のID（セーブ用） */
  get seenIds(): string[] {
    return [...this.seen];
  }
}
