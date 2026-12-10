import Phaser from 'phaser';
import dialogueData from '../../data/dialogue.json';
import layout from '../../data/layout.json';
import { sfx } from '../ui/Sfx';
import metaData from '../../data/meta.json';
import { createRng, type Rng } from '../systems/rng';
import { type DialogueBook } from '../systems/dialogue/dialogue';
import {
  applyRebirth,
  buyMeta,
  describeMeta,
  greetingTrigger,
  type MetaConfig,
  type MetaState,
  type MetaUpgradeDef,
  type RebirthOutcome,
  type RunSummary,
} from '../systems/meta/meta';
import { canBuy, costFor, isMaxed, levelOf } from '../systems/upgrade/upgrades';
import { DialogueBox } from '../ui/DialogueBox';
import { UpgradePanel } from '../ui/UpgradePanel';
import { getBook, getMeta, persist, setCarry, setMeta } from './session';
import { FONT } from '../ui/font';

const cfg = metaData as MetaConfig;
const S = layout.shop;

/**
 * 零時質店（転生画面）。結晶を受け取り、商人ドロスから永久強化を買って、朝へ戻る
 */
export class RebirthScene extends Phaser.Scene {
  private run!: RunSummary;
  private outcome!: RebirthOutcome;
  private state!: MetaState;
  private rng!: Rng;
  private book!: DialogueBook;
  private dialogue!: DialogueBox;
  private panel!: UpgradePanel<MetaUpgradeDef>;
  private gemText!: Phaser.GameObjects.Text;
  private buys = 0;
  private idleLeft = 0;
  private idleSaid = false;
  private pokes = 0;
  private leaving = false;

  constructor() {
    super('Rebirth');
  }

  init(data: { run: RunSummary }): void {
    this.run = data.run;
  }

  create(): void {
    this.rng = createRng(Date.now() >>> 0);
    this.buys = 0;
    this.idleLeft = S.idleMs;
    this.idleSaid = false;
    this.pokes = 0;
    this.leaving = false;

    this.outcome = applyRebirth(cfg, getMeta(this.registry), this.run);
    this.state = this.outcome.state;
    setMeta(this.registry, this.state);
    setCarry(this.registry, this.outcome.carried);
    this.book = getBook(this.registry);
    // 結晶を受け取ったら、すぐ保存する（ここで閉じても、同じ転生を二度数えない）
    void persist(this.registry, null);

    this.drawBackground();
    this.drawPortrait();
    this.drawSummary();

    this.dialogue = new DialogueBox(this, {
      ...S.dialogue,
      ...dialogueData.box,
      fontFamily: FONT,
      depth: 50,
      speakers: dialogueData.speakers,
    });

    this.panel = new UpgradePanel<MetaUpgradeDef>(
      this,
      cfg.upgrades,
      S.panel,
      FONT,
      40,
      (def) => this.onBuy(def),
      () => {},
      { title: '永久強化（蒸気結晶）', currency: ' 結晶', describe: describeMeta, closable: false },
    );
    this.panel.setOpen(true);

    this.makeLeaveButton();

    // 何か押したら、長居の台詞の時計を戻す
    this.input.on('pointerdown', () => {
      this.idleLeft = S.idleMs;
    });
    this.events.on(Phaser.Scenes.Events.UPDATE, this.tick, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.UPDATE, this.tick, this);
      this.input.off('pointerdown');
    });

    this.cameras.main.fadeIn(500, 0, 0, 0);
    this.greet();
    // 出した台詞も保存しておく
    void persist(this.registry, null);
  }

  private tick(_t: number, dt: number): void {
    this.panel.refresh(this.state.levels, this.state.gems);
    this.dialogue.update(dt);
    this.gemText.setText(`所持  ${this.state.gems} 結晶`);
    this.idleLeft -= dt;
    if (this.idleLeft <= 0 && !this.idleSaid && !this.leaving) {
      this.idleSaid = true;
      this.say('dross_idle');
    }
  }

  private say(trigger: string): boolean {
    const l = this.book.takeOne(trigger, this.rng);
    this.dialogue.push(l);
    return l.length > 0;
  }

  private greet(): void {
    const o = this.outcome;
    if (o.firstVisit) {
      this.dialogue.push(this.book.take('dross_first'));
    } else {
      this.say(greetingTrigger(o, this.run));
    }
    if (o.lore !== null) this.dialogue.push(this.book.take(`dross_lore_${o.lore}`));
  }

  // ---------- 買い物 ----------

  private onBuy(def: MetaUpgradeDef): void {
    if (this.leaving) return;
    if (isMaxed(def, this.state.levels)) {
      this.say('dross_maxed');
      return;
    }
    if (!canBuy(def, this.state.levels, this.state.gems)) {
      this.say(this.state.gems === 0 ? 'dross_noGems' : 'dross_short');
      return;
    }
    const cost = costFor(def, levelOf(this.state.levels, def.id));
    const next = buyMeta(def, this.state);
    if (!next) return;
    sfx.play('buy');
    this.state = next;
    setMeta(this.registry, next);
    void persist(this.registry, null);
    this.buys++;
    this.reactToBuy(def, cost);
  }

  private reactToBuy(def: MetaUpgradeDef, cost: number): void {
    const allMaxed = cfg.upgrades.every((u) => isMaxed(u, this.state.levels));
    if (allMaxed) {
      this.say('dross_allMaxed');
      return;
    }
    if (this.book.hasUnseen('dross_firstBuy')) {
      this.dialogue.push(this.book.take('dross_firstBuy'));
      return;
    }
    if (cost >= cfg.expensiveCost && this.say('dross_expensive')) return;
    if (this.buys === cfg.buySpree && this.say('dross_spree')) return;
    if (isMaxed(def, this.state.levels) && this.say('dross_maxed')) return;
    // 系統ごとの台詞と、ふつうの台詞をまぜる
    if (this.rng.chance(0.5) && this.say(`dross_buy_${def.category}`)) return;
    this.say('dross_buy');
  }

  // ---------- 朝へ戻る ----------

  private makeLeaveButton(): void {
    const L = S.leave;
    const bg = this.add
      .rectangle(L.x, L.y, L.width, L.height, 0x3a2550, 0.95)
      .setStrokeStyle(3, 0xc9a8e8)
      .setInteractive({ useHandCursor: true })
      .setDepth(60);
    this.add
      .text(L.x, L.y, '朝へ戻る', { fontFamily: FONT, fontSize: `${L.fontSize}px`, color: '#fff2d0', stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(61);
    bg.on('pointerdown', () => this.leave());
  }

  private leave(): void {
    if (this.leaving) return;
    this.leaving = true;
    if (this.buys === 0) {
      const affordable = cfg.upgrades.some((u) => canBuy(u, this.state.levels, this.state.gems));
      this.say(affordable ? 'dross_leaveHoard' : 'dross_leaveNoBuy');
    } else {
      this.say('dross_leave');
    }
    this.time.delayedCall(1600, () => {
      this.cameras.main.fadeOut(700, 0, 0, 0);
      this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start('Play'));
    });
  }

  // ---------- 表示 ----------

  private drawBackground(): void {
    const W = layout.gameWidth;
    const H = layout.gameHeight;
    if (this.textures.exists('shop_bg')) {
      // 店の絵は左の列（ドロスの後ろ）に敷き、右は暗い店の奥にする
      const g = this.add.graphics();
      g.fillGradientStyle(0x1a1024, 0x0b0806, 0x1a1024, 0x0b0806, 1);
      g.fillRect(0, 0, W, H);
      const bw = S.bgWidth;
      const bg = this.add.image(bw / 2, H / 2 + S.bgOffsetY, 'shop_bg');
      const s = Math.max(bw / bg.width, H / bg.height);
      bg.setScale(s);
      bg.setCrop((bg.width - bw / s) / 2, (bg.height - H / s) / 2 - S.bgOffsetY / s, bw / s, H / s);
      this.add.rectangle(0, 0, W, H, 0x000000, 0.2).setOrigin(0, 0);
    } else {
      // 仮の背景：暗い紫の店内と、零時で止まった大時計
      const g = this.add.graphics();
      g.fillGradientStyle(0x1a1024, 0x1a1024, 0x07050a, 0x07050a, 1);
      g.fillRect(0, 0, W, H);
      // 文字の後ろに来るので、時計は薄く描く
      const c = this.add.graphics().setAlpha(0.3);
      const cx = 200;
      const cy = 260;
      const r = 120;
      c.lineStyle(6, 0x6b5330, 0.8).strokeCircle(cx, cy, r);
      c.fillStyle(0x24182e, 0.9).fillCircle(cx, cy, r - 4);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const inner = i % 3 === 0 ? r - 26 : r - 16;
        c.lineStyle(i % 3 === 0 ? 5 : 3, 0xb8955a, 0.8);
        c.lineBetween(cx + Math.sin(a) * inner, cy - Math.cos(a) * inner, cx + Math.sin(a) * (r - 8), cy - Math.cos(a) * (r - 8));
      }
      c.lineStyle(8, 0xd9a441, 0.9).lineBetween(cx, cy, cx, cy - r + 30);
      c.lineStyle(5, 0xd9a441, 0.9).lineBetween(cx, cy, cx + 2, cy - r + 50);
      c.fillStyle(0xd9a441, 1).fillCircle(cx, cy, 8);
      this.add.rectangle(0, 0, W, H, 0x000000, 0.25).setOrigin(0, 0);
    }
    this.add
      .text(S.titleX, S.titleY, '零時質店', {
        fontFamily: FONT,
        fontSize: `${S.titleSize}px`,
        color: '#c9a8e8',
        stroke: '#000',
        strokeThickness: 8,
      })
      .setOrigin(0.5);
  }

  private drawPortrait(): void {
    const P = S.portrait;
    if (this.textures.exists('dross')) {
      const img = this.add.image(P.x, P.y + P.height / 2, 'dross').setOrigin(0.5, 1);
      img.setScale(P.height / img.height);
    } else {
      // 仮のドロス：山高帽と長い外套の影、片眼鏡の光
      const g = this.add.graphics({ x: P.x, y: P.y });
      const h = P.height;
      g.fillStyle(0x0b0810, 1);
      g.fillRect(-36, -h / 2, 72, 50); // 帽子
      g.fillRect(-62, -h / 2 + 46, 124, 12); // つば
      g.fillCircle(0, -h / 2 + 86, 34); // 頭
      g.fillTriangle(-30, -h / 2 + 110, 30, -h / 2 + 110, 0, -h / 2 + 140); // 襟
      g.fillTriangle(-90, h / 2, 90, h / 2, 0, -h / 2 + 100); // 外套
      g.lineStyle(3, 0xc9a8e8, 0.9).strokeCircle(12, -h / 2 + 82, 10);
      g.fillStyle(0xfff2d0, 0.9).fillCircle(16, -h / 2 + 78, 3);
    }
    // ドロスを何度も押すと、ひとこと
    const target = this.add.zone(P.x, P.y, 180, P.height).setInteractive({ useHandCursor: true });
    target.on('pointerdown', () => {
      this.pokes++;
      if (this.pokes === S.pokeCount) this.say('dross_poke');
    });
  }

  private drawSummary(): void {
    const s = S.summary;
    const o = this.outcome;
    const r = this.run;
    const bosses = r.midBosses + r.bigBosses > 0 ? `　ボス撃破 ${r.midBosses + r.bigBosses}` : '';
    const lines = [
      `転生 ${o.state.rebirths} 回目　到達 ${r.distanceM ?? (r.maxFloor - 1) * 100}m${r.manual ? '（帰還）' : ''}${bosses}`,
      `蒸気結晶 +${o.gained.total}（距離 +${o.gained.floor}${o.gained.boss > 0 ? `／ボス +${o.gained.boss}` : ''}${r.manual ? '' : '・倒れて戻ると少ない'}）　朝に残る金貨 ${o.carried}`,
    ];
    const style = {
      fontFamily: FONT,
      fontSize: `${s.fontSize}px`,
      color: '#f0d9a8',
      stroke: '#000',
      strokeThickness: 5,
      lineSpacing: s.lineSpacing,
      align: 'center',
      wordWrap: { width: S.panel.right - S.panel.left, useAdvancedWrap: true },
    };
    this.add.text(s.x, s.y, lines.join('\n'), style).setOrigin(0.5, 0).setDepth(5);
    // 所持している結晶は、強化の一覧の見出しの右に出す
    const p = S.panel;
    this.gemText = this.add
      .text(p.right - 20, p.top + p.titleHeight / 2, '', { ...style, wordWrap: undefined, fontSize: `${s.gemFontSize}px`, color: '#c9a8e8' })
      .setOrigin(1, 0.5)
      .setDepth(45);
  }
}
