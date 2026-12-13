import Phaser from 'phaser';
import L from '../../data/layout.json';
import ART from '../../data/art.json';
import { DATA } from '../data';
import { createRng, type Rng } from '../systems/rng';
import { newRun, squadLimit, step, type RunState } from '../systems/run';
import { buyPotential, gemsForRun, potentialCost } from '../systems/meta';
import type { SaveData } from '../systems/save';
import { loadSave, writeSave } from '../save/store';
import { FieldView } from '../ui/FieldView';

const W = L.gameWidth;
const H = L.gameHeight;
const FONT = L.font;
const INK = '#f3e6c8';
const GOLD = '#e8b84a';
const GEM = '#9fd8e8';

/** 押せるボタン（指で押せる大きさ。ホバーには頼らない） */
interface Button {
  bg: Phaser.GameObjects.Rectangle;
  title: Phaser.GameObjects.Text;
  sub: Phaser.GameObjects.Text;
  setEnabled(on: boolean): void;
}

type Screen = 'title' | 'play' | 'result';

export class PlayScene extends Phaser.Scene {
  private save!: SaveData;
  private run!: RunState;
  private rng!: Rng;
  private screen: Screen = 'title';
  private field!: FieldView;
  private distText!: Phaser.GameObjects.Text;
  private countText!: Phaser.GameObjects.Text;
  private gemText!: Phaser.GameObjects.Text;
  private overlay: Phaser.GameObjects.Container | null = null;
  private drag: { px: number; x: number } | null = null;
  private keys: Record<string, Phaser.Input.Keyboard.Key> = {};
  private lastResult: { gained: number; best: boolean } | null = null;

  constructor() {
    super('Play');
  }

  preload(): void {
    // 絵が届いたものだけ読む（art.json で null のものは図形で代用）
    this.load.setPath(ART.basePath);
    if (ART.portrait) this.load.image('portrait', ART.portrait);
    for (const [id, file] of Object.entries(ART.members as Record<string, string | null>)) if (file) this.load.image(`member_${id}`, file);
    if (ART.road) this.load.image('road', ART.road);
    if (ART.statue) this.load.image('statue', ART.statue);
    if (ART.statueAwake) this.load.image('statueAwake', ART.statueAwake);
    const files = { ...(ART.enemies as Record<string, string | null>), ...(ART.bosses as Record<string, string | null>) };
    for (const [id, file] of Object.entries(files)) if (file) this.load.image(`enemy_${id}`, file);
  }

  create(): void {
    this.save = loadSave();
    this.rng = createRng(Date.now() >>> 0);
    this.run = newRun(DATA, this.save.potLv);
    this.field = new FieldView(this);
    this.makeHeader();
    this.setupInput();
    this.showTitle();

    // ブラウザが裏に回ったら保存する（Phaser は裏に回ると自動で止まる）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) writeSave(this.save);
    });
  }

  update(_t: number, deltaMs: number): void {
    if (this.screen === 'play' && !this.overlay) {
      this.readKeys(deltaMs / 1000);
      // 大きく飛んだときに一気に進まないよう、細かく分けて進める
      let dt = Math.min(deltaMs / 1000, 0.1);
      while (dt > 0 && !this.run.dead) {
        const d = Math.min(dt, 1 / 30);
        dt -= d;
        const ev = step(this.run, d, DATA, this.save.potLv, this.rng);
        this.field.handle(ev, this.run);
        if (ev.some((e) => e.type === 'dead')) this.onDead();
      }
    }
    this.field.draw(this.run, deltaMs);
    this.refreshHeader();
  }

  // ---------- 操作：指でなぞって左右に動かす（PCは A/D・←→ でも） ----------

  private setupInput(): void {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.screen !== 'play' || this.overlay) return;
      this.drag = { px: p.x, x: this.run.targetX };
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drag || !p.isDown) return;
      const lim = squadLimit(DATA, this.run.count);
      const x = this.drag.x + this.field.toRoadX(W / 2 + (p.x - this.drag.px) * L.dragSensitivity);
      this.run.targetX = Math.max(-lim, Math.min(lim, x));
      // 道の端を越えてなぞった分は捨てる（戻すとすぐ反応するように）
      if (x !== this.run.targetX) this.drag = { px: p.x, x: this.run.targetX };
    });
    this.input.on('pointerup', () => (this.drag = null));
    const kb = this.input.keyboard;
    if (kb) this.keys = kb.addKeys('A,D,LEFT,RIGHT') as Record<string, Phaser.Input.Keyboard.Key>;
  }

  private readKeys(dt: number): void {
    const k = this.keys;
    if (!k.A) return;
    const dir = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0);
    if (dir === 0) return;
    const lim = squadLimit(DATA, this.run.count);
    this.run.targetX = Math.max(-lim, Math.min(lim, this.run.squadX + dir * DATA.squad.moveSpeed * dt * 2));
  }

  // ---------- 流れ ----------

  private startRun(): void {
    this.closeOverlay();
    this.field.reset();
    this.run = newRun(DATA, this.save.potLv);
    this.screen = 'play';
  }

  private onDead(): void {
    const gained = gemsForRun(DATA, this.save.potLv, this.run.distance, this.run.bossKills);
    const best = this.run.distance > this.save.bestDistance;
    this.save.gems += gained;
    this.save.runs += 1;
    this.save.bestDistance = Math.max(this.save.bestDistance, this.run.distance);
    writeSave(this.save);
    this.lastResult = { gained, best };
    this.screen = 'result';
    this.drag = null;
    this.time.delayedCall(700, () => this.showResult());
  }

  // ---------- 画面上部 ----------

  private makeHeader(): void {
    this.add.rectangle(0, 0, W, L.headerHeight, 0x14101c, 0.85).setOrigin(0).setDepth(1500);
    this.distText = this.add.text(W / 2, 60, '0 m', { fontFamily: FONT, fontSize: '72px', color: INK, fontStyle: 'bold' }).setOrigin(0.5).setDepth(1501);
    this.countText = this.add.text(24, 120, '', { fontFamily: FONT, fontSize: '32px', color: '#9fd8ff' }).setOrigin(0, 0.5).setDepth(1501);
    this.gemText = this.add.text(W - 24, 120, '', { fontFamily: FONT, fontSize: '32px', color: GEM }).setOrigin(1, 0.5).setDepth(1501);
  }

  private refreshHeader(): void {
    this.distText.setText(`${Math.floor(this.run.distance)} m`);
    this.countText.setText(`侍 ${this.run.count}人・${DATA.weapons.weapons[this.run.weapon].name}`);
    this.gemText.setText(`魂玉 ${this.save.gems}`);
  }

  // ---------- ボタンと重ねる画面 ----------

  private makeButton(x: number, y: number, w: number, h: number, label: string, onTap: () => void): Button {
    const bg = this.add.rectangle(x, y, w, h, 0x3a2a20).setOrigin(0).setStrokeStyle(3, 0x8a6a40).setInteractive();
    const title = this.add.text(x + w / 2, y + h * 0.38, label, { fontFamily: FONT, fontSize: '34px', color: INK, fontStyle: 'bold' }).setOrigin(0.5);
    const sub = this.add.text(x + w / 2, y + h * 0.76, '', { fontFamily: FONT, fontSize: '20px', color: '#c8b890' }).setOrigin(0.5);
    let enabled = true;
    bg.on('pointerdown', () => {
      if (!enabled) return;
      bg.setFillStyle(0x5a4030);
      onTap();
    });
    bg.on('pointerup', () => bg.setFillStyle(0x3a2a20));
    bg.on('pointerout', () => bg.setFillStyle(0x3a2a20));
    return {
      bg,
      title,
      sub,
      setEnabled(on: boolean) {
        enabled = on;
        bg.setAlpha(on ? 1 : 0.5);
        title.setAlpha(on ? 1 : 0.6);
      },
    };
  }

  private closeOverlay(): void {
    this.overlay?.destroy();
    this.overlay = null;
  }

  private openOverlay(): Phaser.GameObjects.Container {
    this.closeOverlay();
    const c = this.add.container(0, 0).setDepth(2000);
    // 下の画面を押せないように全体を覆う
    c.add(this.add.rectangle(0, 0, W, H, 0x0a0810, 0.9).setOrigin(0).setInteractive());
    this.overlay = c;
    return c;
  }

  private overlayButton(c: Phaser.GameObjects.Container, x: number, y: number, w: number, label: string, sub: string, onTap: () => void): Button {
    const b = this.makeButton(x, y, w, L.buttonHeight, label, onTap);
    b.sub.setText(sub);
    c.add([b.bg, b.title, b.sub]);
    return b;
  }

  private text(c: Phaser.GameObjects.Container, y: number, s: string, size: number, color = INK): void {
    c.add(this.add.text(W / 2, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, align: 'center' }).setOrigin(0.5));
  }

  private showTitle(): void {
    this.screen = 'title';
    const c = this.openOverlay();
    if (this.textures.exists('portrait')) {
      const img = this.add.image(W / 2, 660, 'portrait').setOrigin(0.5, 1);
      img.setScale(400 / img.height);
      c.add(img);
    }
    this.text(c, 150, '鬼灯道中', 88);
    this.text(c, 230, '妖怪の群れを手裏剣で払い、どこまで進めるか', 26, '#c8b890');
    this.text(c, 710, `最高記録 ${Math.floor(this.save.bestDistance)} m`, 34);
    this.text(c, 760, `魂玉 ${this.save.gems}`, 34, GEM);
    this.overlayButton(c, 60, 830, W - 120, '出陣', '指で左右になぞって部隊を動かす', () => this.startRun());
    this.overlayButton(c, 60, 950, W - 120, '潜在を磨く', '魂玉で永久に強くなる', () => this.showPotentials());
  }

  private showResult(): void {
    const r = this.lastResult ?? { gained: 0, best: false };
    const c = this.openOverlay();
    this.text(c, 300, '部隊、全滅……', 64);
    this.text(c, 400, `到達 ${Math.floor(this.run.distance)} m`, 52);
    if (r.best) this.text(c, 460, '最高記録 更新！', 32, GOLD);
    this.text(c, 530, `払った妖怪 ${this.run.kills}　大妖 ${this.run.bossKills}`, 28, '#c8b890');
    this.text(c, 620, `魂玉 +${r.gained}`, 56, GEM);
    this.overlayButton(c, 60, 760, W - 120, '潜在を磨く', `魂玉 ${this.save.gems}`, () => this.showPotentials());
    this.overlayButton(c, 60, 880, W - 120, 'もう一度 出陣', '0m から', () => this.startRun());
  }

  private showPotentials(): void {
    const from = this.screen;
    const c = this.openOverlay();
    this.text(c, 90, '潜在', 60);
    const gem = this.add.text(W / 2, 160, '', { fontFamily: FONT, fontSize: '32px', color: GEM }).setOrigin(0.5);
    c.add(gem);
    const rows: (() => void)[] = [];
    DATA.potentials.potentials.forEach((p, i) => {
      const y = 220 + i * 150;
      const label = this.add.text(40, y + 22, '', { fontFamily: FONT, fontSize: '34px', color: INK });
      const desc = this.add.text(40, y + 70, '', { fontFamily: FONT, fontSize: '22px', color: '#c8b890' });
      c.add([label, desc]);
      const b = this.overlayButton(c, W - 260, y + 14, 220, '磨く', '', () => {
        const res = buyPotential(DATA, this.save.potLv, this.save.gems, p.id);
        if (!res) return;
        this.save.potLv = res.potLv;
        this.save.gems = res.gems;
        writeSave(this.save);
        rows.forEach((r) => r());
      });
      rows.push(() => {
        const lv = this.save.potLv[p.id] ?? 0;
        const cost = potentialCost(DATA, this.save.potLv, p.id);
        label.setText(`${p.name}  Lv${lv}`);
        desc.setText(`${p.desc.replace('{v}', String(p.perLevel * lv))}（次 +${p.perLevel}）`);
        b.sub.setText(cost === null ? '最大' : `魂玉 ${cost}`);
        b.setEnabled(cost !== null && this.save.gems >= cost);
        gem.setText(`魂玉 ${this.save.gems}`);
      });
    });
    rows.forEach((r) => r());
    this.overlayButton(c, 60, H - 150, W - 120, '戻る', '', () => (from === 'result' ? this.showResult() : this.showTitle()));
  }
}
