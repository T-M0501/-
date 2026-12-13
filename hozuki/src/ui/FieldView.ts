import Phaser from 'phaser';
import L from '../../data/layout.json';
import ART from '../../data/art.json';
import { DATA } from '../data';
import type { Enemy, RunEvent, RunState } from '../systems/run';

const W = L.gameWidth;
const FONT = L.font;
const INK = '#f3e6c8';
const GOLD = '#e8b84a';
const SHU = 0xc8443a;
const F = L.field;

/** 妖怪1体の表示 */
interface EnemySprite {
  root: Phaser.GameObjects.Container;
  image: Phaser.GameObjects.Image | null;
  body: Phaser.GameObjects.Graphics | null;
  hp: Phaser.GameObjects.Graphics;
  /** 体力の棒を置く高さ（足もとから上へ） */
  top: number;
  flash: number;
}

/** 戦場（道・主人公・妖怪の群れ・手裏剣）の表示。ロジックは持たず、RunState を写すだけ */
export class FieldView {
  private far: Phaser.GameObjects.Graphics;
  private road: Phaser.GameObjects.TileSprite | null = null;
  private near: Phaser.GameObjects.Graphics;
  private hero: Phaser.GameObjects.Container;
  private heroImage: Phaser.GameObjects.Image | null = null;
  private heroThrow = 0;
  private enemies = new Map<number, EnemySprite>();
  private shots = new Map<number, Phaser.GameObjects.Graphics>();
  private units: Phaser.GameObjects.Layer;
  private floats = 0;

  constructor(private scene: Phaser.Scene) {
    this.drawSky();
    this.far = scene.add.graphics();
    this.drawRoad();
    this.near = scene.add.graphics();
    // 主人公・妖怪・手裏剣は、奥（上）から手前（下）の順に重ねる
    this.units = scene.add.layer();
    this.hero = this.makeHero();
    this.units.add(this.hero);
  }

  /** 妖怪の上下の位置（奥ほど上・少し小さく） */
  private laneY(lane: number): number {
    return F.heroY + lane * F.laneSpreadPx;
  }

  private laneScale(lane: number): number {
    return 1 + lane * F.laneScale;
  }

  private screenX(pos: number, distance: number): number {
    return F.heroX + (pos - distance) * L.pxPerMeter;
  }

  // ---------- 背景 ----------

  private drawSky(): void {
    const g = this.scene.add.graphics();
    // 夕暮れの空（藍 → 茜）
    g.fillGradientStyle(0x1d1838, 0x1d1838, 0xc0603a, 0xc0603a, 1);
    g.fillRect(0, L.fieldTop, W, F.roadTop - L.fieldTop + 40);
    g.fillStyle(0xf6e7c1, 0.9);
    g.fillCircle(W - 130, L.fieldTop + 110, 46);
  }

  private drawRoad(): void {
    if (this.scene.textures.exists('bg_road')) {
      const tex = this.scene.textures.get('bg_road').getSourceImage();
      this.road = this.scene.add
        .tileSprite(0, F.roadTop, W, tex.height, 'bg_road')
        .setOrigin(0)
        .setTileScale(F.roadScale);
      return;
    }
    const g = this.scene.add.graphics();
    g.fillStyle(0x6a5038, 1);
    g.fillRect(0, F.roadTop, W, L.fieldBottom - F.roadTop);
    g.fillStyle(0x2a1f1a, 1);
    g.fillRect(0, F.roadTop + 110, W, L.fieldBottom - F.roadTop - 110);
  }

  /** 遠くの山と、道ばたの灯籠・門の鳥居。距離に合わせて流す */
  private drawScroll(d: number): void {
    const ppm = L.pxPerMeter;
    const baseY = F.roadTop + 20;
    this.far.clear();
    this.far.fillStyle(0x2b2340, 1);
    const off = (d * ppm * 0.15) % 360;
    for (let x = -off - 360; x < W + 360; x += 360) {
      this.far.fillTriangle(x, baseY, x + 180, baseY - 230, x + 360, baseY);
      this.far.fillTriangle(x + 160, baseY, x + 290, baseY - 150, x + 420, baseY);
    }
    if (this.road) this.road.tilePositionX = (d * ppm) / F.roadScale;
    this.near.clear();
    const g = DATA.gates;
    const start = Math.floor((d - F.heroX / ppm) / 5) * 5;
    for (let m = start; m < d + (W - F.heroX) / ppm + 5; m += 5) {
      const x = this.screenX(m, d);
      const isGate = m >= g.firstAt && (m - g.firstAt) % g.every === 0 && m % DATA.enemies.bossEvery !== 0;
      if (isGate) this.drawTorii(x, baseY);
      else if (m % 10 === 0) this.drawLantern(x, baseY);
    }
  }

  private drawTorii(x: number, y: number): void {
    const g = this.near;
    g.fillStyle(SHU, 1);
    g.fillRect(x - 70, y - 200, 14, 200);
    g.fillRect(x + 56, y - 200, 14, 200);
    g.fillRect(x - 95, y - 215, 190, 16);
    g.fillRect(x - 80, y - 175, 160, 10);
    g.fillStyle(0x1a1010, 1);
    g.fillRect(x - 100, y - 225, 200, 10);
  }

  private drawLantern(x: number, y: number): void {
    const g = this.near;
    g.fillStyle(0x5a5048, 1);
    g.fillRect(x - 5, y - 60, 10, 60);
    g.fillRect(x - 16, y - 70, 32, 8);
    g.fillStyle(0xf0b860, 0.85);
    g.fillRect(x - 11, y - 92, 22, 22);
    g.fillStyle(0x5a5048, 1);
    g.fillTriangle(x - 20, y - 92, x, y - 108, x + 20, y - 92);
  }

  // ---------- 主人公 ----------

  private makeHero(): Phaser.GameObjects.Container {
    if (this.scene.textures.exists('hero_walk')) {
      this.heroImage = this.scene.add.image(0, 0, 'hero_walk').setOrigin(0.5, 1);
      this.heroImage.setScale(ART.hero.height / this.heroImage.height);
      return this.scene.add.container(F.heroX, F.heroY, [this.heroImage]);
    }
    const g = this.scene.add.graphics();
    g.fillStyle(0x2c3550, 1);
    g.fillTriangle(-26, 0, 26, 0, 0, -60);
    g.fillStyle(0x6a2a2a, 1);
    g.fillRect(-18, -100, 36, 50);
    g.fillStyle(0xe8d0b0, 1);
    g.fillCircle(0, -114, 14);
    g.fillStyle(0xb89a5a, 1);
    g.fillTriangle(-34, -116, 34, -116, 0, -140);
    return this.scene.add.container(F.heroX, F.heroY, [g]);
  }

  /** 歩いている間は小さく上下に揺らし、投げるときは攻撃の絵（あれば）にする */
  private animateHero(run: RunState, now: number): void {
    const blocked = run.enemies.some((e) => e.pos - run.distance <= DATA.enemies.contactRange);
    const walking = !blocked && !run.gate && !run.dead;
    const bob = walking ? Math.abs(Math.sin((now / ART.hero.bobMs) * Math.PI)) * ART.hero.bobPx : 0;
    this.hero.setY(F.heroY - bob);
    this.hero.setX(F.heroX + this.heroThrow * 6);
    if (!this.heroImage) return;
    const key = this.heroThrow > 0.3 && this.scene.textures.exists('hero_attack') ? 'hero_attack' : 'hero_walk';
    if (this.heroImage.texture.key !== key) {
      this.heroImage.setTexture(key);
      this.heroImage.setScale(ART.hero.height / this.heroImage.height);
    }
  }

  // ---------- 妖怪 ----------

  private addEnemy(e: Enemy): void {
    const key = `enemy_${e.id}`;
    const h = e.boss ? ART.bossHeight : ART.enemyHeight;
    const root = this.scene.add.container(0, 0);
    let image: Phaser.GameObjects.Image | null = null;
    let body: Phaser.GameObjects.Graphics | null = null;
    let top = h;
    if (this.scene.textures.exists(key)) {
      image = this.scene.add.image(0, 0, key).setOrigin(0.5, 1);
      image.setScale(h / image.height);
      root.add(image);
    } else {
      // 絵が無い妖怪は、色の付いた丸と字で仮に描く
      const s = (e.boss ? 1.6 : 1) * F.placeholderScale;
      body = this.scene.add.graphics();
      body.fillStyle(Phaser.Display.Color.HexStringToColor(e.color).color, 1);
      body.fillEllipse(0, -60 * s, 90 * s, 120 * s);
      body.fillStyle(0xf3e6c8, 1);
      body.fillTriangle(-24 * s, -112 * s, -12 * s, -112 * s, -20 * s, -140 * s);
      body.fillTriangle(12 * s, -112 * s, 24 * s, -112 * s, 20 * s, -140 * s);
      const glyph = this.scene.add
        .text(0, -60 * s, e.glyph, { fontFamily: FONT, fontSize: `${Math.round(48 * s)}px`, color: '#1a1010', fontStyle: 'bold' })
        .setOrigin(0.5);
      root.add([body, glyph]);
      top = 140 * s;
    }
    if (e.boss) {
      root.add(this.scene.add.text(0, -top - 44, e.name, { fontFamily: FONT, fontSize: '28px', color: INK, stroke: '#000', strokeThickness: 4 }).setOrigin(0.5));
    }
    const hp = this.scene.add.graphics();
    root.add(hp);
    root.setScale(this.laneScale(e.lane));
    this.units.add(root);
    this.enemies.set(e.uid, { root, image, body, hp, top, flash: 0 });
  }

  private removeEnemy(uid: number, killed: boolean): void {
    const s = this.enemies.get(uid);
    if (!s) return;
    this.enemies.delete(uid);
    if (!killed) {
      s.root.destroy();
      return;
    }
    this.scene.tweens.add({ targets: s.root, alpha: 0, y: s.root.y - 20, duration: 250, onComplete: () => s.root.destroy() });
  }

  private drawEnemyHp(s: EnemySprite, e: Enemy): void {
    const bw = e.boss ? 180 : 70;
    const y = -s.top - 14;
    s.hp.clear();
    if (!e.boss && e.hp >= e.maxHp) return; // 無傷の雑魚は棒を出さない（画面をすっきりさせる）
    s.hp.fillStyle(0x000000, 0.6);
    s.hp.fillRect(-bw / 2, y, bw, e.boss ? 12 : 7);
    s.hp.fillStyle(SHU, 1);
    s.hp.fillRect(-bw / 2, y, (bw * Math.max(0, e.hp)) / e.maxHp, e.boss ? 12 : 7);
  }

  // ---------- 手裏剣 ----------

  private addShot(uid: number, crit: boolean): void {
    const g = this.scene.add.graphics();
    const r = crit ? 16 : 12;
    g.fillStyle(crit ? 0xffe080 : 0xdfe6ee, 1);
    // 四方手裏剣
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      g.fillTriangle(Math.cos(a) * r, Math.sin(a) * r, Math.cos(a + 0.6) * r * 0.3, Math.sin(a + 0.6) * r * 0.3, Math.cos(a - 0.6) * r * 0.3, Math.sin(a - 0.6) * r * 0.3);
    }
    g.fillStyle(0x333a44, 1);
    g.fillCircle(0, 0, r * 0.22);
    this.units.add(g);
    this.shots.set(uid, g);
  }

  // ---------- 文字 ----------

  floatText(x: number, y: number, s: string, color: string, size: number, force = false): void {
    if (!force && this.floats >= F.maxFloatTexts) return;
    this.floats++;
    const t = this.scene.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 4 }).setOrigin(0.5);
    this.scene.tweens.add({
      targets: t,
      y: y - 50,
      alpha: 0,
      duration: 800,
      onComplete: () => {
        t.destroy();
        this.floats--;
      },
    });
  }

  // ---------- 毎フレーム ----------

  /** ロジックで起きたことを、表示に反映する */
  handle(events: RunEvent[], run: RunState): void {
    for (const e of events) {
      switch (e.type) {
        case 'spawn':
          this.addEnemy(e.enemy);
          if (e.enemy.boss) this.floatText(W / 2, L.fieldTop + 120, `大妖「${e.enemy.name}」`, '#ff8a7a', 48, true);
          break;
        case 'throw':
          this.heroThrow = 1;
          this.addShot(e.projectile.uid, e.projectile.crit);
          break;
        case 'hit': {
          const s = this.enemies.get(e.enemy.uid);
          if (s) s.flash = 1;
          const x = this.screenX(e.enemy.pos, run.distance);
          const y = this.laneY(e.enemy.lane) - (s?.top ?? 100) - 20;
          if (e.crit) this.floatText(x, y, `会心 ${e.damage}`, GOLD, 34);
          else this.floatText(x, y, `${e.damage}`, INK, 24);
          break;
        }
        case 'kill':
          this.removeEnemy(e.enemy.uid, true);
          this.floatText(this.screenX(e.enemy.pos, run.distance), this.laneY(e.enemy.lane) - 60, `+${e.coin}`, GOLD, 26);
          if (e.enemy.boss) this.floatText(W / 2, L.fieldTop + 120, `${e.enemy.name} 討伐！`, GOLD, 48, true);
          break;
        case 'enemyHit':
          this.floatText(F.heroX, F.heroY - ART.hero.height - 10, `-${e.damage}`, '#ff6a5a', 26);
          this.scene.cameras.main.shake(60, 0.003);
          break;
        default:
          break;
      }
    }
  }

  /** いまの RunState を写す */
  draw(run: RunState, dtMs: number, now: number): void {
    const d = run.distance;
    this.heroThrow = Math.max(0, this.heroThrow - dtMs / 140);
    this.drawScroll(d);
    this.animateHero(run, now);

    const byUid = new Map(run.enemies.map((e) => [e.uid, e]));
    for (const [uid] of this.enemies) if (!byUid.has(uid)) this.removeEnemy(uid, false);
    for (const e of run.enemies) {
      if (!this.enemies.has(e.uid)) this.addEnemy(e);
      const s = this.enemies.get(e.uid)!;
      s.flash = Math.max(0, s.flash - dtMs / 120);
      s.root.setPosition(this.screenX(e.pos, d) + s.flash * 6, this.laneY(e.lane));
      s.root.setDepth(s.root.y);
      if (s.image) {
        if (s.flash > 0.5) s.image.setTintFill(0xffffff);
        else s.image.clearTint();
      } else if (s.body) {
        s.body.setAlpha(s.flash > 0.5 ? 0.5 : 1);
      }
      this.drawEnemyHp(s, e);
    }

    const live = new Set(run.projectiles.map((p) => p.uid));
    for (const [uid, g] of this.shots) {
      if (!live.has(uid)) {
        g.destroy();
        this.shots.delete(uid);
      }
    }
    for (const p of run.projectiles) {
      if (!this.shots.has(p.uid)) this.addShot(p.uid, p.crit);
      const g = this.shots.get(p.uid)!;
      // 手の高さから、狙った妖怪の胸の高さへ向かって飛ぶ
      const t = byUid.get(p.targetUid);
      const fromY = F.heroY - ART.hero.height * 0.55;
      const toY = t ? this.laneY(t.lane) - (this.enemies.get(t.uid)?.top ?? 100) * 0.5 : fromY;
      const span = t ? Math.max(0.1, t.pos - p.from) : 1;
      const k = Math.min(1, (p.pos - p.from) / span);
      g.setPosition(this.screenX(p.pos, d), fromY + (toY - fromY) * k);
      g.setRotation(now / 40);
      g.setDepth(10000);
    }
    this.hero.setDepth(F.heroY);
  }

  /** 新しい旅のときに、残っている妖怪と手裏剣を消す */
  reset(): void {
    for (const [uid] of this.enemies) this.removeEnemy(uid, false);
    for (const g of this.shots.values()) g.destroy();
    this.shots.clear();
  }
}
