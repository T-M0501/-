import Phaser from 'phaser';
import battleData from '../../data/battle.json';
import enemyData from '../../data/enemies.json';
import layout from '../../data/layout.json';
import slotData from '../../data/slot.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';
import upgradeData from '../../data/upgrades.json';
import { Battle, type BattleConfig, type BattleEvent, type EnemyDef, type UnitDef } from '../systems/battle/battle';
import { createRng, type Rng } from '../systems/rng';
import { evaluate, gridFromStops, randomStops, type SlotConfig, type SpinResult, type SymbolDef } from '../systems/slot/slot';
import { buy, computeModifiers, type Modifiers, type UpgradeDef, type UpgradeLevels } from '../systems/upgrade/upgrades';
import { BattleView } from '../ui/BattleView';
import { UpgradePanel } from '../ui/UpgradePanel';
import { ReelView } from '../ui/ReelView';

const config = slotData as SlotConfig;
const symbols = symbolData.symbols as SymbolDef[];
const units = unitData.units as (UnitDef & { displayHeight: number })[];
const enemies = enemyData.enemies as (EnemyDef & { displayHeight: number })[];
const unitById = new Map(units.map((u) => [u.id, u]));
const enemyById = new Map(enemies.map((e) => [e.id, e]));
const upgradeDefs = upgradeData.upgrades as (UpgradeDef & { icon: string })[];

const FONT = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif';
const HUD_DEPTH = layout.battleView.depthHud;

export class PlayScene extends Phaser.Scene {
  private rng!: Rng;
  private reels: ReelView[] = [];
  private battle!: Battle;
  private battleView!: BattleView;
  private coins = 0;
  private levels: UpgradeLevels = {};
  private modifiers: Modifiers = computeModifiers(upgradeDefs, {});
  private upgradePanel!: UpgradePanel;
  private auto = false;
  private spinning = false;
  private autoTimer: Phaser.Time.TimerEvent | null = null;
  private stopTimers: Phaser.Time.TimerEvent[] = [];
  private coinText!: Phaser.GameObjects.Text;
  private floorText!: Phaser.GameObjects.Text;
  private unitText!: Phaser.GameObjects.Text;
  private baseBar!: Phaser.GameObjects.Rectangle;
  private baseText!: Phaser.GameObjects.Text;
  private resultText!: Phaser.GameObjects.Text;
  private bannerText!: Phaser.GameObjects.Text;
  private spinLabel!: Phaser.GameObjects.Text;
  private autoLabel!: Phaser.GameObjects.Text;
  private autoBg!: Phaser.GameObjects.Rectangle;
  /** 窓の位置（画面座標）。[リール][行] */
  private cellRects: Phaser.Geom.Rectangle[][] = [];

  constructor() {
    super('Play');
  }

  create(): void {
    // TODO(仕様未定): セーブを作るときに、シードの扱い（毎回変えるか、保存するか）を決める
    this.rng = createRng(Date.now() >>> 0);
    this.coins = slotData.startCoins;
    this.levels = {};
    this.modifiers = computeModifiers(upgradeDefs, this.levels);
    this.reels = [];
    this.cellRects = [];

    const W = layout.gameWidth;
    const H = layout.gameHeight;
    const bg = this.add.image(W / 2, H / 2, 'bg');
    bg.setScale(Math.max(W / bg.width, H / bg.height));

    this.createMachineAndReels();
    this.createHud();
    this.createButtons();

    this.battle = new Battle(battleData as BattleConfig, units, enemies, this.rng);
    this.battleView = new BattleView(this, {
      displayHeight: (side, kind) =>
        (side === 'ally' ? unitById.get(kind)?.displayHeight : enemyById.get(kind)?.displayHeight) ?? 80,
      tierScaleStep: layout.battleView.tierScaleStep,
      fontFamily: FONT,
    });

    this.upgradePanel = new UpgradePanel(
      this,
      upgradeDefs,
      layout.upgradePanel,
      FONT,
      HUD_DEPTH + 20,
      (def) => this.buyUpgrade(def),
      () => this.upgradePanel.setOpen(false),
    );

    this.events.on(Phaser.Scenes.Events.UPDATE, (_t: number, dt: number) => {
      // タブの切り替え直後などに、一度に大きく進みすぎないようにする
      const step = Math.min(dt, 100);
      for (const r of this.reels) r.update(step);
      const events = this.battle.step(step);
      this.handleBattleEvents(events);
      this.battleView.sync(this.battle.fighters);
      this.battleView.playEvents(events);
      this.updateHud();
      this.upgradePanel.refresh(this.levels, this.coins);
    });
  }

  // ---------- スロット ----------

  private createMachineAndReels(): void {
    const m = layout.machine;
    const machine = this.add.image(m.x, m.y, 'machine').setOrigin(0.5, 0).setScale(m.scale);
    const toX = (px: number) => m.x + (px - machine.width / 2) * m.scale;
    const toY = (py: number) => m.y + py * m.scale;

    const rows = m.cellsY.map(([t, b]) => ({ top: toY(t), bottom: toY(b) }));
    const stops = randomStops(config.reels, this.rng);

    m.cellsX.forEach(([l, r], reelIndex) => {
      const left = toX(l);
      const right = toX(r);
      const cellW = right - left;
      const cellH = rows[0].bottom - rows[0].top;
      const size = Math.min(cellW, cellH) * m.symbolFill;
      const reel = new ReelView(
        this,
        config.reels[reelIndex],
        { left, right, rows, symbolSize: size },
        slotData.timing,
        stops[reelIndex],
      );
      this.reels.push(reel);
      this.cellRects.push(rows.map((row) => new Phaser.Geom.Rectangle(left, row.top, cellW, row.bottom - row.top)));

      // 列をタップするとそのリールを止める（目押し）
      const zone = this.add
        .zone(left, rows[0].top, cellW, rows[2].bottom - rows[0].top)
        .setOrigin(0, 0)
        .setInteractive();
      zone.on('pointerdown', () => {
        if (reel.isSpinning) reel.requestStop();
      });
    });

    // レバー（スロット台の左側）をタップしても回せる
    const lever = this.add
      .zone(toX(20), toY(260), 120 * m.scale, 400 * m.scale)
      .setOrigin(0, 0)
      .setInteractive();
    lever.on('pointerdown', () => this.onSpinButton());
  }

  private createButtons(): void {
    const b = layout.buttons;
    const make = (x: number, color: number, onTap: () => void, width = b.width) => {
      const bg = this.add.rectangle(x, b.y, width, b.height, color, 0.92).setStrokeStyle(3, 0xd9a441).setDepth(HUD_DEPTH);
      const text = this.add
        .text(x, b.y, '', { fontFamily: FONT, fontSize: '30px', color: '#fff2d0', stroke: '#000', strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(HUD_DEPTH + 1);
      bg.setInteractive({ useHandCursor: true });
      bg.on('pointerdown', onTap);
      return { bg, text };
    };
    const auto = make(b.autoX, 0x2b2620, () => this.toggleAuto());
    this.autoBg = auto.bg;
    this.autoLabel = auto.text;
    this.spinLabel = make(b.spinX, 0x5a2a14, () => this.onSpinButton()).text;
    const up = make(b.upgradeX, 0x3a2f24, () => this.upgradePanel.setOpen(!this.upgradePanel.isOpen), b.upgradeWidth);
    up.text.setText('強化');
    this.refreshButtons();
  }

  private refreshButtons(): void {
    this.autoLabel.setText(this.auto ? 'オート ON' : 'オート OFF');
    this.autoBg.setFillStyle(this.auto ? 0x3d5a2a : 0x2b2620, 0.92);
    this.spinLabel.setText(this.spinning ? 'ストップ' : 'スピン');
  }

  private toggleAuto(): void {
    this.auto = !this.auto;
    if (this.auto && !this.spinning) this.spin();
    if (this.auto && this.spinning) this.scheduleAutoStops();
    if (!this.auto) {
      this.autoTimer?.remove();
      this.autoTimer = null;
      // 回転中にオートを切ったら、残りのリールは手で止める
      this.clearStopTimers();
    }
    this.refreshButtons();
  }

  /** 止まっていれば回す。回っていれば、左から順に1本止める */
  private onSpinButton(): void {
    if (!this.spinning) {
      this.spin();
      return;
    }
    const next = this.reels.find((r) => r.isSpinning);
    next?.requestStop();
  }

  private spin(): void {
    if (this.spinning || this.reels.some((r) => !r.isIdle)) return;
    this.autoTimer?.remove();
    this.autoTimer = null;
    this.spinning = true;
    let stopped = 0;
    for (const reel of this.reels) {
      reel.start(() => {
        stopped++;
        if (stopped === this.reels.length) this.onAllStopped();
      });
    }
    if (this.auto) this.scheduleAutoStops();
    this.refreshButtons();
  }

  /** オートのときは、決まった間隔で左から順にランダムな位置で止める */
  private scheduleAutoStops(): void {
    this.clearStopTimers();
    const t = slotData.timing;
    const stops = randomStops(config.reels, this.rng);
    this.reels.forEach((reel, i) => {
      this.stopTimers.push(
        this.time.delayedCall((t.firstAutoStopMs + i * t.autoStopGapMs) * this.modifiers.autoTimeMult, () =>
          reel.requestStop(stops[i]),
        ),
      );
    });
  }

  private clearStopTimers(): void {
    for (const timer of this.stopTimers) timer.remove();
    this.stopTimers = [];
  }

  private onAllStopped(): void {
    this.clearStopTimers();
    this.spinning = false;
    const grid = gridFromStops(
      config.reels,
      this.reels.map((r) => r.stop),
    );
    this.applyResult(evaluate(grid, config, symbols));
    this.refreshButtons();
    if (this.auto) {
      this.autoTimer = this.time.delayedCall(slotData.timing.autoSpinIntervalMs * this.modifiers.autoTimeMult, () => {
        if (this.auto) this.spin();
      });
    }
  }

  private applyResult(result: SpinResult): void {
    this.coins += result.coins;

    // 揃った線の窓を光らせる
    for (const win of result.lineWins) {
      config.paylines[win.line].forEach((row, reel) => this.flashCell(this.cellRects[reel][row]));
    }

    const deployed: string[] = [];
    let full = false;
    for (const s of result.spawns) {
      if (this.battle.spawnUnit(s.unit, s.tier)) {
        const tier = unitData.tierNames[s.tier] ?? '';
        deployed.push(`${unitById.get(s.unit)?.name ?? s.unit}${tier ? `（${tier}）` : ''}`);
      } else {
        full = true;
      }
    }

    const lines: string[] = [];
    if (deployed.length > 0) lines.push('出撃：' + deployed.join('・'));
    if (full) lines.push('ユニットが満員で出撃できない');
    if (result.coins > 0) lines.push(`+${result.coins} コイン`);
    // TODO(仕様未定): ガラクタの防壁とボーナス状態は S5 で作る。今は表示だけ
    if (result.junk > 0) lines.push(`ガラクタ +${result.junk}`);
    if (result.bonus) lines.push('ボーナス！');
    this.resultText.setText(lines.join('\n'));
  }

  private flashCell(rect: Phaser.Geom.Rectangle): void {
    const g = this.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height).setStrokeStyle(5, 0xffd34d).setDepth(HUD_DEPTH);
    this.tweens.add({ targets: g, alpha: { from: 1, to: 0 }, duration: 900, repeat: 1, onComplete: () => g.destroy() });
  }

  // ---------- 強化 ----------

  private buyUpgrade(def: UpgradeDef): void {
    const r = buy(def, this.levels, this.coins);
    if (!r) return;
    this.levels = r.levels;
    this.coins = r.coins;
    this.modifiers = computeModifiers(upgradeDefs, this.levels);
    this.battle.setModifiers(this.modifiers);
  }

  // ---------- 戦闘 ----------

  private handleBattleEvents(events: readonly BattleEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'death':
          if (e.side === 'enemy') this.coins += e.coins;
          break;
        case 'baseHit':
          this.cameras.main.shake(80, 0.004);
          break;
        case 'floorStart':
          this.showBanner(`階層 ${e.floor}`, '#f0d9a8');
          break;
        case 'floorClear':
          this.showBanner(`階層 ${e.floor} クリア`, '#f5c96a');
          break;
        case 'defeat':
          this.battleView.clear();
          // TODO(仕様未定): S6で転生を作るまでは、同じ階層をやり直す
          this.showBanner(`拠点が破壊された\n階層 ${e.floor} をやり直す`, '#ff7a5c');
          break;
        default:
          break;
      }
    }
  }

  private showBanner(text: string, color: string): void {
    const h = layout.hud;
    this.tweens.killTweensOf(this.bannerText);
    this.bannerText.setText(text).setColor(color).setAlpha(0).setScale(0.8);
    this.tweens.add({
      targets: this.bannerText,
      alpha: 1,
      scale: 1,
      duration: 250,
      yoyo: true,
      hold: 1000,
      ease: 'Back.easeOut',
    });
    this.bannerText.y = h.bannerY;
  }

  // ---------- HUD ----------

  private createHud(): void {
    const h = layout.hud;
    const W = layout.gameWidth;
    const style = { fontFamily: FONT, fontSize: `${h.fontSize}px`, color: '#f5c96a', stroke: '#000', strokeThickness: 6 };
    this.coinText = this.add.text(h.margin, h.rowY, '', style).setDepth(HUD_DEPTH);
    this.floorText = this.add
      .text(W - h.margin, h.rowY, '', { ...style, color: '#f0d9a8' })
      .setOrigin(1, 0)
      .setDepth(HUD_DEPTH);

    // 拠点の体力
    this.add
      .rectangle(h.margin, h.barY, h.barWidth, h.barHeight, 0x000000, 0.7)
      .setOrigin(0, 0)
      .setStrokeStyle(2, 0xd9a441)
      .setDepth(HUD_DEPTH);
    this.baseBar = this.add.rectangle(h.margin, h.barY, h.barWidth, h.barHeight, 0xc8553d).setOrigin(0, 0).setDepth(HUD_DEPTH);
    const small = { fontFamily: FONT, fontSize: '22px', color: '#fff2d0', stroke: '#000', strokeThickness: 4 };
    this.baseText = this.add
      .text(h.margin + h.barWidth / 2, h.barY + h.barHeight / 2, '', small)
      .setOrigin(0.5)
      .setDepth(HUD_DEPTH);
    this.unitText = this.add
      .text(W - h.margin, h.barY + h.barHeight / 2, '', { ...small, fontSize: '24px' })
      .setOrigin(1, 0.5)
      .setDepth(HUD_DEPTH);

    this.resultText = this.add
      .text(W / 2, h.resultY, '', {
        fontFamily: FONT,
        fontSize: `${h.resultFontSize}px`,
        color: '#fff2d0',
        stroke: '#000',
        strokeThickness: 5,
        align: 'center',
      })
      .setOrigin(0.5, 0)
      .setDepth(HUD_DEPTH);

    this.bannerText = this.add
      .text(W / 2, h.bannerY, '', {
        fontFamily: FONT,
        fontSize: `${h.bannerFontSize}px`,
        color: '#f0d9a8',
        stroke: '#000',
        strokeThickness: 8,
        align: 'center',
      })
      .setOrigin(0.5)
      .setAlpha(0)
      .setDepth(HUD_DEPTH + 10);
  }

  private updateHud(): void {
    const b = this.battle;
    this.coinText.setText(`コイン ${this.coins}`);
    this.floorText.setText(`階層 ${b.floor}`);
    this.baseBar.width = layout.hud.barWidth * Math.max(0, b.baseHp / b.maxBaseHp);
    this.baseText.setText(`拠点 ${Math.ceil(b.baseHp)} / ${b.maxBaseHp}`);
    this.unitText.setText(`ユニット ${b.allyCount}/${b.maxUnits}　敵 残り${b.enemiesLeft}`);
  }
}
