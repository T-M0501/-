import Phaser from 'phaser';
import bossData from '../../data/bosses.json';
import enemyData from '../../data/enemies.json';
import layout from '../../data/layout.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';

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
    for (const s of symbolData.symbols) this.load.image(`sym_${s.id}`, s.image);
    for (const u of unitData.units) this.load.image(`unit_${u.id}`, u.image);
    for (const e of enemyData.enemies) this.load.image(`enemy_${e.id}`, e.image);
    for (const b of bossData.bosses) this.load.image(`enemy_${b.id}`, b.image);
  }

  create(): void {
    this.scene.start('Play');
  }
}
