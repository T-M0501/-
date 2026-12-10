import Phaser from 'phaser';
import { createRng } from '../systems/rng';

/** layout.json の field */
export interface FieldLayout {
  /** 戦場を写す枠（画面の位置）。左はスロット台の列 */
  viewLeft: number;
  viewWidth: number;
  viewTop: number;
  viewHeight: number;
  /** 戦場はこの高さより下に描く（スロットや HUD を写すメインのカメラからは見えない場所） */
  worldOriginY: number;
  /** 拠点の位置（戦場の左端からの距離） */
  baseX: number;
  /** 戦闘の計算の距離 1 を、画面の何 px にするか */
  xScale: number;
  /** 敵が出てくる位置より右に、どれだけ余白を取るか */
  padRight: number;
  /** 道の奥と手前（戦場のカメラの上端からの距離）。ユニットの足もとはこの間に並ぶ */
  groundTop: number;
  groundBottom: number;
  /** 遠景と道の境目 */
  horizonY: number;
  /** leadPx：味方の先頭を、画面の左端からこれだけ内側に残す */
  follow: { lerp: number; leadPx: number; manualHoldMs: number; dragThreshold: number };
  parallax: { far: number; mid: number; fog: number };
  /** 遠景の絵（slot.json の stages[*].field.farImage）。無いステージは fallback の絵に色をかけて使う */
  farImage: { scale: number; offsetY: number; fallback: string };
  /** 道と手前の建物の絵（下の端を画面の下にそろえる）。絵が無ければ仮の中景と道を使う */
  street: { image: string; scale: number; parallax: number };
  stageFadeMs: number;
  camButtons: { y: number; width: number; height: number; baseX: number; frontX: number; fontSize: number };
}

/** 戦闘の計算に使う道の決まり（battle.json の field） */
export interface BattleField {
  laneLeft: number;
  laneRight: number;
  enemySpawnY: number;
  baseY: number;
}

/** ステージごとの戦場の空気（slot.json の stages[*].field） */
export interface FieldFx {
  fog: number;
  fogColor: string;
  glow: string;
  glowAlpha: number;
}


/**
 * 横向きの戦場。左が拠点（スロット）、右から敵が来る。
 * 戦闘の計算（Battle）は「奥（敵の出る所）→ 手前（拠点）」の縦の向きのままで、
 * ここで横向きの画面の位置に置き換える（y → 横、x → 道の奥行き）。
 * 戦場は専用のカメラで写し、カメラは最前線を追う。指でなぞると見回せる。
 */
export class FieldView {
  readonly camera: Phaser.Cameras.Scene2D.Camera;
  readonly worldWidth: number;
  /** 戦場の枠の幅 */
  private readonly W: number;
  private camX = 0;
  private manualUntil = 0;
  private far!: Phaser.GameObjects.TileSprite;
  private farScale = 1;
  private mid!: Phaser.GameObjects.TileSprite;
  private ground!: Phaser.GameObjects.TileSprite;
  private street: Phaser.GameObjects.TileSprite | null = null;
  private fog!: Phaser.GameObjects.TileSprite;
  private glow!: Phaser.GameObjects.Rectangle;
  private sky!: Phaser.GameObjects.Rectangle;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly L: FieldLayout,
    private readonly field: BattleField,
    font: string,
    hudDepth: number,
  ) {
    this.W = L.viewWidth;
    this.worldWidth = L.baseX + (field.baseY - field.enemySpawnY) * L.xScale + L.padRight;
    const cam = scene.cameras.add(L.viewLeft, L.viewTop, L.viewWidth, L.viewHeight);
    // 戦場を先に描き、その上にメインのカメラ（HUD・スロット）を重ねる
    const cams = scene.cameras.cameras;
    cams.splice(cams.indexOf(cam), 1);
    cams.unshift(cam);
    cam.setScroll(0, L.worldOriginY);
    this.camera = cam;

    this.makeTextures();
    this.makeLayers();
    this.makeDrag();
    this.makeButtons(font, hudDepth);
  }

  /** 戦闘の計算の位置（x：道の横幅、y：奥→手前）を、戦場の絵の位置にする */
  toWorld(lx: number, ly: number): { x: number; y: number } {
    const L = this.L;
    const f = this.field;
    const t = (lx - f.laneLeft) / Math.max(1, f.laneRight - f.laneLeft);
    return {
      x: L.baseX + (f.baseY - ly) * L.xScale,
      y: L.worldOriginY + L.groundTop + t * (L.groundBottom - L.groundTop),
    };
  }

  /** 戦場の位置を、画面（メインのカメラ）の位置にする */
  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: wx - this.camera.scrollX + this.L.viewLeft, y: wy - this.camera.scrollY + this.L.viewTop };
  }

  /** 戦場の絵の重なり順（手前ほど上） */
  depthOf(worldY: number): number {
    return worldY - this.L.worldOriginY;
  }

  /** 今カメラに写っている範囲の、横の真ん中 */
  get viewCenterX(): number {
    return this.camX + this.W / 2;
  }

  get viewWidth(): number {
    return this.W;
  }

  get baseWorldX(): number {
    return this.L.baseX;
  }

  /** 道の奥行きの真ん中の高さ */
  get laneMidY(): number {
    return this.L.worldOriginY + (this.L.groundTop + this.L.groundBottom) / 2;
  }

  get laneDepth(): number {
    return this.L.groundBottom - this.L.groundTop;
  }

  /**
   * 毎フレーム呼ぶ。focusX（画面の真ん中に見せたい位置。無ければ拠点）にカメラを寄せる。
   * 指で動かした直後はしばらく追わない
   */
  update(focusX: number | null): void {
    const L = this.L;
    if (this.scene.time.now >= this.manualUntil) {
      const target = (focusX ?? L.baseX) - this.W / 2;
      this.camX += (this.clamp(target) - this.camX) * L.follow.lerp;
    }
    this.camX = this.clamp(this.camX);
    this.camera.setScroll(this.camX, L.worldOriginY);
    const p = L.parallax;
    for (const layer of [this.far, this.mid, this.ground, this.fog]) layer.x = this.camX;
    // tilePosition は絵の元の大きさで数える
    this.far.tilePositionX = (this.camX * p.far) / this.farScale;
    this.mid.tilePositionX = this.camX * p.mid;
    this.ground.tilePositionX = this.camX;
    if (this.street) {
      this.street.x = this.camX;
      this.street.tilePositionX = (this.camX * L.street.parallax) / L.street.scale;
    }
    this.fog.tilePositionX = this.camX * p.fog + this.scene.time.now * 0.01;
    this.glow.x = this.camX;
    this.sky.x = this.camX;
  }

  /** 拠点を写す（出撃した直後など） */
  lookAtBase(holdMs = this.L.follow.manualHoldMs): void {
    this.camX = this.clamp(this.L.baseX - 60);
    this.manualUntil = this.scene.time.now + holdMs;
  }

  /** 追いかけをやめて、すぐ自動に戻す */
  resumeFollow(): void {
    this.manualUntil = 0;
  }

  /** ステージに合わせて、遠景の絵と、霧と光の色を変える（スロットの演出とつなぐ） */
  setStage(fx: FieldFx | undefined, stage: string, tint: number): void {
    this.setFar(stage, tint);
    const ms = this.L.stageFadeMs;
    const f = fx ?? { fog: 0.1, fogColor: '0xffffff', glow: '0x000000', glowAlpha: 0 };
    this.fog.setTint(Number(f.fogColor));
    this.scene.tweens.add({ targets: this.fog, alpha: f.fog, duration: ms });
    this.glow.setFillStyle(Number(f.glow), 1);
    this.scene.tweens.add({ targets: this.glow, alpha: f.glowAlpha, duration: ms });
    this.mid.setTint(tint);
  }

  /** 遠景：そのステージの絵 → 無ければ代わりの絵に色をかける → それも無ければ仮の絵 */
  private setFar(stage: string, tint: number): void {
    const L = this.L;
    const tex = this.scene.textures;
    const own = `fld_far_${stage}`;
    const fallback = `fld_far_${L.farImage.fallback}`;
    const key = tex.exists(own) ? own : tex.exists(fallback) ? fallback : null;
    if (!key) {
      this.far.setTint(tint);
      return;
    }
    if (this.far.texture.key !== key) {
      const src = tex.get(key).getSourceImage();
      const s = (L.viewHeight / src.height) * L.farImage.scale;
      this.far.setTexture(key);
      this.far.setSize(this.W, src.height * s);
      this.far.setTileScale(s, s);
      this.far.y = L.worldOriginY + L.farImage.offsetY;
      this.farScale = s;
      // 絵の遠景には建物も描いてあるので、仮の中景は消す
      this.mid.setVisible(false);
    }
    if (key === own) this.far.clearTint();
    else this.far.setTint(tint);
  }

  private clamp(x: number): number {
    return Math.min(Math.max(0, x), Math.max(0, this.worldWidth - this.W));
  }

  // ---------- 仮の背景（Geminiの絵が届いたら差し替える） ----------

  private makeTextures(): void {
    const s = this.scene;
    const L = this.L;
    const rng = createRng(20261210);
    const make = (key: string, w: number, h: number, draw: (g: Phaser.GameObjects.Graphics) => void) => {
      if (s.textures.exists(key)) return;
      const g = s.make.graphics({}, false);
      draw(g);
      g.generateTexture(key, w, h);
      g.destroy();
    };
    // 遠景：煙突と時計塔の影
    make('fld_far', 1024, L.horizonY, (g) => {
      g.fillStyle(0x1c1820, 1);
      let x = 0;
      while (x < 1024) {
        const w = 40 + rng.int(0, 90);
        const h = 80 + rng.int(0, 150);
        g.fillRect(x, L.horizonY - h, w, h);
        if (rng.chance(0.4)) g.fillRect(x + w / 2 - 6, L.horizonY - h - 50, 12, 50);
        x += w + rng.int(0, 20);
      }
      g.fillStyle(0x221c26, 1);
      g.fillRect(600, L.horizonY - 290, 70, 290);
      g.fillCircle(635, L.horizonY - 300, 42);
      g.fillStyle(0x6a5a3a, 0.5).fillCircle(635, L.horizonY - 300, 26);
    });
    // 中景：配管と窓のある建物
    make('fld_mid', 1024, L.groundTop + 20, (g) => {
      const base = L.groundTop + 20;
      let x = 0;
      while (x < 1024) {
        const w = 120 + rng.int(0, 120);
        const h = 140 + rng.int(0, 120);
        g.fillStyle(0x2e2620, 1).fillRect(x, base - h, w - 8, h);
        g.fillStyle(0x4a3a2a, 1).fillRect(x, base - h, w - 8, 8);
        for (let wy = base - h + 24; wy < base - 40; wy += 38) {
          for (let wx = x + 14; wx < x + w - 30; wx += 34) {
            const lit = rng.chance(0.35);
            g.fillStyle(lit ? 0xe8a040 : 0x14100c, lit ? 0.85 : 1).fillRect(wx, wy, 14, 18);
          }
        }
        g.fillStyle(0x6a4a2a, 1).fillRect(x + w - 14, base - h - 30, 10, h + 30);
        x += w;
      }
    });
    // 道：石畳
    const gh = L.viewHeight - L.groundTop + 40;
    make('fld_ground', 512, gh, (g) => {
      g.fillStyle(0x24201c, 1).fillRect(0, 0, 512, gh);
      for (let y = 0; y < gh; y += 22) {
        const off = (y / 22) % 2 === 0 ? 0 : 24;
        for (let x = -24; x < 512; x += 48) {
          const c = 0x3a332b + rng.int(0, 3) * 0x060504;
          g.fillStyle(c, 1).fillRect(x + off + 2, y + 2, 44, 18);
        }
      }
      g.fillStyle(0x000000, 0.35).fillRect(0, 0, 512, 10);
    });
    // 霧
    make('fld_fog', 1024, 260, (g) => {
      for (let i = 0; i < 40; i++) {
        g.fillStyle(0xffffff, 0.06 + rng.next() * 0.06);
        g.fillEllipse(rng.range(0, 1024), rng.range(60, 240), rng.range(120, 320), rng.range(40, 90));
      }
    });
  }

  private makeLayers(): void {
    const s = this.scene;
    const L = this.L;
    const o = L.worldOriginY;
    this.sky = s.add.rectangle(0, o, this.W, L.viewHeight, 0x120e14).setOrigin(0, 0).setDepth(-60);
    this.far = s.add.tileSprite(0, o, this.W, L.horizonY, 'fld_far').setOrigin(0, 0).setDepth(-50);
    this.mid = s.add.tileSprite(0, o, this.W, L.groundTop + 20, 'fld_mid').setOrigin(0, 0).setDepth(-40);
    this.ground = s.add
      .tileSprite(0, o + L.groundTop - 20, this.W, L.viewHeight - L.groundTop + 40, 'fld_ground')
      .setOrigin(0, 0)
      .setDepth(-30);
    if (s.textures.exists('fld_street')) {
      const src = s.textures.get('fld_street').getSourceImage();
      const sc = L.street.scale;
      const h = src.height * sc;
      this.street = s.add
        .tileSprite(0, o + L.viewHeight - h, this.W, h, 'fld_street')
        .setOrigin(0, 0)
        .setTileScale(sc, sc)
        .setDepth(-35);
      this.mid.setVisible(false);
      this.ground.setVisible(false);
    }
    // 拠点（めぐり釜の外壁）の仮の絵
    const bx = L.baseX - 30;
    const g = s.add.graphics().setDepth(L.groundBottom + 50);
    g.fillStyle(0x3a2a1c, 1).fillRect(bx - 90, o + L.groundTop - 200, 90, L.groundBottom - L.groundTop + 230);
    g.fillStyle(0x8a6a3a, 1).fillRect(bx - 6, o + L.groundTop - 200, 10, L.groundBottom - L.groundTop + 230);
    g.fillStyle(0x5a4028, 1).fillRect(bx - 90, o + L.groundTop - 214, 104, 18);
    for (let y = o + L.groundTop - 160; y < o + L.groundBottom; y += 60) g.fillStyle(0xc8902a, 1).fillCircle(bx - 1, y, 5);
    g.fillStyle(0xffb040, 0.9).fillCircle(bx - 45, o + L.groundTop - 150, 14);
    this.fog = s.add
      .tileSprite(0, o + L.groundTop - 120, this.W, 260, 'fld_fog')
      .setOrigin(0, 0)
      .setDepth(1000)
      .setAlpha(0.1);
    this.glow = s.add
      .rectangle(0, o, this.W, L.viewHeight, 0x000000, 1)
      .setOrigin(0, 0)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(0)
      .setDepth(1001);
  }

  // ---------- 見回す操作 ----------

  /** 戦場を指で左右になぞると、カメラが動く（なぞった後しばらくは自動で追わない） */
  private makeDrag(): void {
    const L = this.L;
    let startX = 0;
    let startCam = 0;
    let dragging = false;
    const inField = (x: number, y: number) =>
      x >= L.viewLeft && x < L.viewLeft + L.viewWidth && y >= L.viewTop && y < L.viewTop + L.viewHeight;
    this.scene.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      dragging = false;
      startX = p.x;
      startCam = this.camX;
    });
    this.scene.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!p.isDown || !inField(p.downX, p.downY)) return;
      if (!dragging && Math.abs(p.x - startX) < L.follow.dragThreshold) return;
      dragging = true;
      this.camX = this.clamp(startCam - (p.x - startX));
      this.manualUntil = this.scene.time.now + L.follow.manualHoldMs;
    });
  }

  /** 「◀拠点」「前線▶」のボタン */
  private makeButtons(font: string, depth: number): void {
    const B = this.L.camButtons;
    const make = (x: number, label: string, onTap: () => void) => {
      const bg = this.scene.add
        .rectangle(x, B.y, B.width, B.height, 0x1a1410, 0.75)
        .setStrokeStyle(2, 0xd9a441)
        .setDepth(depth)
        .setInteractive({ useHandCursor: true });
      this.scene.add
        .text(x, B.y, label, { fontFamily: font, fontSize: `${B.fontSize}px`, color: '#f0d9a8', stroke: '#000', strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(depth + 1);
      bg.on('pointerdown', onTap);
    };
    make(B.baseX, '◀ 拠点', () => this.lookAtBase());
    make(B.frontX, '前線 ▶', () => this.resumeFollow());
  }
}
