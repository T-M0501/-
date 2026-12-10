import Phaser from 'phaser';

export interface ResultFxLayout {
  flyMs: number;
  stagger: number;
  orbRadius: number;
  arcHeight: number;
  colors: { unit: string; coin: string; junk: string; jam: string };
  role: { x: number; y: number; fontSize: number; /** これより広い名前は縮める */ maxWidth?: number };
  junkGauge: { x: number; y: number; size: number; gap: number; fontSize: number };
}

type Point = { x: number; y: number };

/**
 * 出目で何が起きたかを見せる：図柄の窓から、行き先（戦場・金貨・防壁・ボス）へ光の玉が飛ぶ。
 * 珍しい役の名前を台の上に出す。ガラクタの溜まり具合（防壁まであと何個）を見せる
 */
export class ResultFx {
  private gaugeStart = 0;
  private readonly junkBoxes: Phaser.GameObjects.Rectangle[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly L: ResultFxLayout,
    private readonly font: string,
    private readonly depth: number,
    junkPerWall: number,
  ) {
    const G = L.junkGauge;
    // 防壁を使わない（行軍）ときは、ゲージを出さない
    if (junkPerWall <= 0) return;
    const label = scene.add
      .text(G.x, G.y, '防壁', { fontFamily: font, fontSize: `${G.fontSize}px`, color: '#d9c7a0', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0, 0.5)
      .setDepth(depth);
    // 四角は「防壁」の文字の右から並べる（書体で文字の幅が変わっても重ならないように）
    this.gaugeStart = G.x + label.width + G.gap * 2 + G.size / 2;
    for (let i = 0; i < junkPerWall; i++) {
      const box = scene.add
        .rectangle(this.gaugeStart + i * (G.size + G.gap), G.y, G.size, G.size, 0x8a6a3a, 0.15)
        .setStrokeStyle(2, 0xd9c7a0)
        .setDepth(depth);
      this.junkBoxes.push(box);
    }
  }

  get junkTarget(): Point {
    const G = this.L.junkGauge;
    return { x: this.gaugeStart + G.size, y: G.y };
  }

  /** ガラクタの溜まり具合 */
  setJunk(n: number): void {
    this.junkBoxes.forEach((b, i) => b.setFillStyle(0x8a6a3a, i < n ? 1 : 0.15));
  }

  /** 光の玉を、from から to へ弧を描いて飛ばす。着いたら onArrive */
  fly(from: Point, to: Point, kind: keyof ResultFxLayout['colors'] | number, index = 0, onArrive?: () => void): void {
    const L = this.L;
    const color = typeof kind === 'number' ? kind : Number(L.colors[kind]);
    const orb = this.scene.add.circle(from.x, from.y, L.orbRadius, color, 1).setDepth(this.depth + 5).setBlendMode(Phaser.BlendModes.ADD);
    const glow = this.scene.add.circle(from.x, from.y, L.orbRadius * 2.2, color, 0.35).setDepth(this.depth + 4).setBlendMode(Phaser.BlendModes.ADD);
    const midX = (from.x + to.x) / 2;
    const midY = Math.min(from.y, to.y) - L.arcHeight;
    const curve = new Phaser.Curves.QuadraticBezier(new Phaser.Math.Vector2(from.x, from.y), new Phaser.Math.Vector2(midX, midY), new Phaser.Math.Vector2(to.x, to.y));
    const t = { v: 0 };
    this.scene.tweens.add({
      targets: t,
      v: 1,
      delay: index * L.stagger,
      duration: L.flyMs,
      ease: 'Sine.easeIn',
      onUpdate: () => {
        const p = curve.getPoint(t.v);
        orb.setPosition(p.x, p.y);
        glow.setPosition(p.x, p.y);
      },
      onComplete: () => {
        orb.destroy();
        glow.destroy();
        this.burst(to, color);
        onArrive?.();
      },
    });
  }

  /** 着いた所で、輪が広がって消える */
  burst(at: Point, color: number): void {
    const ring = this.scene.add.circle(at.x, at.y, 8).setStrokeStyle(4, color, 1).setDepth(this.depth + 5);
    this.scene.tweens.add({ targets: ring, scale: 3, alpha: 0, duration: 320, onComplete: () => ring.destroy() });
  }

  /** 珍しい役の名前を、台の上に大きく出す */
  showRole(name: string, color: string): void {
    const R = this.L.role;
    const t = this.scene.add
      .text(R.x, R.y, name, { fontFamily: this.font, fontSize: `${R.fontSize}px`, color, stroke: '#000', strokeThickness: 8 })
      .setOrigin(0.5)
      .setDepth(this.depth + 6)
      .setAlpha(0);
    // 長い名前は、スロット台の幅に収まるように縮める
    const fit = Math.min(1, (R.maxWidth ?? 380) / t.width);
    t.setScale(0.4 * fit);
    this.scene.tweens.chain({
      targets: t,
      tweens: [
        { scale: 1.1 * fit, alpha: 1, duration: 180, ease: 'Back.easeOut' },
        { scale: fit, duration: 500 },
        { alpha: 0, y: R.y - 30, duration: 300 },
      ],
      onComplete: () => t.destroy(),
    });
  }

  /** リールが止まったときの、窓の一瞬の光 */
  /** レア役の決まった止まり方：図柄の縁がビカッと光り、数回またたく */
  rareFrame(rect: Phaser.Geom.Rectangle, color: number, pulses: number, ms: number): void {
    const d = this.depth + 2;
    const glow = this.scene.add
      .rectangle(rect.centerX, rect.centerY, rect.width + 10, rect.height + 10)
      .setStrokeStyle(14, color, 0.45)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(d);
    const edge = this.scene.add
      .rectangle(rect.centerX, rect.centerY, rect.width, rect.height)
      .setStrokeStyle(5, 0xffffff, 1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(d + 1);
    const fill = this.scene.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height, color, 0.5).setBlendMode(Phaser.BlendModes.ADD).setDepth(d);
    this.scene.tweens.add({ targets: fill, alpha: 0, duration: ms * 0.8, onComplete: () => fill.destroy() });
    for (const g of [glow, edge]) g.setScale(1.12);
    this.scene.tweens.add({ targets: [glow, edge], scale: 1, duration: 160, ease: 'Back.easeOut' });
    this.scene.tweens.add({
      targets: [glow, edge],
      alpha: { from: 1, to: 0.25 },
      duration: ms / 2,
      yoyo: true,
      repeat: pulses - 1,
      onComplete: () => {
        glow.destroy();
        edge.destroy();
      },
    });
  }

  stopFlash(rect: Phaser.Geom.Rectangle): void {
    const r = this.scene.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height, 0xffffff, 0.28).setDepth(this.depth - 1);
    this.scene.tweens.add({ targets: r, alpha: 0, duration: 140, onComplete: () => r.destroy() });
  }
}
