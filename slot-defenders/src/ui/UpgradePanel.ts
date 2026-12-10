import Phaser from 'phaser';
import {
  canBuy,
  costFor,
  describeEffect,
  isMaxed,
  levelOf,
  type UpgradeDef,
  type UpgradeLevels,
} from '../systems/upgrade/upgrades';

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
}

interface Row {
  def: UpgradeDef & { icon?: string };
  title: Phaser.GameObjects.Text;
  effect: Phaser.GameObjects.Text;
  buyBg: Phaser.GameObjects.Rectangle;
  buyText: Phaser.GameObjects.Text;
}

/** コインで強化する画面。戦場の上に重ねて出す（開いている間もゲームは進む） */
export class UpgradePanel {
  private readonly container: Phaser.GameObjects.Container;
  private readonly rows: Row[] = [];

  constructor(
    scene: Phaser.Scene,
    defs: readonly (UpgradeDef & { icon?: string })[],
    lay: UpgradePanelLayout,
    font: string,
    depth: number,
    onBuy: (def: UpgradeDef) => void,
    onClose: () => void,
  ) {
    const L = lay;
    const width = L.right - L.left;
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
        .text(L.left + 20, titleY, '強化（コイン）', { fontFamily: font, fontSize: `${L.fontSize + 6}px`, color: '#f5c96a' })
        .setOrigin(0, 0.5),
    );
    const closeBg = scene.add
      .rectangle(L.right - 16 - 60, titleY, 120, L.buyHeight, 0x3a2f24)
      .setStrokeStyle(2, 0xd9a441)
      .setInteractive({ useHandCursor: true });
    closeBg.on('pointerdown', onClose);
    this.container.add(closeBg);
    this.container.add(
      scene.add.text(closeBg.x, titleY, '閉じる', { fontFamily: font, fontSize: `${L.fontSize}px`, color: '#fff2d0' }).setOrigin(0.5),
    );

    defs.forEach((def, i) => {
      const cy = L.top + L.titleHeight + L.rowHeight * i + L.rowHeight / 2;
      if (i % 2 === 0) {
        this.container.add(scene.add.rectangle(L.left + 4, cy, width - 8, L.rowHeight, 0xffffff, 0.04).setOrigin(0, 0.5));
      }
      if (def.icon && scene.textures.exists(def.icon)) {
        const icon = scene.add.image(L.left + 16 + L.iconSize / 2, cy, def.icon);
        icon.setScale(L.iconSize / Math.max(icon.width, icon.height));
        this.container.add(icon);
      }
      const textX = L.left + 28 + L.iconSize;
      const title = scene.add
        .text(textX, cy - 2, '', { fontFamily: font, fontSize: `${L.fontSize}px`, color: '#fff2d0' })
        .setOrigin(0, 1);
      const effect = scene.add
        .text(textX, cy + 2, '', { fontFamily: font, fontSize: `${L.fontSize - 4}px`, color: '#c9b48a' })
        .setOrigin(0, 0);
      const buyX = L.right - 16 - L.buyWidth / 2;
      const buyBg = scene.add
        .rectangle(buyX, cy, L.buyWidth, L.buyHeight, 0x5a2a14)
        .setStrokeStyle(2, 0xd9a441)
        .setInteractive({ useHandCursor: true });
      buyBg.on('pointerdown', () => onBuy(def));
      const buyText = scene.add
        .text(buyX, cy, '', { fontFamily: font, fontSize: `${L.fontSize}px`, color: '#f5c96a' })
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

  /** レベルとコインに合わせて表示を更新する */
  refresh(levels: UpgradeLevels, coins: number): void {
    if (!this.isOpen) return;
    for (const r of this.rows) {
      const lv = levelOf(levels, r.def.id);
      const maxed = isMaxed(r.def, levels);
      setIfChanged(r.title, `${r.def.name}  Lv ${lv}`);
      setIfChanged(r.effect, lv > 0 ? describeEffect(r.def, lv) : `次：${describeEffect(r.def, 1)}`);
      setIfChanged(r.buyText, maxed ? '最大' : `${costFor(r.def, lv)}`);
      const ok = canBuy(r.def, levels, coins);
      r.buyBg.setFillStyle(ok ? 0x5a2a14 : 0x2b2620);
      r.buyText.setColor(ok ? '#f5c96a' : '#7d705c');
    }
  }
}

function setIfChanged(t: Phaser.GameObjects.Text, s: string): void {
  if (t.text !== s) t.setText(s);
}
