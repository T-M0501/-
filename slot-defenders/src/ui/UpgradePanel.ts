import Phaser from 'phaser';
import {
  canBuy,
  costFor,
  describeEffect,
  isMaxed,
  levelOf,
  type Priced,
  type UpgradeDef,
  type UpgradeLevels,
} from '../systems/upgrade/upgrades';

/** パネルに並べられる強化（金貨の強化と、結晶の永久強化） */
export type PanelDef = Priced & { name: string; icon?: string };

export interface UpgradePanelOptions<T extends PanelDef> {
  title: string;
  /** 通貨の名前（値段の横に出す。空なら数字だけ） */
  currency: string;
  describe: (def: T, level: number) => string;
  /** 閉じるボタンを出すか */
  closable: boolean;
}

export interface UpgradePanelLayout {
  top: number;
  bottom: number;
  left: number;
  right: number;
  titleHeight: number;
  rowHeight: number;
  iconSize: number;
  buyWidth: number;
  buyHeight: number;
  fontSize: number;
  /** 列の数（横長の画面では2列に並べる。無ければ1列） */
  columns?: number;
  columnGap?: number;
}

interface Row<T> {
  def: T;
  title: Phaser.GameObjects.Text;
  effect: Phaser.GameObjects.Text;
  buyBg: Phaser.GameObjects.Rectangle;
  buyText: Phaser.GameObjects.Text;
}

const COIN_OPTIONS: UpgradePanelOptions<PanelDef> = {
  title: '強化（金貨）',
  currency: '',
  describe: (def, lv) => describeEffect(def as UpgradeDef, lv),
  closable: true,
};

/**
 * 強化を買う画面。戦場の上に重ねて出す（開いている間もゲームは進む）。
 * 転生画面では、結晶の永久強化にも使う
 */
export class UpgradePanel<T extends PanelDef = UpgradeDef & { icon?: string }> {
  private readonly container: Phaser.GameObjects.Container;
  private readonly rows: Row<T>[] = [];
  private readonly opts: UpgradePanelOptions<T>;

  constructor(
    scene: Phaser.Scene,
    defs: readonly T[],
    lay: UpgradePanelLayout,
    font: string,
    depth: number,
    onBuy: (def: T) => void,
    onClose: () => void,
    opts?: UpgradePanelOptions<T>,
  ) {
    this.opts = opts ?? (COIN_OPTIONS as unknown as UpgradePanelOptions<T>);
    const L = lay;
    const width = L.right - L.left;
    const cols = L.columns ?? 1;
    const gap = L.columnGap ?? 0;
    const colW = (width - gap * (cols - 1)) / cols;
    const perCol = Math.ceil(defs.length / cols);
    // 行が多いときは、枠に収まるように行の高さ・文字・ボタンを縮める
    const rowH = Math.min(L.rowHeight, Math.floor((L.bottom - L.top - L.titleHeight - 6) / Math.max(1, perCol)));
    const fs = Math.min(L.fontSize, Math.round(rowH * 0.44));
    const iconSize = Math.min(L.iconSize, rowH - 8);
    const buyH = Math.min(L.buyHeight, rowH - 4);
    this.container = scene.add.container(0, 0).setDepth(depth).setVisible(false);

    // 後ろの戦場へのタップを止めるため、パネル全体を押せる板にする
    const bg = scene.add
      .rectangle(L.left, L.top, width, L.bottom - L.top, 0x16120e, 0.94)
      .setOrigin(0, 0)
      .setStrokeStyle(3, 0xd9a441)
      .setInteractive();
    this.container.add(bg);

    const titleY = L.top + L.titleHeight / 2;
    this.container.add(
      scene.add
        .text(L.left + 20, titleY, this.opts.title, { fontFamily: font, fontSize: `${L.fontSize + 6}px`, color: '#f5c96a' })
        .setOrigin(0, 0.5),
    );
    const closeBg = scene.add
      .rectangle(L.right - 16 - 60, titleY, 120, L.buyHeight, 0x3a2f24)
      .setStrokeStyle(2, 0xd9a441)
      .setInteractive({ useHandCursor: true });
    closeBg.on('pointerdown', onClose);
    if (this.opts.closable) {
      this.container.add(closeBg);
      this.container.add(
        scene.add.text(closeBg.x, titleY, '閉じる', { fontFamily: font, fontSize: `${L.fontSize}px`, color: '#fff2d0' }).setOrigin(0.5),
      );
    } else {
      closeBg.destroy();
    }

    defs.forEach((def, i) => {
      const col = Math.floor(i / perCol);
      const row = i % perCol;
      const left = L.left + col * (colW + gap);
      const right = left + colW;
      const cy = L.top + L.titleHeight + rowH * row + rowH / 2;
      if (row % 2 === 0) {
        this.container.add(scene.add.rectangle(left + 4, cy, colW - 8, rowH, 0xffffff, 0.04).setOrigin(0, 0.5));
      }
      if (def.icon && scene.textures.exists(def.icon)) {
        const icon = scene.add.image(left + 16 + iconSize / 2, cy, def.icon);
        icon.setScale(iconSize / Math.max(icon.width, icon.height));
        this.container.add(icon);
      }
      const textX = left + 28 + iconSize;
      const title = scene.add
        .text(textX, cy - 1, '', { fontFamily: font, fontSize: `${fs}px`, color: '#fff2d0' })
        .setOrigin(0, 1);
      const effect = scene.add
        .text(textX, cy + 1, '', { fontFamily: font, fontSize: `${fs - 4}px`, color: '#c9b48a' })
        .setOrigin(0, 0);
      const buyX = right - 16 - L.buyWidth / 2;
      const buyBg = scene.add
        .rectangle(buyX, cy, L.buyWidth, buyH, 0x5a2a14)
        .setStrokeStyle(2, 0xd9a441)
        .setInteractive({ useHandCursor: true });
      buyBg.on('pointerdown', () => onBuy(def));
      const buyText = scene.add
        .text(buyX, cy, '', { fontFamily: font, fontSize: `${fs}px`, color: '#f5c96a' })
        .setOrigin(0.5);
      this.container.add([title, effect, buyBg, buyText]);
      this.rows.push({ def, title, effect, buyBg, buyText });
    });
  }

  get isOpen(): boolean {
    return this.container.visible;
  }

  setOpen(open: boolean): void {
    this.container.setVisible(open);
  }

  /** レベルと金貨に合わせて表示を更新する */
  refresh(levels: UpgradeLevels, coins: number): void {
    if (!this.isOpen) return;
    for (const r of this.rows) {
      const lv = levelOf(levels, r.def.id);
      const maxed = isMaxed(r.def, levels);
      setIfChanged(r.title, `${r.def.name}  Lv ${lv}`);
      const d = this.opts.describe;
      setIfChanged(r.effect, lv > 0 ? d(r.def, lv) : `次：${d(r.def, 1)}`);
      setIfChanged(r.buyText, maxed ? '最大' : `${costFor(r.def, lv)}${this.opts.currency}`);
      const ok = canBuy(r.def, levels, coins);
      r.buyBg.setFillStyle(ok ? 0x5a2a14 : 0x2b2620);
      r.buyText.setColor(ok ? '#f5c96a' : '#7d705c');
    }
  }
}

function setIfChanged(t: Phaser.GameObjects.Text, s: string): void {
  if (t.text !== s) t.setText(s);
}
