import Phaser from 'phaser';
import L from '../../data/layout.json';
import ART from '../../data/art.json';
import { DATA } from '../data';
import { formation, isUnlocked, type Enemy, type GateSide, type RunEvent, type RunState } from '../systems/run';

const W = L.gameWidth;
const H = L.gameHeight;
const PPM = L.pxPerMeter;
const FONT = L.font;
const INK = '#f3e6c8';
const GOLD = '#e8b84a';
const SHU = 0xc8443a;
const GOLD_NUM = 0xe8b84a;

interface GateView {
  bg: Phaser.GameObjects.Graphics;
  left: Phaser.GameObjects.Text;
  right: Phaser.GameObjects.Text;
}

interface StatueView {
  g: Phaser.GameObjects.Graphics;
  image: Phaser.GameObjects.Image | null;
}

/**
 * 戦場（上から見た道・侍の部隊・妖怪の群れ・門・仁王像・手裏剣）の表示。
 * ロジックは持たず、RunState を写すだけ。絵が届いていないものは図形で仮に描く。
 */
export class FieldView {
  private ground: Phaser.GameObjects.Graphics;
  /** 道の絵（届いていれば。無ければ ground に図形で描く） */
  private road: Phaser.GameObjects.TileSprite | null = null;
  private memberPool: Phaser.GameObjects.Image[] = [];
  private enemyViews = new Map<number, Phaser.GameObjects.Image>();
  private bossViews = new Map<number, { root: Phaser.GameObjects.Container; body: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics; hp: Phaser.GameObjects.Text; scale: number }>();
  private bulletPool: Phaser.GameObjects.Image[] = [];
  private gateViews = new Map<number, GateView>();
  private statueViews = new Map<number, StatueView>();
  private fx: Phaser.GameObjects.Graphics;
  private tracers: { x0: number; y0: number; x1: number; y1: number; life: number }[] = [];
  private floats = 0;

  constructor(private scene: Phaser.Scene) {
    this.makeTextures();
    this.ground = scene.add.graphics().setDepth(0);
    if (scene.textures.exists('road')) {
      // 道の絵：絵の中心（roadCenterPx）を画面の中心に合わせ、縦に流す
      this.road = scene.add.tileSprite(0, 0, W, H, 'road').setOrigin(0).setDepth(0).setTileScale(ART.roadScale);
      this.road.tilePositionX = ART.roadCenterPx - W / 2 / ART.roadScale;
    }
    this.fx = scene.add.graphics().setDepth(900);
  }

  // ---------- 座標 ----------

  sx(x: number): number {
    return W / 2 + x * PPM;
  }

  sy(y: number, distance: number): number {
    return L.squadScreenY - (y - distance) * PPM;
  }

  /** 画面の x（px）を道の x（m）に直す */
  toRoadX(px: number): number {
    return (px - W / 2) / PPM;
  }

  // ---------- 仮の絵（図形）を一度だけ作る ----------

  private makeTextures(): void {
    const tex = this.scene.textures;
    const g = this.scene.make.graphics({}, false);
    for (const w of DATA.weapons.weapons) {
      const key = `ph_member_${w.id}`;
      if (tex.exists(key)) continue;
      // 上から見た笠の侍と、持っている武器
      g.clear();
      g.fillStyle(0x6a2a2a, 1);
      g.fillEllipse(32, 44, 46, 26); // 肩
      if (w.id === 'yumi') {
        g.lineStyle(4, 0x8a5a2a, 1);
        g.beginPath();
        g.arc(32, 22, 22, Math.PI * 1.15, Math.PI * 1.85);
        g.strokePath();
      } else if (w.id === 'hinawa') {
        g.fillStyle(0x3a2a1a, 1);
        g.fillRect(44, 2, 6, 36);
      } else if (w.id === 'ozutsu') {
        g.fillStyle(0x2a2a2a, 1);
        g.fillRect(40, 0, 14, 34);
      }
      g.fillStyle(0xc8a860, 1);
      g.fillCircle(32, 34, 20); // 笠
      g.lineStyle(3, 0x3a2a10, 1);
      g.strokeCircle(32, 34, 20);
      g.lineBetween(32, 14, 32, 54);
      g.lineBetween(12, 34, 52, 34);
      g.generateTexture(key, 64, 64);
    }
    if (!tex.exists('ph_bullet_yumi')) {
      g.clear();
      g.lineStyle(3, 0xe8dcc0, 1);
      g.lineBetween(6, 6, 6, 34);
      g.fillStyle(0xdfe6ee, 1);
      g.fillTriangle(1, 8, 11, 8, 6, 0);
      g.fillStyle(0xc8443a, 1);
      g.fillTriangle(2, 34, 10, 34, 6, 28);
      g.generateTexture('ph_bullet_yumi', 12, 36);
    }
    if (!tex.exists('ph_bullet_hinawa')) {
      g.clear();
      g.fillStyle(0xffe080, 0.5);
      g.fillEllipse(6, 12, 10, 22);
      g.fillStyle(0x333333, 1);
      g.fillCircle(6, 6, 4);
      g.generateTexture('ph_bullet_hinawa', 12, 24);
    }
    if (!tex.exists('ph_bullet_ozutsu')) {
      g.clear();
      g.fillStyle(0xff9040, 0.5);
      g.fillCircle(14, 14, 14);
      g.fillStyle(0x222222, 1);
      g.fillCircle(14, 14, 9);
      g.generateTexture('ph_bullet_ozutsu', 28, 28);
    }
    for (const k of DATA.enemies.kinds) {
      const key = `ph_enemy_${k.id}`;
      if (tex.exists(key)) continue;
      g.clear();
      g.fillStyle(Phaser.Display.Color.HexStringToColor(k.color).color, 1);
      g.fillCircle(28, 32, 22);
      g.lineStyle(3, 0x1a1010, 1);
      g.strokeCircle(28, 32, 22);
      g.fillStyle(0xf3e6c8, 1);
      g.fillTriangle(14, 16, 22, 14, 14, 2);
      g.fillTriangle(42, 16, 34, 14, 42, 2);
      g.fillStyle(0xffffff, 1);
      g.fillCircle(21, 30, 4);
      g.fillCircle(35, 30, 4);
      g.generateTexture(key, 56, 56);
    }
    if (!tex.exists('ph_shuriken')) {
      g.clear();
      g.fillStyle(0xdfe6ee, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        g.fillTriangle(12 + Math.cos(a) * 11, 12 + Math.sin(a) * 11, 12 + Math.cos(a + 0.7) * 3.5, 12 + Math.sin(a + 0.7) * 3.5, 12 + Math.cos(a - 0.7) * 3.5, 12 + Math.sin(a - 0.7) * 3.5);
      }
      g.fillStyle(0x333a44, 1);
      g.fillCircle(12, 12, 2.5);
      g.generateTexture('ph_shuriken', 24, 24);
    }
    g.destroy();
  }

  /** 武器ごとの侍の絵。まだ届いていない武器は、手裏剣の侍の絵で代用（それも無ければ図形） */
  private memberKey(weapon: number): string {
    const id = DATA.weapons.weapons[weapon].id;
    if (this.scene.textures.exists(`member_${id}`)) return `member_${id}`;
    if (this.scene.textures.exists('member_shuriken')) return 'member_shuriken';
    return `ph_member_${id}`;
  }

  /** 1枚絵を歩いているように見せる：一歩ごとに跳ねて、左右に傾き、着地で少しつぶれる */
  private walk(t: number, stepMs: number, phase: number): { bob: number; tilt: number; squash: number } {
    const p = t / stepMs + phase;
    const s = Math.sin(p * Math.PI);
    return { bob: Math.abs(s), tilt: s >= 0 ? 1 : -1, squash: 1 - Math.abs(s) };
  }

  private bulletKey(weapon: number): string {
    const id = DATA.weapons.weapons[weapon].id;
    return id === 'shuriken' ? 'ph_shuriken' : `ph_bullet_${id}`;
  }

  private enemyKey(kind: string): string {
    return this.scene.textures.exists(`enemy_${kind}`) ? `enemy_${kind}` : `ph_enemy_${kind}`;
  }

  // ---------- 道 ----------

  private drawGround(d: number): void {
    if (this.road) {
      this.road.tilePositionY = -(d * PPM) / ART.roadScale;
      return;
    }
    const g = this.ground;
    const half = DATA.enemies.road.halfWidth;
    const left = this.sx(-half);
    const right = this.sx(half);
    g.clear();
    // 道の外（夜の森）
    g.fillStyle(0x16201a, 1);
    g.fillRect(0, 0, W, H);
    // 石畳の参道
    g.fillStyle(0x6b6258, 1);
    g.fillRect(left, 0, right - left, H);
    // 石の継ぎ目（1.5m ごと。進むと下へ流れる）
    g.lineStyle(2, 0x4e463e, 1);
    const step = 1.5;
    const first = Math.floor((d - 5) / step) * step;
    for (let y = first; y < d + 20; y += step) {
      const py = this.sy(y, d);
      g.lineBetween(left, py, right, py);
      const offset = (Math.round(y / step) % 2) * 0.5;
      for (let x = -half + offset * 1.5; x < half; x += 1.5) g.lineBetween(this.sx(x), py, this.sx(x), py - step * PPM);
    }
    // 道の縁
    g.fillStyle(0x3a332c, 1);
    g.fillRect(left - 10, 0, 10, H);
    g.fillRect(right, 0, 10, H);
    // 灯籠（6m ごと、道の両側）
    const lanternFirst = Math.floor((d - 5) / 6) * 6;
    for (let y = lanternFirst; y < d + 20; y += 6) {
      const py = this.sy(y, d);
      for (const x of [left - 44, right + 44]) {
        g.fillStyle(0x5a5048, 1);
        g.fillRect(x - 16, py - 16, 32, 32);
        g.fillStyle(0xf0b860, 0.9);
        g.fillCircle(x, py, 10);
      }
    }
  }

  // ---------- 門 ----------

  private gateColor(s: GateSide): number {
    if (s.op === 'weapon') return isUnlocked(s) ? 0xe8b84a : 0x8a6a2a;
    return s.op === 'mul' || s.value > 0 ? 0x3a78c8 : 0xc83a3a;
  }

  private gateLabel(s: GateSide): string {
    if (s.op === 'weapon') {
      const name = DATA.weapons.weapons[s.value].name;
      return isUnlocked(s) ? name : `${name}\nあと${(s.need ?? 0) - s.hits}`;
    }
    if (s.op === 'mul') return `×${s.value}`;
    return s.value > 0 ? `+${s.value}` : `${s.value}`;
  }

  private drawGates(run: RunState): void {
    const half = DATA.enemies.road.halfWidth;
    const live = new Set<number>();
    for (const gate of run.gates) {
      if (gate.passed) continue;
      live.add(gate.uid);
      let v = this.gateViews.get(gate.uid);
      if (!v) {
        const style = { fontFamily: FONT, fontSize: '46px', color: '#ffffff', fontStyle: 'bold', stroke: '#000', strokeThickness: 6, align: 'center', lineSpacing: -8 };
        v = {
          bg: this.scene.add.graphics().setDepth(300),
          left: this.scene.add.text(0, 0, '', style).setOrigin(0.5).setDepth(301),
          right: this.scene.add.text(0, 0, '', style).setOrigin(0.5).setDepth(301),
        };
        this.gateViews.set(gate.uid, v);
      }
      const py = this.sy(gate.y, run.distance);
      const h = DATA.gates.height * PPM;
      v.bg.clear();
      for (const [side, x0, x1] of [[gate.left, -half, 0], [gate.right, 0, half]] as const) {
        v.bg.fillStyle(this.gateColor(side), 0.55);
        v.bg.fillRect(this.sx(x0) + 4, py - h, this.sx(x1) - this.sx(x0) - 8, h * 1.6);
        v.bg.lineStyle(4, this.gateColor(side), 1);
        v.bg.strokeRect(this.sx(x0) + 4, py - h, this.sx(x1) - this.sx(x0) - 8, h * 1.6);
      }
      // 門の柱（鳥居の朱）
      v.bg.fillStyle(SHU, 1);
      for (const x of [-half, 0, half]) v.bg.fillRect(this.sx(x) - 7, py - h - 14, 14, h * 1.6 + 14);
      v.bg.fillRect(this.sx(-half) - 16, py - h - 22, this.sx(half) - this.sx(-half) + 32, 12);
      v.left.setText(this.gateLabel(gate.left)).setPosition(this.sx(-half / 2), py - h * 0.2);
      v.right.setText(this.gateLabel(gate.right)).setPosition(this.sx(half / 2), py - h * 0.2);
    }
    for (const [uid, v] of this.gateViews) {
      if (live.has(uid)) continue;
      v.bg.destroy();
      v.left.destroy();
      v.right.destroy();
      this.gateViews.delete(uid);
    }
  }

  // ---------- 仁王像 ----------

  private drawStatues(run: RunState): void {
    const live = new Set<number>();
    const st = DATA.statues;
    for (const s of run.statues) {
      live.add(s.uid);
      let v = this.statueViews.get(s.uid);
      if (!v) {
        const key = s.awake ? 'statueAwake' : 'statue';
        const image = this.scene.textures.exists(key) ? this.scene.add.image(0, 0, key).setOrigin(0.5, 0.85).setDepth(400) : null;
        if (image) image.setScale(ART.statueHeight / image.height);
        v = { g: this.scene.add.graphics().setDepth(401), image };
        this.statueViews.set(s.uid, v);
      }
      const x = this.sx(s.side * st.x);
      const y = this.sy(s.y, run.distance);
      const w = st.width * PPM;
      v.g.clear();
      if (v.image) {
        v.image.setPosition(x, y);
        const key = s.awake && this.scene.textures.exists('statueAwake') ? 'statueAwake' : 'statue';
        if (v.image.texture.key !== key) {
          v.image.setTexture(key);
          v.image.setScale(ART.statueHeight / v.image.height);
        }
        // 目覚めた像は、ゆっくり脈打つように光る
        if (s.awake) v.image.setScale((ART.statueHeight / v.image.height) * (1 + Math.sin(this.scene.time.now / 160) * 0.02));
      } else {
        // 台座と、上から見た仁王（石は灰色、目覚めると金色）
        v.g.fillStyle(0x3a3a40, 1);
        v.g.fillRect(x - w / 2, y - w / 2, w, w);
        v.g.fillStyle(s.awake ? 0xe0b040 : 0x9a9a98, 1);
        v.g.fillCircle(x, y, w * 0.36);
        v.g.fillEllipse(x, y + w * 0.05, w * 0.95, w * 0.42);
        v.g.lineStyle(3, 0x1a1a1a, 1);
        v.g.strokeCircle(x, y, w * 0.36);
      }
      if (!s.awake) {
        // 目覚めるまでの目盛り
        const k = s.hits / st.hitsToWake;
        v.g.fillStyle(0x000000, 0.6);
        v.g.fillRect(x - w / 2, y + w / 2 + 6, w, 10);
        v.g.fillStyle(GOLD_NUM, 1);
        v.g.fillRect(x - w / 2, y + w / 2 + 6, w * k, 10);
      }
    }
    for (const [uid, v] of this.statueViews) {
      if (live.has(uid)) continue;
      v.g.destroy();
      v.image?.destroy();
      this.statueViews.delete(uid);
    }
  }

  // ---------- 部隊・妖怪・手裏剣 ----------

  private drawMembers(run: RunState): void {
    const f = formation(DATA, run.count);
    const key = this.memberKey(run.weapon);
    while (this.memberPool.length < f.length) {
      this.memberPool.push(this.scene.add.image(0, 0, key).setDepth(680));
    }
    const wid = DATA.weapons.weapons[run.weapon].id;
    const h = ART.memberHeight * (key === `member_${wid}` ? (Number((ART.memberScale as Record<string, unknown>)[wid]) || 1) : 1);
    for (const img of this.memberPool) {
      if (img.texture.key === key && img.getData('h') === h) continue;
      img.setTexture(key).setOrigin(0.5, 0.8);
      img.setData('base', h / img.height).setData('h', h);
    }
    const m = ART.motion;
    const now = this.scene.time.now;
    const marching = run.bossUid === null && !run.dead;
    this.memberPool.forEach((img, i) => {
      const o = f[i];
      img.setVisible(!!o);
      if (!o) return;
      const base = img.getData('base') as number;
      // 隣どうしで足並みを少しずらす
      const w = this.walk(now, m.memberStepMs, (i % 2) * 0.5 + i * 0.13);
      const k = marching ? 1 : 0.3;
      img.setPosition(this.sx(run.squadX + o.dx), this.sy(run.distance + o.dy, run.distance) - w.bob * m.memberBobPx * k);
      img.setRotation(w.tilt * m.memberTiltRad * k * 0.5);
      img.setScale(base, base * (1 - w.squash * 0.04 * k));
    });
  }

  private drawEnemies(run: RunState): void {
    const live = new Set<number>();
    for (const e of run.enemies) {
      live.add(e.uid);
      const x = this.sx(e.x);
      const y = this.sy(e.y, run.distance);
      if (e.boss) {
        this.drawBoss(e, x, y);
        continue;
      }
      let img = this.enemyViews.get(e.uid);
      if (!img) {
        img = this.scene.add.image(0, 0, this.enemyKey(e.kind)).setDepth(500).setOrigin(0.5, 0.8);
        img.setData('base', ART.enemyHeight / img.height).setData('phase', (e.uid * 0.37) % 1);
        this.enemyViews.set(e.uid, img);
      }
      const m = ART.motion;
      const base = img.getData('base') as number;
      // 速い妖怪ほど、せかせか歩く
      const w = this.walk(this.scene.time.now * (e.speed / DATA.enemies.base.speed), m.enemyStepMs, img.getData('phase') as number);
      img.setPosition(x, y - w.bob * m.enemyBobPx);
      img.setRotation(w.tilt * m.enemyTiltRad * w.bob);
      img.setScale(base * (1 + w.squash * m.enemySquash * 0.5), base * (1 - w.squash * m.enemySquash));
      img.setDepth(500 + y / 10);
    }
    for (const [uid, img] of this.enemyViews) {
      if (live.has(uid)) continue;
      img.destroy();
      this.enemyViews.delete(uid);
    }
    for (const [uid, v] of this.bossViews) {
      if (live.has(uid)) continue;
      v.root.destroy();
      this.bossViews.delete(uid);
    }
  }

  private drawBoss(e: Enemy, x: number, y: number): void {
    let v = this.bossViews.get(e.uid);
    if (!v) {
      const root = this.scene.add.container(0, 0).setDepth(650);
      const key = `enemy_${e.kind}`;
      let body: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics;
      let top = DATA.enemies.bossRadius * PPM;
      let scale = 1;
      if (this.scene.textures.exists(key)) {
        const img = this.scene.add.image(0, 0, key).setOrigin(0.5, 0.75);
        scale = ART.bossHeight / img.height;
        img.setScale(scale);
        root.add(img);
        body = img;
        top = ART.bossHeight * 0.75;
      } else {
        const r = DATA.enemies.bossRadius * PPM;
        const g = this.scene.add.graphics();
        g.fillStyle(Phaser.Display.Color.HexStringToColor(e.color).color, 1);
        g.fillCircle(0, 0, r);
        g.lineStyle(5, 0x1a1010, 1);
        g.strokeCircle(0, 0, r);
        g.fillStyle(0xf3e6c8, 1);
        g.fillTriangle(-r * 0.6, -r * 0.6, -r * 0.3, -r * 0.75, -r * 0.7, -r * 1.2);
        g.fillTriangle(r * 0.6, -r * 0.6, r * 0.3, -r * 0.75, r * 0.7, -r * 1.2);
        const glyph = this.scene.add.text(0, 0, e.glyph, { fontFamily: FONT, fontSize: `${Math.round(r)}px`, color: '#1a1010', fontStyle: 'bold' }).setOrigin(0.5);
        root.add([g, glyph]);
        body = g;
      }
      const name = this.scene.add.text(0, -top - 70, e.name, { fontFamily: FONT, fontSize: '30px', color: INK, stroke: '#000', strokeThickness: 5 }).setOrigin(0.5);
      const hp = this.scene.add.text(0, -top - 30, '', { fontFamily: FONT, fontSize: '40px', color: '#ffffff', fontStyle: 'bold', backgroundColor: '#b8382f', padding: { x: 10, y: 2 } }).setOrigin(0.5);
      root.add([name, hp]);
      v = { root, body, hp, scale };
      this.bossViews.set(e.uid, v);
    }
    // ずしん、ずしんと重く歩く
    const m = ART.motion;
    const w = this.walk(this.scene.time.now, m.bossStepMs, 0);
    v.root.setPosition(x, y);
    v.body.setY(-w.bob * m.bossBobPx);
    v.body.setRotation(w.tilt * m.bossTiltRad * w.bob);
    v.body.setScale(v.scale * (1 + w.squash * m.bossSquash * 0.5), v.scale * (1 - w.squash * m.bossSquash));
    v.hp.setText(String(Math.ceil(Math.max(0, e.hp))));
  }

  private drawBullets(run: RunState): void {
    while (this.bulletPool.length < run.bullets.length) {
      this.bulletPool.push(this.scene.add.image(0, 0, 'ph_shuriken').setDepth(700));
    }
    const rot = this.scene.time.now / 30;
    this.bulletPool.forEach((img, i) => {
      const b = run.bullets[i];
      img.setVisible(!!b);
      if (!b) return;
      const key = this.bulletKey(b.weapon);
      if (img.texture.key !== key) img.setTexture(key);
      img.setPosition(this.sx(b.x), this.sy(b.y, run.distance)).setRotation(key === 'ph_shuriken' ? rot : 0);
    });
  }

  private drawFx(dtMs: number): void {
    this.fx.clear();
    for (const t of this.tracers) {
      t.life -= dtMs;
      this.fx.lineStyle(4, 0xffe080, Math.max(0, t.life / 120));
      this.fx.lineBetween(t.x0, t.y0, t.x1, t.y1);
    }
    this.tracers = this.tracers.filter((t) => t.life > 0);
  }

  // ---------- 文字 ----------

  floatText(x: number, y: number, s: string, color: string, size: number, force = false): void {
    if (!force && this.floats >= L.maxFloatTexts) return;
    this.floats++;
    const t = this.scene.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, fontStyle: 'bold', stroke: '#000', strokeThickness: 5 }).setOrigin(0.5).setDepth(1000);
    this.scene.tweens.add({
      targets: t,
      y: y - 60,
      alpha: 0,
      duration: 900,
      onComplete: () => {
        t.destroy();
        this.floats--;
      },
    });
  }

  // ---------- 毎フレーム ----------

  handle(events: RunEvent[], run: RunState): void {
    for (const e of events) {
      switch (e.type) {
        case 'gatePassed': {
          const diff = e.after - e.before;
          const color = diff >= 0 ? '#9fd8ff' : '#ff8a7a';
          this.floatText(this.sx(run.squadX), L.squadScreenY - 90, `${diff >= 0 ? '+' : ''}${diff}人`, color, 44, true);
          break;
        }
        case 'weaponChange':
          this.floatText(W / 2, L.squadScreenY - 150, `${DATA.weapons.weapons[e.weapon].name}に持ち替え！`, GOLD, 48, true);
          break;
        case 'weaponLocked':
          this.floatText(W / 2, L.squadScreenY - 150, '門が開いていない…', '#c8b890', 36, true);
          break;
        case 'gateUnlocked':
          this.floatText(W / 2, H * 0.4, '開門！', GOLD, 44, true);
          break;
        case 'memberLost':
          this.floatText(this.sx(e.x), this.sy(e.y, run.distance) - 20, '×', '#ff6a5a', 30);
          break;
        case 'statueWake':
          this.floatText(this.sx(e.statue.side * DATA.statues.x), this.sy(e.statue.y, run.distance) - 60, '仁王 覚醒！', GOLD, 36, true);
          break;
        case 'statueShot':
          this.tracers.push({
            x0: this.sx(e.statue.side * DATA.statues.x),
            y0: this.sy(e.statue.y, run.distance),
            x1: this.sx(e.target.x),
            y1: this.sy(e.target.y, run.distance),
            life: 120,
          });
          break;
        case 'bossAppear':
          this.floatText(W / 2, H * 0.3, `大妖「${e.enemy.name}」`, '#ff8a7a', 56, true);
          break;
        case 'bossKill':
          this.floatText(W / 2, H * 0.3, `${e.enemy.name} 討伐！`, GOLD, 56, true);
          break;
        default:
          break;
      }
    }
  }

  draw(run: RunState, dtMs: number): void {
    this.drawGround(run.distance);
    this.drawGates(run);
    this.drawStatues(run);
    this.drawEnemies(run);
    this.drawMembers(run);
    this.drawBullets(run);
    this.drawFx(dtMs);
  }

  /** 新しい旅のときに、残っている表示を消す */
  reset(): void {
    for (const img of this.enemyViews.values()) img.destroy();
    this.enemyViews.clear();
    for (const v of this.bossViews.values()) v.root.destroy();
    this.bossViews.clear();
    for (const v of this.gateViews.values()) {
      v.bg.destroy();
      v.left.destroy();
      v.right.destroy();
    }
    this.gateViews.clear();
    for (const v of this.statueViews.values()) {
      v.g.destroy();
      v.image?.destroy();
    }
    this.statueViews.clear();
    this.tracers = [];
  }
}

