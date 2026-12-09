import Phaser from 'phaser';
import type { BattleEvent, Fighter } from '../systems/battle/battle';

export interface BattleViewOptions {
  /** 種類ごとの表示の高さ（px） */
  displayHeight: (side: Fighter['side'], kind: string) => number;
  tierScaleStep: number;
  fontFamily: string;
}

interface FighterSprite {
  img: Phaser.GameObjects.Image;
  bar: Phaser.GameObjects.Rectangle;
  barBg: Phaser.GameObjects.Rectangle;
  height: number;
}

/** 戦闘の表示。ロジック（Battle）の状態を毎フレーム写すだけ */
export class BattleView {
  private sprites = new Map<number, FighterSprite>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly opt: BattleViewOptions,
  ) {}

  sync(fighters: readonly Fighter[]): void {
    const alive = new Set<number>();
    for (const f of fighters) {
      alive.add(f.id);
      const s = this.sprites.get(f.id) ?? this.create(f);
      s.img.setPosition(f.x, f.y);
      s.img.setDepth(f.y);
      const w = 44;
      const top = f.y - s.height - 6;
      s.barBg.setPosition(f.x - w / 2, top).setDepth(f.y + 0.1);
      s.bar.setPosition(f.x - w / 2, top).setDepth(f.y + 0.2);
      s.bar.width = w * Math.max(0, f.hp / f.maxHp);
    }
    for (const [id, s] of this.sprites) {
      if (!alive.has(id)) this.remove(id, s);
    }
  }

  /** 攻撃の線、倒れたときのコインなど、一瞬の表示 */
  playEvents(events: readonly BattleEvent[]): void {
    for (const e of events) {
      if (e.type === 'attack') this.tracer(e.x1, e.y1, e.x2, e.y2, e.side === 'ally' ? 0xffd36b : 0xff5040, e.splash);
      else if (e.type === 'death' && e.side === 'enemy' && e.coins > 0) this.popText(e.x, e.y - 40, `+${e.coins}`, '#f5c96a');
    }
  }

  clear(): void {
    for (const [id, s] of this.sprites) this.remove(id, s);
  }

  private create(f: Fighter): FighterSprite {
    const key = f.side === 'ally' ? `unit_${f.kind}` : `enemy_${f.kind}`;
    const height = this.opt.displayHeight(f.side, f.kind) * (1 + (f.tier - 1) * this.opt.tierScaleStep);
    const img = this.scene.add.image(f.x, f.y, key).setOrigin(0.5, 1);
    img.setScale(height / img.height);
    if (f.side === 'ally' && f.tier >= 3) img.setTint(0xffe6a0);
    const color = f.side === 'ally' ? 0x6fd36f : 0xe0533a;
    const barBg = this.scene.add.rectangle(0, 0, 44, 5, 0x000000, 0.7).setOrigin(0, 0.5);
    const bar = this.scene.add.rectangle(0, 0, 44, 5, color).setOrigin(0, 0.5);
    // 出てきたときに少し弾む
    img.setAlpha(0);
    this.scene.tweens.add({ targets: img, alpha: 1, duration: 200 });
    const s = { img, bar, barBg, height };
    this.sprites.set(f.id, s);
    return s;
  }

  private remove(id: number, s: FighterSprite): void {
    this.sprites.delete(id);
    s.bar.destroy();
    s.barBg.destroy();
    this.scene.tweens.add({ targets: s.img, alpha: 0, y: s.img.y + 10, duration: 300, onComplete: () => s.img.destroy() });
  }

  private tracer(x1: number, y1: number, x2: number, y2: number, color: number, splash: number): void {
    const g = this.scene.add.graphics().setDepth(2000);
    // 体の中ほどから撃つ
    g.lineStyle(3, color, 0.9).lineBetween(x1, y1 - 30, x2, y2 - 30);
    if (splash > 0) g.lineStyle(3, color, 0.7).strokeCircle(x2, y2 - 30, splash);
    this.scene.tweens.add({ targets: g, alpha: 0, duration: 160, onComplete: () => g.destroy() });
  }

  popText(x: number, y: number, text: string, color: string): void {
    const t = this.scene.add
      .text(x, y, text, { fontFamily: this.opt.fontFamily, fontSize: '26px', color, stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(2100);
    this.scene.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 800, onComplete: () => t.destroy() });
  }
}
