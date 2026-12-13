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
import { FieldView } from '../ui/FieldView';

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
  private field!: FieldView;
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

  constructor() {
    super('Play');
  }

  preload(): void {
    // 絵が届いたものだけ読む（art.json で null のものは図形で代用）
    this.load.setPath(ART.basePath);
    if (ART.hero.walk) this.load.image('hero_walk', ART.hero.walk);
    if (ART.hero.attack) this.load.image('hero_attack', ART.hero.attack);
    if (ART.road) this.load.image('bg_road', ART.road);
    for (const [id, file] of Object.entries(ART.enemies as Record<string, string | null>)) {
      if (file) this.load.image(`enemy_${id}`, file);
    }
  }

  create(): void {
    this.save = loadSave();
    this.rng = createRng(Date.now() >>> 0);
    this.run = newRun(DATA, this.save.potLv);

    this.field = new FieldView(this);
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
    this.field.draw(this.run, deltaMs, this.time.now);
    this.refresh();
  }

  // ---------- 進行 ----------

  private handle(events: RunEvent[]): void {
    this.field.handle(events, this.run);
    for (const e of events) {
      if (e.type === 'gate') this.showGate(e.options);
      else if (e.type === 'gateChosen') this.onGateChosen(e.option);
      else if (e.type === 'dead') this.onDead();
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
    this.field.reset();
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
    this.field.floatText(W / 2, L.fieldTop + 160, `${o.name}をくぐった`, GOLD, 36, true);
  }

  private hideGate(): void {
    this.gatePanel?.destroy();
    this.gatePanel = null;
    this.gateTimer = null;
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
    this.statText.setText(`攻撃 ${s.atk} ・ ${s.attackInterval.toFixed(2)}秒ごとに${s.projectiles}本 ・ 貫通${s.pierce} ・ 射程${s.range}m ・ 回復${s.regen.toFixed(1)}`);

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
