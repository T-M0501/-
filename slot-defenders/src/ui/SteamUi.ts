import Phaser from 'phaser';

/**
 * スチームパンクのボタン部品（画像を使わず、図形で描く）。
 * 暗い鉄の板・真鍮の縁・リベット・彫ったような文字。押すと沈む。
 * 色と大きさは layout.json の steamUi。
 */
export interface SteamTheme {
  plate: string;
  plateHi: string;
  brass: string;
  brassDark: string;
  rivet: string;
  text: string;
  textStroke: string;
  textGlint: string;
  lampOn: string;
  lampOff: string;
  /** 押したときに沈む量 */
  pressPx: number;
  corner: number;
  rim: number;
  rivetRadius: number;
}

const col = (s: string): number => Number(s);

/** 鉄の板を描く（中心が 0,0） */
function drawPlate(g: Phaser.GameObjects.Graphics, t: SteamTheme, w: number, h: number, pressed = false): void {
  const r = Math.min(t.corner, h / 2 - 1);
  const rim = t.rim;
  g.clear();
  if (!pressed) g.fillStyle(0x000000, 0.45).fillRoundedRect(-w / 2 + 3, -h / 2 + 5, w, h, r);
  g.fillStyle(col(t.brassDark), 1).fillRoundedRect(-w / 2, -h / 2, w, h, r);
  g.fillStyle(col(t.brass), 1).fillRoundedRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, Math.max(1, r - 2));
  const ir = Math.max(1, r - rim);
  g.fillStyle(col(t.plate), 1).fillRoundedRect(-w / 2 + rim, -h / 2 + rim, w - rim * 2, h - rim * 2, ir);
  // 上半分に鈍い光
  g.fillStyle(col(t.plateHi), pressed ? 0.25 : 0.55).fillRoundedRect(-w / 2 + rim, -h / 2 + rim, w - rim * 2, (h - rim * 2) * 0.42, {
    tl: ir,
    tr: ir,
    bl: 0,
    br: 0,
  });
  // 四隅のリベット
  const rx = w / 2 - rim - t.rivetRadius - 3;
  const ry = h / 2 - rim - t.rivetRadius - 3;
  if (rx > 8 && ry > 4) {
    for (const [x, y] of [
      [-rx, -ry],
      [rx, -ry],
      [-rx, ry],
      [rx, ry],
    ]) {
      g.fillStyle(col(t.brassDark), 1).fillCircle(x, y + 1, t.rivetRadius);
      g.fillStyle(col(t.rivet), 1).fillCircle(x, y, t.rivetRadius - 1);
      g.fillStyle(0xffffff, 0.5).fillCircle(x - 1, y - 1, 1.2);
    }
  }
}

/** 彫ったような文字 */
function engraved(scene: Phaser.Scene, t: SteamTheme, x: number, y: number, label: string, font: string, size: number): Phaser.GameObjects.Text {
  return scene.add
    .text(x, y, label, { fontFamily: font, fontSize: `${size}px`, color: t.text, stroke: t.textStroke, strokeThickness: Math.max(2, size / 9) })
    .setShadow(0, 2, t.textGlint, 0, false, true)
    .setOrigin(0.5);
}

/** ランプ（点くと光ってゆっくり明滅する） */
class Lamp {
  private readonly base: Phaser.GameObjects.Arc;
  private readonly glow: Phaser.GameObjects.Arc;
  private lit = false;
  constructor(
    private readonly scene: Phaser.Scene,
    private readonly t: SteamTheme,
    parent: Phaser.GameObjects.Container,
    x: number,
    y: number,
    r: number,
  ) {
    const rim = scene.add.circle(x, y, r + 3, col(t.brassDark));
    this.base = scene.add.circle(x, y, r, col(t.lampOff));
    this.glow = scene.add.circle(x, y, r * 2, col(t.lampOn), 0.35).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    const glint = scene.add.circle(x - r * 0.35, y - r * 0.35, r * 0.3, 0xffffff, 0.45);
    parent.add([rim, this.base, this.glow, glint]);
  }
  set(on: boolean): void {
    if (on === this.lit) return;
    this.lit = on;
    this.base.setFillStyle(col(on ? this.t.lampOn : this.t.lampOff));
    this.scene.tweens.killTweensOf(this.glow);
    this.glow.setVisible(on).setAlpha(0.45);
    if (on) this.scene.tweens.add({ targets: this.glow, alpha: 0.15, duration: 700, yoyo: true, repeat: -1 });
  }
}

/** 押したら沈んで、離したら戻る。押した瞬間に onTap */
function pressable(scene: Phaser.Scene, c: Phaser.GameObjects.Container, w: number, h: number, press: number, onTap: () => void, onPress?: (down: boolean) => void): void {
  const y0 = c.y;
  c.setSize(w, h).setInteractive({ useHandCursor: true });
  const up = () => {
    c.y = y0;
    onPress?.(false);
  };
  c.on('pointerdown', () => {
    c.y = y0 + press;
    onPress?.(true);
    onTap();
  });
  c.on('pointerup', up);
  c.on('pointerout', up);
  scene.input.on('gameout', up);
}

export interface PlateOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  font: string;
  fontSize: number;
  depth: number;
  /** 'menu' なら ☰ の3本線を描く */
  icon?: 'menu';
}

/** 四角い鉄の板のボタン（強化・☰・◀拠点 など） */
export class PlateButton {
  readonly container: Phaser.GameObjects.Container;
  readonly text: Phaser.GameObjects.Text | null;
  constructor(scene: Phaser.Scene, t: SteamTheme, o: PlateOptions, onTap: () => void) {
    const g = scene.add.graphics();
    drawPlate(g, t, o.w, o.h);
    this.container = scene.add.container(o.x, o.y, [g]).setDepth(o.depth);
    this.text = null;
    if (o.icon === 'menu') {
      const bars = scene.add.graphics();
      const bw = o.w * 0.44;
      for (const dy of [-1, 0, 1]) {
        const y = dy * o.h * 0.17;
        bars.fillStyle(0x000000, 0.6).fillRoundedRect(-bw / 2, y - 3 + 2, bw, 6, 3);
        bars.fillStyle(col(t.brass), 1).fillRoundedRect(-bw / 2, y - 3, bw, 6, 3);
      }
      this.container.add(bars);
    } else if (o.label !== undefined) {
      this.text = engraved(scene, t, 0, 0, o.label, o.font, o.fontSize);
      this.container.add(this.text);
    }
    pressable(scene, this.container, o.w, o.h, t.pressPx, onTap, (down) => drawPlate(g, t, o.w, o.h, down));
  }
  setLabel(s: string): void {
    this.text?.setText(s);
  }
}

export interface SpinOptions {
  x: number;
  y: number;
  radius: number;
  teeth: number;
  tagY: number;
  tagWidth: number;
  tagHeight: number;
  font: string;
  fontSize: number;
  tagFontSize: number;
  depth: number;
}

/** スピン：歯車の縁の丸い真鍮ボタンと、その下の値段の札 */
export class SpinButton {
  private readonly label: Phaser.GameObjects.Text;
  private readonly price: Phaser.GameObjects.Text;
  private readonly gear: Phaser.GameObjects.Graphics;
  private readonly scene: Phaser.Scene;
  private readonly t: SteamTheme;
  constructor(scene: Phaser.Scene, t: SteamTheme, o: SpinOptions, onTap: () => void) {
    this.scene = scene;
    this.t = t;
    const r = o.radius;
    // 歯車の縁（押すと少し回る）
    this.gear = scene.add.graphics();
    const tooth = r * 0.16;
    const pts: Phaser.Types.Math.Vector2Like[] = [];
    for (let i = 0; i < o.teeth; i++) {
      const a0 = (i / o.teeth) * Math.PI * 2;
      const step = (Math.PI * 2) / o.teeth;
      for (const [f, rr] of [
        [0.0, r],
        [0.15, r + tooth],
        [0.5, r + tooth],
        [0.65, r],
      ] as const) {
        const a = a0 + step * f;
        pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
      }
    }
    this.gear.fillStyle(0x000000, 0.45).fillCircle(3, 5, r + tooth);
    this.gear.fillStyle(col(t.brassDark), 1).fillPoints(pts, true);
    this.gear.fillStyle(col(t.brass), 1).fillCircle(0, 0, r - 2);
    const face = scene.add.graphics();
    const drawFace = (pressed: boolean) => {
      face.clear();
      face.fillStyle(col(t.brassDark), 1).fillCircle(0, 0, r - 7);
      face.fillStyle(col(t.plate), 1).fillCircle(0, 0, r - 11);
      face.fillStyle(col(t.plateHi), pressed ? 0.2 : 0.5).fillCircle(0, -r * 0.18, r * 0.62);
      face.fillStyle(col(t.plate), 1).fillCircle(0, r * 0.05, r * 0.6);
      face.lineStyle(2, col(t.brass), 0.8).strokeCircle(0, 0, r * 0.68);
      // 縁のリベット
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = Math.cos(a) * (r - 4.5);
        const y = Math.sin(a) * (r - 4.5);
        face.fillStyle(col(t.rivet), 1).fillCircle(x, y, t.rivetRadius - 1);
      }
    };
    drawFace(false);
    this.label = engraved(scene, t, 0, 0, '回す', o.font, o.fontSize);
    const c = scene.add.container(o.x, o.y, [this.gear, face, this.label]).setDepth(o.depth);
    pressable(scene, c, r * 2 + tooth * 2, r * 2 + tooth * 2, t.pressPx, onTap, (down) => drawFace(down));
    c.input!.hitArea = new Phaser.Geom.Circle(r + tooth, r + tooth, r + tooth);
    c.input!.hitAreaCallback = Phaser.Geom.Circle.Contains;

    // 値段の札（押せない）
    const tg = scene.add.graphics();
    drawPlate(tg, { ...t, corner: 6, rim: 3, rivetRadius: 3 }, o.tagWidth, o.tagHeight);
    this.price = scene.add
      .text(0, 0, '', { fontFamily: o.font, fontSize: `${o.tagFontSize}px`, color: t.text, stroke: t.textStroke, strokeThickness: 3 })
      .setOrigin(0.5);
    scene.add.container(o.x, o.tagY, [tg, this.price]).setDepth(o.depth);
  }
  setLabel(s: string): void {
    this.label.setText(s);
  }
  /** ok=false なら赤い字（足りない） */
  setPrice(s: string, ok: boolean): void {
    this.price.setText(s);
    const c = ok ? this.t.text : '#ff8a70';
    if (this.price.style.color !== c) this.price.setColor(c);
  }
  /** 回したときに歯車の縁を少し回す */
  turn(): void {
    this.scene.tweens.add({ targets: this.gear, angle: this.gear.angle + 360 / 9, duration: 260, ease: 'Back.Out' });
  }
}

export interface LeverOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  font: string;
  fontSize: number;
  depth: number;
}

/** ランプ付きのレバー（オート・倍掛け）。上がっていて、ランプが点いていれば ON */
export class LeverSwitch {
  private readonly knob: Phaser.GameObjects.Container;
  private readonly stick: Phaser.GameObjects.Graphics;
  private readonly lamp: Lamp;
  private readonly scene: Phaser.Scene;
  private readonly slotTop: number;
  private readonly slotBottom: number;
  private readonly leverX: number;
  readonly text: Phaser.GameObjects.Text;
  private on: boolean | null = null;
  constructor(scene: Phaser.Scene, t: SteamTheme, o: LeverOptions, onTap: () => void) {
    this.scene = scene;
    const g = scene.add.graphics();
    drawPlate(g, t, o.w, o.h);
    const c = scene.add.container(o.x, o.y, [g]).setDepth(o.depth);
    const lampR = Math.min(11, o.h * 0.14);
    this.lamp = new Lamp(scene, t, c, -o.w / 2 + t.rim + lampR + 10, 0, lampR);
    this.leverX = o.w / 2 - t.rim - 22;
    this.text = engraved(scene, t, (-o.w / 2 + t.rim + lampR * 2 + 14 + this.leverX - 14) / 2, 0, o.label, o.font, o.fontSize);
    // レバーの溝
    const slotH = o.h - t.rim * 2 - 14;
    this.slotTop = -slotH / 2 + 6;
    this.slotBottom = slotH / 2 - 6;
    const slot = scene.add.graphics();
    slot.fillStyle(0x000000, 0.75).fillRoundedRect(this.leverX - 5, -slotH / 2, 10, slotH, 5);
    slot.fillStyle(col(t.brassDark), 1).fillCircle(this.leverX, 0, 7);
    this.stick = scene.add.graphics();
    const ball = scene.add.circle(0, 0, 10, 0x8a2a1a).setStrokeStyle(2, col(t.brassDark));
    const shine = scene.add.circle(-3, -3, 3, 0xffffff, 0.5);
    this.knob = scene.add.container(this.leverX, this.slotBottom, [ball, shine]);
    c.add([this.text, slot, this.stick, this.knob]);
    pressable(scene, c, o.w, o.h, t.pressPx, onTap, (down) => drawPlate(g, t, o.w, o.h, down));
    this.drawStick();
  }
  private drawStick(): void {
    this.stick.clear();
    this.stick.lineStyle(5, 0x2a2420, 1).lineBetween(this.leverX, 0, this.knob.x, this.knob.y);
    this.stick.lineStyle(2, 0x9a8a70, 1).lineBetween(this.leverX - 1, 0, this.knob.x - 1, this.knob.y);
  }
  setOn(on: boolean): void {
    if (on === this.on) return;
    const first = this.on === null;
    this.on = on;
    this.lamp.set(on);
    const y = on ? this.slotTop : this.slotBottom;
    this.scene.tweens.killTweensOf(this.knob);
    if (first) {
      this.knob.y = y;
      this.drawStick();
      return;
    }
    this.scene.tweens.add({ targets: this.knob, y, duration: 160, ease: 'Back.Out', onUpdate: () => this.drawStick() });
  }
  setLabel(s: string): void {
    this.text.setText(s);
  }
}
