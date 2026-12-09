import Phaser from 'phaser';
import layout from '../../data/layout.json';
import slotData from '../../data/slot.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';
import { createRng, type Rng } from '../systems/rng';
import { evaluate, gridFromStops, randomStops, type SlotConfig, type SpinResult, type SymbolDef } from '../systems/slot/slot';
import { ReelView } from '../ui/ReelView';

const config = slotData as SlotConfig;
const symbols = symbolData.symbols as SymbolDef[];
const unitById = new Map(unitData.units.map((u) => [u.id, u]));

const FONT = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif';

export class PlayScene extends Phaser.Scene {
  private rng!: Rng;
  private reels: ReelView[] = [];
  private coins = 0;
  private auto = false;
  private spinning = false;
  private autoTimer: Phaser.Time.TimerEvent | null = null;
  private stopTimers: Phaser.Time.TimerEvent[] = [];
  private coinText!: Phaser.GameObjects.Text;
  private resultText!: Phaser.GameObjects.Text;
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
    this.reels = [];
    this.cellRects = [];

    const W = layout.gameWidth;
    const H = layout.gameHeight;
    const bg = this.add.image(W / 2, H / 2, 'bg');
    bg.setScale(Math.max(W / bg.width, H / bg.height));

    this.createMachineAndReels();
    this.createHud();
    this.createButtons();

    this.events.on(Phaser.Scenes.Events.UPDATE, (_t: number, dt: number) => {
      for (const r of this.reels) r.update(dt);
    });
  }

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

  private createHud(): void {
    const h = layout.hud;
    this.coinText = this.add
      .text(h.coinX, h.coinY, '', { fontFamily: FONT, fontSize: `${h.fontSize}px`, color: '#f5c96a', stroke: '#000', strokeThickness: 6 })
      .setDepth(10);
    this.updateCoinText();

    this.resultText = this.add
      .text(layout.gameWidth / 2, layout.spawnFx.startY - 40, '', {
        fontFamily: FONT,
        fontSize: '30px',
        color: '#fff2d0',
        stroke: '#000',
        strokeThickness: 6,
        align: 'center',
      })
      .setOrigin(0.5, 1)
      .setDepth(10);

    this.add
      .text(layout.gameWidth / 2, h.coinY + 70, '試作：スロット本体（戦闘は次の段階）', {
        fontFamily: FONT,
        fontSize: '22px',
        color: '#c9b48a',
        stroke: '#000',
        strokeThickness: 4,
      })
      .setOrigin(0.5, 0)
      .setDepth(10);
  }

  private createButtons(): void {
    const b = layout.buttons;
    const make = (x: number, label: string, color: number, onTap: () => void) => {
      const bg = this.add.rectangle(x, b.y, b.width, b.height, color, 0.92).setStrokeStyle(3, 0xd9a441).setDepth(10);
      const text = this.add
        .text(x, b.y, label, { fontFamily: FONT, fontSize: '30px', color: '#fff2d0', stroke: '#000', strokeThickness: 4 })
        .setOrigin(0.5)
        .setDepth(11);
      bg.setInteractive({ useHandCursor: true });
      bg.on('pointerdown', onTap);
      return { bg, text };
    };
    const auto = make(b.autoX, '', 0x2b2620, () => this.toggleAuto());
    this.autoBg = auto.bg;
    this.autoLabel = auto.text;
    this.spinLabel = make(b.spinX, '', 0x5a2a14, () => this.onSpinButton()).text;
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
    this.resultText.setText('');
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
        this.time.delayedCall(t.firstAutoStopMs + i * t.autoStopGapMs, () => reel.requestStop(stops[i])),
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
    const result = evaluate(grid, config, symbols);
    this.applyResult(result);
    this.refreshButtons();
    if (this.auto) {
      this.autoTimer = this.time.delayedCall(slotData.timing.autoSpinIntervalMs, () => {
        if (this.auto) this.spin();
      });
    }
  }

  private applyResult(result: SpinResult): void {
    this.coins += result.coins;
    this.updateCoinText();

    // 揃った線の窓を光らせる
    for (const win of result.lineWins) {
      config.paylines[win.line].forEach((row, reel) => this.flashCell(this.cellRects[reel][row]));
    }

    const lines: string[] = [];
    if (result.spawns.length > 0) {
      lines.push(
        '出撃：' +
          result.spawns
            .map((s) => {
              const tier = unitData.tierNames[s.tier] ?? '';
              return `${unitById.get(s.unit)?.name ?? s.unit}${tier ? `（${tier}）` : ''}`;
            })
            .join('・'),
      );
    }
    if (result.coins > 0) lines.push(`+${result.coins} コイン`);
    // TODO(仕様未定): ガラクタの防壁とボーナス状態は S5 で作る。今は表示だけ
    if (result.junk > 0) lines.push(`ガラクタ +${result.junk}`);
    if (result.bonus) lines.push('ボーナス！');
    this.resultText.setText(lines.join('\n'));

    result.spawns.forEach((s, i) => this.playSpawnFx(s.unit, s.tier, i, result.spawns.length));
  }

  /** 出撃の仮表示：ユニットが上へ進んで消える（戦闘は S2 で作る） */
  private playSpawnFx(unitId: string, tier: number, index: number, count: number): void {
    const fx = layout.spawnFx;
    const x = (layout.gameWidth / (count + 1)) * (index + 1);
    const img = this.add.image(x, fx.startY, `unit_${unitId}`).setDepth(5);
    const h = fx.unitHeight * (1 + (tier - 1) * fx.tierScaleStep);
    img.setScale(h / img.height);
    if (tier >= 3) img.setTint(0xffe08a);
    this.tweens.add({
      targets: img,
      y: fx.endY,
      alpha: { from: 1, to: 0 },
      duration: fx.durationMs,
      ease: 'Sine.easeIn',
      onComplete: () => img.destroy(),
    });
  }

  private flashCell(rect: Phaser.Geom.Rectangle): void {
    const g = this.add.rectangle(rect.centerX, rect.centerY, rect.width, rect.height).setStrokeStyle(5, 0xffd34d).setDepth(6);
    this.tweens.add({ targets: g, alpha: { from: 1, to: 0 }, duration: 900, repeat: 1, onComplete: () => g.destroy() });
  }

  private updateCoinText(): void {
    this.coinText.setText(`コイン ${this.coins}`);
  }
}
