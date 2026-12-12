import Phaser from 'phaser';
import layout from '../data/layout.json';
import { PlayScene } from './scenes/PlayScene';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#14101c',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: layout.gameWidth,
    height: layout.gameHeight,
  },
  scene: [PlayScene],
});
