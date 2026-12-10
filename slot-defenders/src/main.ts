import Phaser from 'phaser';
import layout from '../data/layout.json';
import { BootScene } from './scenes/BootScene';
import { PlayScene } from './scenes/PlayScene';
import { RebirthScene } from './scenes/RebirthScene';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#0d0b09',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: layout.gameWidth,
    height: layout.gameHeight,
  },
  scene: [BootScene, PlayScene, RebirthScene],
});
