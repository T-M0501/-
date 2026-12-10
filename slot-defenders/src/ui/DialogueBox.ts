import Phaser from 'phaser';
import { parseRuby, splitLines, type DialogueLine } from '../systems/dialogue/dialogue';

export interface DialogueBoxOptions {
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  rubySize: number;
  nameSize: number;
  durationMs: number;
  /** くり返しの台詞を受け付ける、待ちの数の上限 */
  maxQueueForRepeat: number;
  fontFamily: string;
  depth: number;
  speakers: Record<string, { name: string; color: string }>;
}

/**
 * 台詞の吹き出し。台詞を順番に出し、時間がたつかタップで次へ進む。
 * 放置ゲームなので、ゲームは止めない。
 */
export class DialogueBox {
  private readonly container: Phaser.GameObjects.Container;
  private readonly body: Phaser.GameObjects.Container;
  private readonly nameText: Phaser.GameObjects.Text;
  private queue: DialogueLine[] = [];
  private remaining = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly opt: DialogueBoxOptions,
  ) {
    const o = opt;
    this.container = scene.add.container(0, 0).setDepth(o.depth).setVisible(false);
    const bg = scene.add
      .rectangle(o.left, o.top, o.width, o.height, 0x0e0b08, 0.9)
      .setOrigin(0, 0)
      .setStrokeStyle(3, 0xd9a441)
      .setInteractive({ useHandCursor: true });
    bg.on('pointerdown', () => this.next());
    this.nameText = scene.add.text(o.left + 16, o.top + 8, '', {
      fontFamily: o.fontFamily,
      fontSize: `${o.nameSize}px`,
      color: '#f5c96a',
    });
    this.body = scene.add.container(0, 0);
    const hint = scene.add
      .text(o.left + o.width - 12, o.top + o.height - 8, '▼', { fontFamily: o.fontFamily, fontSize: '18px', color: '#c9b48a' })
      .setOrigin(1, 1);
    this.container.add([bg, this.nameText, this.body, hint]);
  }

  get isShowing(): boolean {
    return this.container.visible;
  }

  push(lines: readonly DialogueLine[]): void {
    if (lines.length === 0) return;
    // くり返しの台詞は、待ちが溜まっていたら出さない（遅れて出ると場面とずれるため）
    const keep = lines.filter((l) => l.once || this.queue.length < this.opt.maxQueueForRepeat);
    this.queue.push(...keep);
    if (!this.isShowing) this.next();
  }

  /** 吹き出しの上端を移す（強化の画面と重ならないように） */
  moveTop(top: number): void {
    this.container.y = top - this.opt.top;
  }

  update(dtMs: number): void {
    if (!this.isShowing) return;
    this.remaining -= dtMs;
    if (this.remaining <= 0) this.next();
  }

  private next(): void {
    const line = this.queue.shift();
    if (!line) {
      this.container.setVisible(false);
      return;
    }
    const sp = this.opt.speakers[line.speaker] ?? { name: line.speaker, color: '#f5c96a' };
    this.nameText.setText(sp.name).setColor(sp.color);
    this.renderBody(line.text);
    this.remaining = this.opt.durationMs;
    this.container.setVisible(true);
  }

  /** 1行ずつ、文字の部分とフリガナの部分を横に並べて描く */
  private renderBody(text: string): void {
    const o = this.opt;
    this.body.removeAll(true);
    const lineHeight = o.fontSize + o.rubySize + 6;
    const firstBaseline = o.top + 8 + o.nameSize + 6 + o.rubySize + 2;
    splitLines(text).forEach((row, i) => {
      let x = o.left + 24;
      const y = firstBaseline + i * lineHeight;
      for (const seg of parseRuby(row)) {
        const t = this.scene.add.text(x, y, seg.text, { fontFamily: o.fontFamily, fontSize: `${o.fontSize}px`, color: '#fff2d0' });
        this.body.add(t);
        if (seg.ruby) {
          const r = this.scene.add
            .text(x + t.width / 2, y, seg.ruby, { fontFamily: o.fontFamily, fontSize: `${o.rubySize}px`, color: '#e8d3a5' })
            .setOrigin(0.5, 1);
          this.body.add(r);
        }
        x += t.width;
      }
    });
  }
}
