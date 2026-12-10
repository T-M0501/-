import Phaser from 'phaser';
import battleData from '../../data/battle.json';
import bossData from '../../data/bosses.json';
import enemyData from '../../data/enemies.json';
import layout from '../../data/layout.json';
import presentationData from '../../data/presentations.json';
import slotData from '../../data/slot.json';
import symbolData from '../../data/symbols.json';
import unitData from '../../data/units.json';
import { applyEnamel, type EnamelDef } from '../systems/art/enamel';
import { clearSave, loadSave } from '../save/store';
import { applyLoaded } from './session';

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
    // 試作型（★4）の専用の絵。units.json に protoImage があるものだけ
    for (const u of unitData.units as { id: string; protoImage?: string }[]) {
      if (u.protoImage) this.load.image(`unit_${u.id}_proto`, u.protoImage);
    }
    for (const e of enemyData.enemies) this.load.image(`enemy_${e.id}`, e.image);
    for (const b of bossData.bosses) this.load.image(`enemy_${b.id}`, b.image);
    // ガラクタの防壁（絵が無ければ create で仮の絵を描く）
    if (battleData.junkWall.image) this.load.image('unit_wall', battleData.junkWall.image);
    // 演出のカットイン
    for (const [key, path] of Object.entries(presentationData.images)) this.load.image(`fx_${key}`, path);
    // ステージの背景（絵が届いたものだけ。無いステージは PlayScene が色で代用する）
    for (const [id, st] of Object.entries(slotData.stages)) if (st.image) this.load.image(`stage_${id}`, st.image);
    // 戦場の道と手前の建物
    this.load.image('fld_street', layout.field.street.image);
    // 拠点（めぐり釜を横から見た絵）
    if (layout.field.baseImage?.image) this.load.image('fld_base', layout.field.baseImage.image);
    // 戦場の遠景（ステージごと。無いステージは代わりの絵を使う）
    for (const [id, st] of Object.entries(slotData.stages)) {
      const far = (st as { field?: { farImage?: string } }).field?.farImage;
      if (far) this.load.image(`fld_far_${id}`, far);
    }
    // 零時質店（転生画面）の背景とドロス（絵が届いたら layout.json に書く。無ければ RebirthScene が仮の絵を描く）
    const shop = layout.shop as { background: string | null; portraitImage: string | null };
    if (shop.background) this.load.image('shop_bg', shop.background);
    if (shop.portraitImage) this.load.image('dross', shop.portraitImage);
  }

  create(): void {
    // 図柄の色分け（見分けやすくするため、縁の内側を図柄ごとの色に塗る）
    for (const s of symbolData.symbols) {
      const enamel = (s as { enamel?: EnamelDef }).enamel;
      if (s.image && enamel) this.paintEnamel(`sym_${s.id}`, enamel);
    }
    // ガラクタの防壁の絵が読めなかったときだけ、仮の絵を描く
    if (!this.textures.exists('unit_wall')) this.drawPlaceholderWall('unit_wall');
    // 絵がまだ届いていない図柄は、仮の絵を描いておく
    for (const s of symbolData.symbols) {
      const ph = (s as { placeholder?: { body: string; rim: string; mark: string } }).placeholder;
      if (!s.image && ph) this.drawPlaceholderValve(`sym_${s.id}`, Number(ph.body), Number(ph.rim), Number(ph.mark));
    }
    void this.loadAndStart();
  }

  /** セーブを読んでから始める。開発・確認用：?reset=1 でセーブを消す */
  private async loadAndStart(): Promise<void> {
    const params = new URLSearchParams(location.search);
    if (params.get('reset')) await clearSave();
    const save = await loadSave();
    if (save) applyLoaded(this.registry, save);
    // 開発・確認用：?shop=1 で、いきなり零時質店（転生画面）を開く。到達階層は ?floor=（無ければ12）
    if (params.get('shop')) {
      const maxFloor = Math.max(1, Number(params.get('floor')) || 12);
      this.scene.start('Rebirth', { run: { maxFloor, midBosses: maxFloor >= 5 ? 1 : 0, bigBosses: maxFloor >= 10 ? 1 : 0, coins: 500, manual: false } });
      return;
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

  /** 仮の絵：ガラクタを横に積んだ防壁 */
  private drawPlaceholderWall(key: string): void {
    const w = 240;
    const h = 70;
    const g = this.make.graphics({}, false);
    g.fillStyle(0x000000, 0.45).fillRoundedRect(4, 18, w - 8, h - 18, 10);
    const colors = [0x8a6a44, 0x9a7a50, 0x6e6e6e, 0xa8824e, 0x5e544a];
    for (let i = 0; i < 18; i++) {
      const x = 6 + ((i * 29) % (w - 46));
      const y = 12 + ((i * 11) % 30);
      g.fillStyle(colors[i % colors.length]).fillRect(x, y, 34 + (i % 3) * 6, 18 + (i % 2) * 8);
      g.lineStyle(2, 0x2a2018).strokeRect(x, y, 34 + (i % 3) * 6, 18 + (i % 2) * 8);
    }
    g.lineStyle(5, 0xd9a441).lineBetween(8, h - 10, w - 8, h - 10);
    g.fillStyle(0xd9a441);
    for (let x = 14; x < w; x += 42) g.fillCircle(x, h - 10, 6);
    g.generateTexture(key, w, h);
    g.destroy();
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
