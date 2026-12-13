import Phaser from 'phaser';
import L from '../../data/layout.json';
import ART from '../../data/art.json';
import { DATA } from '../data';
import { createRng, type Rng } from '../systems/rng';
import { buyUpgrade, chooseGate, newRun, step, upgradeCost, type RunEvent, type RunState } from '../systems/run';
import type { GateOption } from '../systems/types';
import { heroStats } from '../systems/stats';
import { buyPotential, gemsForRun, potentialCost } from '../systems/meta';
import type { SaveData } from '../systems/save';
import { loadSave, writeSave } from '../save/store';

const W = L.gameWidth;
const H = L.gameHeight;
const FONT = L.font;
const INK = '#f3e6c8';
const GOLD = '#e8b84a';
const SHU = 0xc8443a; // 朱色

/** 押せるボタン（指で押せる大きさ。ホバーには頼らない） */
interface Button {
  bg: Phaser.GameObjects.Rectangle;
  title: Phaser.GameObjects.Text;
  sub: Phaser.GameObjects.Text;
  setEnabled(on: boolean): void;
}

export class PlayScene extends Phaser.Scene {
  private save!: SaveData;
  private run!: RunState;
  private rng!: Rng;
  private autoBuy = false;
  private saveTimer = 0;

  // 表示
  private far!: Phaser.GameObjects.Graphics;
  private near!: Phaser.GameObjects.Graphics;
  private hero!: Phaser.GameObjects.Container;
  private enemyView!: Phaser.GameObjects.Container;
  private heroImage: Phaser.GameObjects.Image | null = null;
  private enemyImage!: Phaser.GameObjects.Image;
  private enemyBody!: Phaser.GameObjects.Graphics;
  private enemyGlyph!: Phaser.GameObjects.Text;
  private enemyName!: Phaser.GameObjects.Text;
  private enemyHpBar!: Phaser.GameObjects.Graphics;
  private distText!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  private coinText!: Phaser.GameObjects.Text;
  private gemText!: Phaser.GameObjects.Text;
  private hpBar!: Phaser.GameObjects.Graphics;
  private hpText!: Phaser.GameObjects.Text;
  private statText!: Phaser.GameObjects.Text;
  private upButtons = new Map<string, Button>();
  private autoButton!: Button;
  private overlay: Phaser.GameObjects.Container | null = null;
  private gatePanel: Phaser.GameObjects.Container | null = null;
  private gateTimer: Phaser.GameObjects.Text | null = null;
  private heroLunge = 0;
  private enemyFlash = 0;

  constructor() {
    super('Play');
  }

  preload(): void {
    // 絵が届いたものだけ読む（art.json で null のものは図形で代用）
    this.load.setPath(ART.basePath);
    if (ART.hero.walk) this.load.image('hero_walk', ART.hero.walk);
    if (ART.hero.attack) this.load.image('hero_attack', ART.hero.attack);
    for (const [id, file] of Object.entries(ART.enemies as Record<string, string | null>)) {
      if (file) this.load.image(`enemy_${id}`, file);
    }
  }

  create(): void {
    this.save = loadSave();
    this.rng = createRng(Date.now() >>> 0);
    this.run = newRun(DATA, this.save.potLv);

    this.drawSky();
    this.far = this.add.graphics();
    this.near = this.add.graphics();
    this.drawGround();
    this.hero = this.makeHero();
    this.makeEnemyView();
    this.makeHeader();
    this.makePanel();
    this.refresh();

    // ブラウザが裏に回ったら保存する（Phaser は裏に回ると自動で止まる）
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) writeSave(this.save);
    });
  }

  update(_t: number, deltaMs: number): void {
    if (this.overlay) return; // 結果・潜在の画面を開いている間は止める
    // 大きく飛んだときに一気に進まないよう、細かく分けて進める
    let dt = Math.min(deltaMs / 1000, 0.25);
    while (dt > 0 && !this.run.dead) {
      const d = Math.min(dt, 0.05);
      dt -= d;
      this.handle(step(this.run, d, DATA, this.save.potLv, this.rng));
    }
    if (this.autoBuy) this.autoUpgrade();

    this.saveTimer += deltaMs / 1000;
    if (this.saveTimer >= L.autosaveSeconds) {
      this.saveTimer = 0;
      this.save.bestDistance = Math.max(this.save.bestDistance, this.run.distance);
      writeSave(this.save);
    }
    this.heroLunge = Math.max(0, this.heroLunge - deltaMs / 120);
    this.enemyFlash = Math.max(0, this.enemyFlash - deltaMs / 150);
    this.refresh();
  }

  // ---------- 進行 ----------

  private handle(events: RunEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'heroHit':
          this.heroLunge = 1;
          this.enemyFlash = 1;
          this.floatText(L.heroX + 90, L.groundY - 150, e.crit ? `会心 ${e.damage}` : `${e.damage}`, e.crit ? GOLD : INK, e.crit ? 40 : 30);
          break;
        case 'enemyHit':
          this.floatText(L.heroX, L.groundY - 160, `-${e.damage}`, '#ff6a5a', 28);
          this.cameras.main.shake(80, 0.004);
          break;
        case 'kill':
          this.floatText(L.heroX + 100, L.groundY - 200, `小判 +${e.coin}`, GOLD, 30);
          if (e.enemy.boss) this.floatText(W / 2, L.fieldTop + 120, `${e.enemy.name} 討伐！`, GOLD, 48);
          break;
        case 'spawn':
          if (e.enemy.boss) this.floatText(W / 2, L.fieldTop + 120, `大妖「${e.enemy.name}」`, '#ff8a7a', 48);
          break;
        case 'gate':
          this.showGate(e.options);
          break;
        case 'gateChosen':
          this.onGateChosen(e.option);
          break;
        case 'dead':
          this.onDead();
          break;
      }
    }
  }

  /** 自動強化：買える中でいちばん安いものを買う */
  private autoUpgrade(): void {
    for (let i = 0; i < 10; i++) {
      const ids = DATA.upgrades.upgrades.map((u) => u.id);
      ids.sort((a, b) => upgradeCost(DATA, this.run, a) - upgradeCost(DATA, this.run, b));
      if (!buyUpgrade(DATA, this.run, this.save.potLv, ids[0])) return;
    }
  }

  private onDead(): void {
    const gained = gemsForRun(DATA, this.save.potLv, this.run.distance, this.run.bossKills);
    const best = this.run.distance > this.save.bestDistance;
    this.save.gems += gained;
    this.save.runs += 1;
    this.save.bestDistance = Math.max(this.save.bestDistance, this.run.distance);
    writeSave(this.save);
    this.time.delayedCall(600, () => this.showResult(gained, best));
  }

  private restart(): void {
    this.run = newRun(DATA, this.save.potLv);
    this.hideGate();
    this.closeOverlay();
  }

  // ---------- 鳥居の門（2つから1つを選ぶ） ----------

  private showGate(options: GateOption[]): void {
    this.hideGate();
    const c = this.add.container(0, 0);
    const top = L.fieldTop + 20;
    c.add(this.add.rectangle(0, L.fieldTop, W, L.fieldBottom - L.fieldTop, 0x0a0810, 0.55).setOrigin(0));
    c.add(this.add.text(W / 2, top + 40, '鳥居の門 ― どちらをくぐる？', { fontFamily: FONT, fontSize: '36px', color: INK, stroke: '#000', strokeThickness: 4 }).setOrigin(0.5));
    this.gateTimer = this.add.text(W / 2, top + 90, '', { fontFamily: FONT, fontSize: '22px', color: '#c8b890' }).setOrigin(0.5);
    c.add(this.gateTimer);
    const bw = (W - 48) / options.length;
    options.forEach((o, i) => {
      const x = 16 + i * (bw + 16);
      const y = top + 130;
      const h = 300;
      const bg = this.add.rectangle(x, y, bw, h, 0x2a1a14, 0.95).setOrigin(0).setStrokeStyle(4, SHU).setInteractive();
      const g = this.add.graphics();
      // 門の形（柱2本と笠木）
      g.fillStyle(SHU, 1);
      g.fillRect(x + bw * 0.22, y + 40, 12, 120);
      g.fillRect(x + bw * 0.78 - 12, y + 40, 12, 120);
      g.fillRect(x + bw * 0.12, y + 30, bw * 0.76, 14);
      g.fillRect(x + bw * 0.18, y + 62, bw * 0.64, 8);
      const name = this.add.text(x + bw / 2, y + 200, o.name, { fontFamily: FONT, fontSize: '32px', color: INK, fontStyle: 'bold' }).setOrigin(0.5);
      const desc = this.add.text(x + bw / 2, y + 250, o.desc.replace('{v}', String(o.value)), { fontFamily: FONT, fontSize: '26px', color: GOLD }).setOrigin(0.5);
      bg.on('pointerdown', () => {
        const opt = chooseGate(DATA, this.run, this.save.potLv, i);
        if (opt) this.onGateChosen(opt);
      });
      c.add([bg, g, name, desc]);
    });
    this.gatePanel = c;
  }

  private onGateChosen(o: GateOption): void {
    this.hideGate();
    this.floatText(W / 2, L.fieldTop + 160, `${o.name}をくぐった`, GOLD, 36);
  }

  private hideGate(): void {
    this.gatePanel?.destroy();
    this.gatePanel = null;
    this.gateTimer = null;
  }

  // ---------- 描画：背景 ----------

  private drawSky(): void {
    const g = this.add.graphics();
    // 夕暮れの空（藍 → 茜）
    g.fillGradientStyle(0x1d1838, 0x1d1838, 0xc0603a, 0xc0603a, 1);
    g.fillRect(0, L.fieldTop, W, L.groundY - L.fieldTop);
    // 月
    g.fillStyle(0xf6e7c1, 0.9);
    g.fillCircle(W - 130, L.fieldTop + 110, 46);
  }

  private drawGround(): void {
    const g = this.add.graphics();
    g.fillStyle(0x2a1f1a, 1);
    g.fillRect(0, L.groundY, W, L.fieldBottom - L.groundY);
    g.fillStyle(0x4a3a2c, 1);
    g.fillRect(0, L.groundY, W, 10);
  }

  /** 遠くの山と、近くの鳥居・灯籠。距離に合わせて流す */
  private drawScroll(): void {
    const d = this.run.distance;
    const ppm = L.pxPerMeter;
    this.far.clear();
    this.far.fillStyle(0x2b2340, 1);
    const off = (d * ppm * 0.15) % 360;
    for (let x = -off - 360; x < W + 360; x += 360) {
      this.far.fillTriangle(x, L.groundY, x + 180, L.groundY - 230, x + 360, L.groundY);
      this.far.fillTriangle(x + 160, L.groundY, x + 290, L.groundY - 150, x + 420, L.groundY);
    }
    this.near.clear();
    // 10m ごとに灯籠、50m ごとに鳥居
    const start = Math.floor((d - L.heroX / ppm) / 10) * 10;
    for (let m = start; m < d + (W - L.heroX) / ppm + 10; m += 10) {
      const x = L.heroX + (m - d) * ppm;
      if (m % 50 === 0 && m > 0) this.drawTorii(x);
      else this.drawLantern(x);
    }
  }

  private drawTorii(x: number): void {
    const g = this.near;
    const y = L.groundY;
    g.fillStyle(SHU, 1);
    g.fillRect(x - 70, y - 200, 14, 200);
    g.fillRect(x + 56, y - 200, 14, 200);
    g.fillRect(x - 95, y - 215, 190, 16);
    g.fillRect(x - 80, y - 175, 160, 10);
    g.fillStyle(0x1a1010, 1);
    g.fillRect(x - 100, y - 225, 200, 10);
  }

  private drawLantern(x: number): void {
    const g = this.near;
    const y = L.groundY;
    g.fillStyle(0x5a5048, 1);
    g.fillRect(x - 5, y - 60, 10, 60);
    g.fillRect(x - 16, y - 70, 32, 8);
    g.fillStyle(0xf0b860, 0.85);
    g.fillRect(x - 11, y - 92, 22, 22);
    g.fillStyle(0x5a5048, 1);
    g.fillTriangle(x - 20, y - 92, x, y - 108, x + 20, y - 92);
  }

  // ---------- 描画：主人公と敵 ----------
  // 絵があれば絵を、無ければ図形の仮の絵を出す

  private makeHero(): Phaser.GameObjects.Container {
    if (this.textures.exists('hero_walk')) {
      this.heroImage = this.add.image(0, 0, 'hero_walk').setOrigin(0.5, 1);
      this.heroImage.setScale(ART.hero.height / this.heroImage.height);
      return this.add.container(L.heroX, L.groundY, [this.heroImage]);
    }
    const g = this.add.graphics();
    // 袴
    g.fillStyle(0x2c3550, 1);
    g.fillTriangle(-26, 0, 26, 0, 0, -60);
    // 胴
    g.fillStyle(0x6a2a2a, 1);
    g.fillRect(-18, -100, 36, 50);
    // 頭と笠
    g.fillStyle(0xe8d0b0, 1);
    g.fillCircle(0, -114, 14);
    g.fillStyle(0xb89a5a, 1);
    g.fillTriangle(-34, -116, 34, -116, 0, -140);
    // 刀
    g.lineStyle(5, 0xdfe6ee, 1);
    g.lineBetween(14, -80, 70, -120);
    return this.add.container(L.heroX, L.groundY, [g]);
  }

  private makeEnemyView(): void {
    this.enemyBody = this.add.graphics();
    this.enemyGlyph = this.add.text(0, -70, '', { fontFamily: FONT, fontSize: '48px', color: '#1a1010', fontStyle: 'bold' }).setOrigin(0.5);
    this.enemyName = this.add.text(0, -190, '', { fontFamily: FONT, fontSize: '26px', color: INK }).setOrigin(0.5);
    this.enemyHpBar = this.add.graphics();
    this.enemyImage = this.add.image(0, 0, '__DEFAULT').setOrigin(0.5, 1).setVisible(false);
    this.enemyView = this.add.container(0, L.groundY, [this.enemyBody, this.enemyImage, this.enemyGlyph, this.enemyName, this.enemyHpBar]);
    this.enemyView.setVisible(false);
  }

  private drawEnemy(): void {
    const e = this.run.enemy;
    if (!e) {
      this.enemyView.setVisible(false);
      return;
    }
    this.enemyView.setVisible(true);
    const scale = e.boss ? 1.6 : 1;
    const x = L.heroX + 110 + (e.at - this.run.distance) * L.pxPerMeter;
    this.enemyView.setPosition(x + this.enemyFlash * 8, L.groundY);
    const g = this.enemyBody;
    g.clear();
    const key = `enemy_${e.id}`;
    if (this.textures.exists(key)) {
      // 絵がある妖怪：絵を出し、名前と体力の棒は絵の上に置く
      const h = e.boss ? ART.bossHeight : ART.enemyHeight;
      this.enemyImage.setTexture(key).setVisible(true);
      this.enemyImage.setScale(h / this.enemyImage.height);
      if (this.enemyFlash > 0.5) this.enemyImage.setTintFill(0xffffff);
      else this.enemyImage.clearTint();
      this.enemyGlyph.setVisible(false);
      this.enemyName.setText(e.name).setY(-h - 40);
      this.drawEnemyHp(e.hp, e.maxHp, -h - 18, e.boss ? 1.6 : 1);
      return;
    }
    this.enemyImage.setVisible(false);
    this.enemyGlyph.setVisible(true);
    const col = Phaser.Display.Color.HexStringToColor(e.color).color;
    g.fillStyle(this.enemyFlash > 0.5 ? 0xffffff : col, 1);
    g.fillEllipse(0, -60 * scale, 90 * scale, 120 * scale);
    // 角
    g.fillStyle(0xf3e6c8, 1);
    g.fillTriangle(-24 * scale, -112 * scale, -12 * scale, -112 * scale, -20 * scale, -140 * scale);
    g.fillTriangle(12 * scale, -112 * scale, 24 * scale, -112 * scale, 20 * scale, -140 * scale);
    this.enemyGlyph.setText(e.glyph).setY(-60 * scale).setScale(scale);
    this.enemyName.setText(e.name).setY(-170 * scale);
    this.drawEnemyHp(e.hp, e.maxHp, -152 * scale, scale);
  }

  private drawEnemyHp(hp: number, maxHp: number, y: number, scale: number): void {
    const bw = 120 * scale;
    this.enemyHpBar.clear();
    this.enemyHpBar.fillStyle(0x000000, 0.6);
    this.enemyHpBar.fillRect(-bw / 2, y, bw, 10);
    this.enemyHpBar.fillStyle(SHU, 1);
    this.enemyHpBar.fillRect(-bw / 2, y, (bw * Math.max(0, hp)) / maxHp, 10);
  }

  /** 主人公の絵：歩いている間は小さく上下に揺らし、斬るときは攻撃の絵（あれば）にする */
  private animateHero(): void {
    if (!this.heroImage) return;
    const walking = !this.run.enemy && !this.run.gate && !this.run.dead;
    const bob = walking ? Math.abs(Math.sin((this.time.now / ART.hero.bobMs) * Math.PI)) * ART.hero.bobPx : 0;
    this.heroImage.setY(-bob);
    const attacking = this.heroLunge > 0.3 && this.textures.exists('hero_attack');
    const key = attacking ? 'hero_attack' : 'hero_walk';
    if (this.heroImage.texture.key !== key) {
      this.heroImage.setTexture(key);
      this.heroImage.setScale(ART.hero.height / this.heroImage.height);
    }
  }

  private floatText(x: number, y: number, s: string, color: string, size: number): void {
    const t = this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 4 }).setOrigin(0.5);
    this.tweens.add({ targets: t, y: y - 60, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }

  // ---------- 画面上部 ----------

  private makeHeader(): void {
    this.add.rectangle(0, 0, W, L.fieldTop, 0x14101c).setOrigin(0);
    this.distText = this.add.text(W / 2, 70, '0 m', { fontFamily: FONT, fontSize: '72px', color: INK, fontStyle: 'bold' }).setOrigin(0.5);
    this.bestText = this.add.text(W / 2, 130, '', { fontFamily: FONT, fontSize: '26px', color: '#a89a80' }).setOrigin(0.5);
    this.coinText = this.add.text(24, 180, '', { fontFamily: FONT, fontSize: '30px', color: GOLD }).setOrigin(0, 0.5);
    this.gemText = this.add.text(W - 24, 180, '', { fontFamily: FONT, fontSize: '30px', color: '#9fd8e8' }).setOrigin(1, 0.5);
  }

  // ---------- 画面下部（強化） ----------

  private makePanel(): void {
    this.add.rectangle(0, L.fieldBottom, W, H - L.fieldBottom, 0x1e1712).setOrigin(0);
    this.hpBar = this.add.graphics();
    this.hpText = this.add.text(W / 2, L.fieldBottom + 30, '', { fontFamily: FONT, fontSize: '24px', color: INK }).setOrigin(0.5);
    this.statText = this.add.text(W / 2, L.fieldBottom + 66, '', { fontFamily: FONT, fontSize: '22px', color: '#a89a80' }).setOrigin(0.5);

    const bw = (W - 48) / 2;
    const bh = L.buttonHeight;
    DATA.upgrades.upgrades.forEach((u, i) => {
      const x = 16 + (i % 2) * (bw + 16);
      const y = L.fieldBottom + 96 + Math.floor(i / 2) * (bh + 12);
      const b = this.makeButton(x, y, bw, bh, u.name, () => {
        buyUpgrade(DATA, this.run, this.save.potLv, u.id);
        this.refresh();
      });
      this.upButtons.set(u.id, b);
    });
    const y = L.fieldBottom + 96 + 2 * (bh + 12);
    this.autoButton = this.makeButton(16, y, bw, bh, '自動強化', () => {
      this.autoBuy = !this.autoBuy;
      this.refresh();
    });
    this.makeButton(32 + bw, y, bw, bh, '潜在を磨く', () => this.showPotentials()).sub.setText('魂玉で永久強化');
  }

  private makeButton(x: number, y: number, w: number, h: number, label: string, onTap: () => void): Button {
    const bg = this.add.rectangle(x, y, w, h, 0x3a2a20).setOrigin(0).setStrokeStyle(3, 0x8a6a40).setInteractive();
    const title = this.add.text(x + w / 2, y + h * 0.36, label, { fontFamily: FONT, fontSize: '30px', color: INK, fontStyle: 'bold' }).setOrigin(0.5);
    const sub = this.add.text(x + w / 2, y + h * 0.74, '', { fontFamily: FONT, fontSize: '20px', color: '#c8b890' }).setOrigin(0.5);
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

  private refresh(): void {
    const r = this.run;
    const s = heroStats(DATA, r.runLv, this.save.potLv, r.buffs);
    this.drawScroll();
    this.hero.setX(L.heroX + this.heroLunge * 20);
    this.animateHero();
    this.drawEnemy();
    this.distText.setText(`${Math.floor(r.distance)} m`);
    this.bestText.setText(`最高記録 ${Math.floor(Math.max(this.save.bestDistance, r.distance))} m`);
    this.coinText.setText(`小判 ${r.coins}`);
    this.gemText.setText(`魂玉 ${this.save.gems}`);

    const bw = W - 32;
    this.hpBar.clear();
    this.hpBar.fillStyle(0x000000, 0.6);
    this.hpBar.fillRect(16, L.fieldBottom + 14, bw, 32);
    this.hpBar.fillStyle(0x5aa860, 1);
    this.hpBar.fillRect(16, L.fieldBottom + 14, (bw * r.hp) / s.maxHp, 32);
    this.hpText.setText(`体力 ${Math.ceil(r.hp)} / ${s.maxHp}`);
    this.statText.setText(`攻撃 ${s.atk}  ・  攻撃間隔 ${s.attackInterval.toFixed(2)}秒  ・  回復 ${s.regen.toFixed(1)}/秒`);

    for (const u of DATA.upgrades.upgrades) {
      const b = this.upButtons.get(u.id)!;
      const cost = upgradeCost(DATA, r, u.id);
      b.title.setText(`${u.name}  Lv${r.runLv[u.id] ?? 0}`);
      b.sub.setText(`${u.desc.replace('{v}', String(u.perLevel))}　小判 ${cost}`);
      b.setEnabled(r.coins >= cost && !r.dead);
    }
    if (this.gateTimer && r.gate) {
      const left = Math.max(0, Math.ceil(DATA.gates.autoPickSeconds - r.gate.waited));
      this.gateTimer.setText(`${left}秒で左の門を自動で選びます`);
    }
    this.autoButton.sub.setText(this.autoBuy ? 'オン' : 'オフ');
    this.autoButton.bg.setStrokeStyle(3, this.autoBuy ? 0xe8b84a : 0x8a6a40);
  }

  // ---------- 重ねる画面（結果・潜在） ----------

  private closeOverlay(): void {
    this.overlay?.destroy();
    this.overlay = null;
  }

  private openOverlay(): Phaser.GameObjects.Container {
    this.closeOverlay();
    const c = this.add.container(0, 0);
    // 下の画面を押せないように全体を覆う
    c.add(this.add.rectangle(0, 0, W, H, 0x0a0810, 0.92).setOrigin(0).setInteractive());
    this.overlay = c;
    return c;
  }

  private overlayButton(c: Phaser.GameObjects.Container, x: number, y: number, w: number, label: string, sub: string, onTap: () => void): Button {
    const b = this.makeButton(x, y, w, L.buttonHeight, label, onTap);
    b.sub.setText(sub);
    c.add([b.bg, b.title, b.sub]);
    return b;
  }

  private showResult(gained: number, best: boolean): void {
    const c = this.openOverlay();
    const t = (y: number, s: string, size: number, color = INK) =>
      c.add(this.add.text(W / 2, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, align: 'center' }).setOrigin(0.5));
    t(300, '力尽きた……', 64);
    t(400, `到達 ${Math.floor(this.run.distance)} m`, 48);
    if (best) t(460, '最高記録 更新！', 32, GOLD);
    t(530, `討ち取った妖怪 ${this.run.kills}　大妖 ${this.run.bossKills}`, 26, '#c8b890');
    t(620, `魂玉 +${gained}`, 52, '#9fd8e8');
    this.overlayButton(c, 60, 760, W - 120, '潜在を磨く', `魂玉 ${this.save.gems}`, () => this.showPotentials());
    this.overlayButton(c, 60, 880, W - 120, '再び旅立つ', '0m から', () => this.restart());
  }

  private showPotentials(): void {
    const c = this.openOverlay();
    const title = this.add.text(W / 2, 90, '潜在', { fontFamily: FONT, fontSize: '56px', color: INK }).setOrigin(0.5);
    const gem = this.add.text(W / 2, 160, '', { fontFamily: FONT, fontSize: '32px', color: '#9fd8e8' }).setOrigin(0.5);
    c.add([title, gem]);
    const rows: { update(): void }[] = [];
    DATA.potentials.potentials.forEach((p, i) => {
      const y = 220 + i * 136;
      const label = this.add.text(40, y + 20, '', { fontFamily: FONT, fontSize: '32px', color: INK });
      const desc = this.add.text(40, y + 64, '', { fontFamily: FONT, fontSize: '22px', color: '#c8b890' });
      c.add([label, desc]);
      const b = this.overlayButton(c, W - 260, y + 10, 220, '磨く', '', () => {
        const res = buyPotential(DATA, this.save.potLv, this.save.gems, p.id);
        if (!res) return;
        this.save.potLv = res.potLv;
        this.save.gems = res.gems;
        writeSave(this.save);
        rows.forEach((r) => r.update());
      });
      rows.push({
        update: () => {
          const lv = this.save.potLv[p.id] ?? 0;
          const cost = potentialCost(DATA, this.save.potLv, p.id);
          label.setText(`${p.name}  Lv${lv}`);
          desc.setText(`${p.desc.replace('{v}', String(p.perLevel * lv))}（次 +${p.perLevel}）`);
          b.sub.setText(cost === null ? '最大' : `魂玉 ${cost}`);
          b.setEnabled(cost !== null && this.save.gems >= cost);
          gem.setText(`魂玉 ${this.save.gems}`);
        },
      });
    });
    rows.forEach((r) => r.update());
    const dead = this.run.dead;
    this.overlayButton(c, 60, H - 150, W - 120, dead ? '再び旅立つ' : '閉じる', dead ? '0m から' : '旅を続ける', () =>
      dead ? this.restart() : this.closeOverlay(),
    );
  }
}
