import Phaser from 'phaser';

export interface MenuLayout {
  button: { x: number; y: number; size: number; fontSize: number };
  panel: { width: number; height: number };
  rowHeight: number;
  rowWidth: number;
  fontSize: number;
  confirmMs: number;
  volumeStep: number;
}

export interface MenuHelp {
  howTo: string[];
  rolesTitle: string;
  /** 役の一覧の行（名前と説明） */
  roles: { name: string; coins: number; note: string }[];
  credits: string[];
}

export interface MenuOptions {
  font: string;
  depth: number;
  help: MenuHelp;
  getVolume: () => { sfx: number; bgm: number };
  setVolume: (v: { sfx: number; bgm: number }) => void;
  /** 転生できるか（できないときは理由） */
  rebirthState: () => { ok: boolean; label: string };
  onRebirth: () => void;
  onReset: () => void;
  /** 開いたら true（一時停止）、閉じたら false */
  onOpenChange: (open: boolean) => void;
}

type Page = 'main' | 'help' | 'roles' | 'credits';

/**
 * ☰メニュー。開いている間はゲームを一時停止する。
 * 再開・遊び方・音量・転生・データ消去・クレジット
 */
export class MenuOverlay {
  private readonly root: Phaser.GameObjects.Container;
  private readonly pages = new Map<Page, Phaser.GameObjects.Container>();
  private readonly badge: Phaser.GameObjects.Arc;
  private confirmRebirthAt = -Infinity;
  private confirmResetAt = -Infinity;
  private rebirthText!: Phaser.GameObjects.Text;
  private resetText!: Phaser.GameObjects.Text;
  private sfxText!: Phaser.GameObjects.Text;
  private bgmText!: Phaser.GameObjects.Text;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly L: MenuLayout,
    private readonly o: MenuOptions,
  ) {
    const W = scene.scale.gameSize.width;
    const H = scene.scale.gameSize.height;
    const B = L.button;
    // ☰ボタン
    const btn = scene.add
      .rectangle(B.x, B.y, B.size, B.size, 0x1a1410, 0.85)
      .setStrokeStyle(2, 0xd9a441)
      .setDepth(o.depth)
      .setInteractive({ useHandCursor: true });
    scene.add
      .text(B.x, B.y, '☰', { fontFamily: o.font, fontSize: `${B.fontSize}px`, color: '#f0d9a8' })
      .setOrigin(0.5)
      .setDepth(o.depth + 1);
    // 転生できるようになったら、☰に印を付ける
    this.badge = scene.add
      .circle(B.x + B.size / 2 - 8, B.y - B.size / 2 + 8, 9, 0xc9a8e8)
      .setStrokeStyle(2, 0x000000)
      .setDepth(o.depth + 2)
      .setVisible(false);
    btn.on('pointerdown', () => this.open());

    this.root = scene.add.container(0, 0).setDepth(o.depth + 50).setVisible(false);
    const shade = scene.add.rectangle(0, 0, W, H, 0x000000, 0.72).setOrigin(0, 0).setInteractive();
    const panel = scene.add
      .rectangle(W / 2, H / 2, L.panel.width, L.panel.height, 0x16120e, 0.97)
      .setStrokeStyle(3, 0xd9a441);
    this.root.add([shade, panel]);
    this.pages.set('main', this.buildMain(W, H));
    this.pages.set('help', this.buildHelp(W, H));
    this.pages.set('roles', this.buildRoles(W, H));
    this.pages.set('credits', this.buildCredits(W, H));
    for (const p of this.pages.values()) this.root.add(p);
  }

  get isOpen(): boolean {
    return this.root.visible;
  }

  open(): void {
    if (this.isOpen) return;
    this.root.setVisible(true);
    this.show('main');
    this.o.onOpenChange(true);
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.setVisible(false);
    this.o.onOpenChange(false);
  }

  /** 毎フレーム呼ぶ（転生の印と、確認の表示） */
  update(now: number): void {
    const st = this.o.rebirthState();
    this.badge.setVisible(st.ok);
    if (!this.isOpen) return;
    const confirming = now - this.confirmRebirthAt <= this.L.confirmMs;
    setIfChanged(this.rebirthText, st.ok ? (confirming ? 'もう一度押すと転生' : st.label) : st.label);
    this.rebirthText.setAlpha(st.ok ? 1 : 0.5);
    setIfChanged(this.resetText, now - this.confirmResetAt <= this.L.confirmMs ? 'もう一度押すと消える' : 'データを消す');
  }

  private show(page: Page): void {
    for (const [k, c] of this.pages) c.setVisible(k === page);
    this.refreshVolume();
  }

  private row(c: Phaser.GameObjects.Container, x: number, y: number, label: string, onTap: () => void, width = this.L.rowWidth, color = 0x3a2f24): Phaser.GameObjects.Text {
    const bg = this.scene.add
      .rectangle(x, y, width, this.L.rowHeight - 12, color, 1)
      .setStrokeStyle(2, 0xd9a441)
      .setInteractive({ useHandCursor: true });
    const t = this.scene.add
      .text(x, y, label, { fontFamily: this.o.font, fontSize: `${this.L.fontSize}px`, color: '#fff2d0' })
      .setOrigin(0.5);
    bg.on('pointerdown', onTap);
    c.add([bg, t]);
    return t;
  }

  private buildMain(W: number, H: number): Phaser.GameObjects.Container {
    const c = this.scene.add.container(0, 0);
    const L = this.L;
    const top = H / 2 - L.panel.height / 2;
    c.add(this.scene.add.text(W / 2, top + 40, 'メニュー（一時停止中）', { fontFamily: this.o.font, fontSize: `${L.fontSize + 4}px`, color: '#f5c96a' }).setOrigin(0.5));
    const lx = W / 2 - L.rowWidth / 2 - 20;
    const rx = W / 2 + L.rowWidth / 2 + 20;
    let y = top + 120;
    const step = L.rowHeight;
    this.row(c, lx, y, '再開', () => this.close(), L.rowWidth, 0x3d5a2a);
    this.row(c, lx, y + step, '遊び方', () => this.show('help'));
    this.row(c, lx, y + step * 2, 'クレジット', () => this.show('credits'));
    this.rebirthText = this.row(c, lx, y + step * 3, '', () => {
      if (!this.o.rebirthState().ok) return;
      const now = this.scene.time.now;
      if (now - this.confirmRebirthAt <= L.confirmMs) {
        this.close();
        this.o.onRebirth();
      } else {
        this.confirmRebirthAt = now;
      }
    }, L.rowWidth, 0x3a2550);

    // 音量（−／＋）
    const vol = (yy: number, label: string, key: 'sfx' | 'bgm') => {
      const half = L.rowHeight - 12;
      c.add(this.scene.add.text(rx - L.rowWidth / 2, yy, label, { fontFamily: this.o.font, fontSize: `${L.fontSize}px`, color: '#f0d9a8' }).setOrigin(0, 0.5));
      const t = this.scene.add.text(rx + 60, yy, '', { fontFamily: this.o.font, fontSize: `${L.fontSize}px`, color: '#fff2d0' }).setOrigin(0.5);
      c.add(t);
      const change = (d: number) => {
        const v = { ...this.o.getVolume() };
        v[key] = Math.round(Math.min(1, Math.max(0, v[key] + d)) * 10) / 10;
        this.o.setVolume(v);
        this.refreshVolume();
      };
      this.row(c, rx - 10, yy, '−', () => change(-L.volumeStep), half);
      this.row(c, rx + L.rowWidth / 2 - half / 2, yy, '＋', () => change(L.volumeStep), half);
      return t;
    };
    this.sfxText = vol(y, '効果音', 'sfx');
    this.bgmText = vol(y + step, 'BGM', 'bgm');
    y += step * 3;
    this.resetText = this.row(c, rx, y, '', () => {
      const now = this.scene.time.now;
      if (now - this.confirmResetAt <= L.confirmMs) this.o.onReset();
      else this.confirmResetAt = now;
    }, L.rowWidth, 0x5a1f14);
    c.add(
      this.scene.add
        .text(rx, y - step + 4, '結晶・強化・台詞の記録が\nすべて消えます', { fontFamily: this.o.font, fontSize: `${L.fontSize - 8}px`, color: '#c9b48a', align: 'center' })
        .setOrigin(0.5),
    );
    return c;
  }

  private buildHelp(W: number, H: number): Phaser.GameObjects.Container {
    const c = this.scene.add.container(0, 0);
    const L = this.L;
    const left = W / 2 - L.panel.width / 2 + 24;
    const top = H / 2 - L.panel.height / 2 + 20;
    const colW = L.panel.width / 2 - 36;
    const style = { fontFamily: this.o.font, fontSize: `${L.fontSize - 10}px`, color: '#fff2d0', lineSpacing: 4, wordWrap: { width: colW, useAdvancedWrap: true } };
    // 説明を左右の2列に分ける
    const half = Math.ceil(this.o.help.howTo.length / 2);
    c.add(this.scene.add.text(left, top, this.o.help.howTo.slice(0, half).join('\n'), style));
    c.add(this.scene.add.text(W / 2 + 12, top, this.o.help.howTo.slice(half).join('\n'), style));
    const by = H / 2 + L.panel.height / 2 - 50;
    this.row(c, W / 2 + L.panel.width / 2 - 340, by, '役の一覧', () => this.show('roles'), 200);
    this.row(c, W / 2 + L.panel.width / 2 - 120, by, '戻る', () => this.show('main'), 180);
    return c;
  }

  private buildRoles(W: number, H: number): Phaser.GameObjects.Container {
    const c = this.scene.add.container(0, 0);
    const L = this.L;
    const left = W / 2 - L.panel.width / 2 + 40;
    const top = H / 2 - L.panel.height / 2 + 24;
    const style = { fontFamily: this.o.font, fontSize: `${L.fontSize - 6}px`, color: '#fff2d0', lineSpacing: 8 };
    c.add(this.scene.add.text(left, top, this.o.help.rolesTitle, { ...style, color: '#f5c96a' }));
    const lines = this.o.help.roles.map((r) => `${r.name}${r.coins > 0 ? `（+${r.coins}）` : ''}　${r.note}`);
    c.add(this.scene.add.text(left, top + 44, lines.join('\n'), style));
    this.row(c, W / 2 + L.panel.width / 2 - 120, H / 2 + L.panel.height / 2 - 50, '戻る', () => this.show('help'), 180);
    return c;
  }

  private buildCredits(W: number, H: number): Phaser.GameObjects.Container {
    const c = this.scene.add.container(0, 0);
    const L = this.L;
    c.add(
      this.scene.add
        .text(W / 2, H / 2 - 40, this.o.help.credits.join('\n'), { fontFamily: this.o.font, fontSize: `${L.fontSize - 2}px`, color: '#fff2d0', align: 'center', lineSpacing: 10 })
        .setOrigin(0.5),
    );
    this.row(c, W / 2, H / 2 + L.panel.height / 2 - 60, '戻る', () => this.show('main'), 240);
    return c;
  }

  private refreshVolume(): void {
    const v = this.o.getVolume();
    this.sfxText?.setText(`${Math.round(v.sfx * 100)}%`);
    this.bgmText?.setText(`${Math.round(v.bgm * 100)}%`);
  }
}

function setIfChanged(t: Phaser.GameObjects.Text, s: string): void {
  if (t.text !== s) t.setText(s);
}
