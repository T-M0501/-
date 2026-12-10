import Phaser from 'phaser';
import bossData from '../../data/bosses.json';
import enemyData from '../../data/enemies.json';
import layout from '../../data/layout.json';
import slotData from '../../data/slot.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';
import { applyEnamel, type EnamelDef } from '../systems/art/enamel';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  preload(): void {
    const text = this.add
      .text(layout.gameWidth / 2, layout.gameHeight / 2, '読み込み中…', { fontSize: '32px', color: '#f0d9a8' })
      .setOrigin(0.5);
    this.load.on('progress', (v: number) => text.setText(`読み込み中… ${Math.round(v * 100)}%`));

    // index.html は slot-defenders/ にあるので、画像は1つ上の assets/ から読む
    this.load.setPath('../assets/slot-defenders/');
    this.load.image('bg', layout.background);
    this.load.image('machine', layout.machine.image);
    for (const s of symbolData.symbols) if (s.image) this.load.image(`sym_${s.id}`, s.image);
    for (const u of unitData.units) this.load.image(`unit_${u.id}`, u.image);
    for (const e of enemyData.enemies) this.load.image(`enemy_${e.id}`, e.image);
    for (const b of bossData.bosses) this.load.image(`enemy_${b.id}`, b.image);
    // ステージの背景（絵が届いたものだけ。無いステージは PlayScene が色で代用する）
    for (const [id, st] of Object.entries(slotData.stages)) if (st.image) this.load.image(`stage_${id}`, st.image);
  }

  create(): void {
    // 図柄の色分け（見分けやすくするため、縁の内側を図柄ごとの色に塗る）
    for (const s of symbolData.symbols) {
      const enamel = (s as { enamel?: EnamelDef }).enamel;
      if (s.image && enamel) this.paintEnamel(`sym_${s.id}`, enamel);
    }
    // 絵がまだ届いていない図柄は、仮の絵を描いておく
    for (const s of symbolData.symbols) {
      const ph = (s as { placeholder?: { body: string; rim: string; mark: string } }).placeholder;
      if (!s.image && ph) this.drawPlaceholderValve(`sym_${s.id}`, Number(ph.body), Number(ph.rim), Number(ph.mark));
    }
    this.scene.start('Play');
  }

  /** 読み込んだ図柄の画像を、色分けしたものに置きかえる */
  private paintEnamel(key: string, def: EnamelDef): void {
    const src = this.textures.get(key).getSourceImage() as HTMLImageElement;
    const canvas = document.createElement('canvas');
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyEnamel(img.data, canvas.width, canvas.height, def);
    ctx.putImageData(img, 0, 0);
    this.textures.remove(key);
    this.textures.addCanvas(key, canvas);
  }

  /** 仮の図柄：蒸気弁のハンドル（Geminiの絵が届いたら差し替える） */
  private drawPlaceholderValve(key: string, body: number, rim: number, mark: number): void {
    const size = 256;
    const c = size / 2;
    const g = this.make.graphics({}, false);
    g.fillStyle(0x000000, 0.5).fillCircle(c + 6, c + 8, 104);
    g.lineStyle(26, rim).strokeCircle(c, c, 92);
    g.lineStyle(18, body);
    for (let k = 0; k < 4; k++) {
      const a = (Math.PI / 4) * (2 * k + 1);
      g.lineBetween(c, c, c + Math.cos(a) * 90, c + Math.sin(a) * 90);
    }
    g.fillStyle(rim).fillCircle(c, c, 34);
    g.fillStyle(mark).fillCircle(c, c, 14);
    g.generateTexture(key, size, size);
    g.destroy();
  }
}
