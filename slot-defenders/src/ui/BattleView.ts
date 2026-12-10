import Phaser from 'phaser';
import { JAMMED, type BattleEvent, type Fighter } from '../systems/battle/battle';
import type { FieldView } from './FieldView';

export interface BattleViewOptions {
  /** 種類ごとの表示の高さ（px） */
  displayHeight: (side: Fighter['side'], kind: string) => number;
  tierScaleStep: number;
  fontFamily: string;
  /** ボスのリールが回っている間に見せる図柄 */
  reelSymbols: string[];
  bossBarWidth: number;
  bossReelSize: number;
  wallBarWidth: number;
  /** 絵が右を向いているか（true：右、false：左、無し：正面）。味方は右、敵は左を向くように裏返す */
  faceRight: (side: Fighter['side'], kind: string) => boolean | undefined;
  /** 防壁を立てたときの、道の奥行きに対する長さの割合 */
  wallSpan: number;
  /** 動き（layout.json の battleView.motion） */
  motion: Motion;
  /** ランクごとの色（足もとの輪と★） */
  rankColor: (rank: number) => number;
  /** いちばん上のランク（試作型）。専用の絵（unit_〇〇_proto）があれば差し替える */
  topRank: number;
}

export interface Motion {
  spawnMs: number;
  bobPx: number;
  bobSpeed: number;
  breathe: number;
  breatheMs: number;
  kickMs: number;
  lungePx: number;
  recoilPx: number;
  meleeRange: number;
  hitFlashMs: number;
  bossSwayDeg: number;
  bossSwayMs: number;
  deathMs: number;
}

interface BossParts {
  name: Phaser.GameObjects.Text;
  reels: Phaser.GameObjects.Image[];
  crosses: Phaser.GameObjects.Text[];
  jamText: Phaser.GameObjects.Text;
  spinning: boolean;
}

interface FighterSprite {
  img: Phaser.GameObjects.Image;
  bar: Phaser.GameObjects.Rectangle;
  barBg: Phaser.GameObjects.Rectangle;
  height: number;
  /** 格による拡大の前の高さ */
  baseHeight: number;
  barWidth: number;
  boss?: BossParts;
  /** 味方の兵だけ：ランクの輪と★ */
  kind?: string;
  /** 絵の基本の大きさ（動きの倍率をかける前） */
  scale: number;
  /** 動かさない（防壁） */
  still: boolean;
  /** 前を向く向き（味方 +1、敵 -1） */
  dir: number;
  melee: boolean;
  /** 出てからの時間、攻撃してからの時間、当たってからの時間 */
  age: number;
  kickAt: number;
  hitAt: number;
  phase: number;
  lastX: number;
  lastY: number;
  /** ふだんの色（試作型の金色など）。当たって白く光ったあとに戻す */
  tint: number | null;
  ring?: Phaser.GameObjects.Ellipse;
  stars?: Phaser.GameObjects.Text;
}

const BAR_WIDTH = 44;

/** 戦闘の表示。ロジック（Battle）の状態を毎フレーム写すだけ */
export class BattleView {
  private sprites = new Map<number, FighterSprite>();
  private spinTick = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly opt: BattleViewOptions,
    private readonly field: FieldView,
  ) {}

  /** 戦闘の計算の位置を、横向きの戦場の位置にする */
  private at(x: number, y: number): { x: number; y: number } {
    return this.field.toWorld(x, y);
  }

  sync(fighters: readonly Fighter[], dtMs = 16): void {
    this.spinTick += dtMs;
    const alive = new Set<number>();
    for (const f of fighters) {
      alive.add(f.id);
      const s = this.sprites.get(f.id) ?? this.create(f);
      const p = this.at(f.x, f.y);
      // 防壁：縦長の絵は道の手前に立てる。横長の絵は道をふさぐように寝かせる（p.y は防壁の奥の端）
      if (f.wall) {
        p.y = s.img.getData('upright')
          ? this.field.laneMidY + this.field.laneDepth / 2
          : this.field.laneMidY - (this.field.laneDepth * this.opt.wallSpan) / 2;
      }
      const d = this.field.depthOf(p.y);
      s.img.setDepth(f.wall ? d - 30 : d);
      this.animate(s, p.x, p.y, dtMs);
      // ボスは足もとに体力やリールを出す（上は空や吹き出しにかかりやすい）
      const top = s.boss ? p.y + 12 : p.y - s.height - 6;
      s.barBg.setPosition(p.x - s.barWidth / 2, top).setDepth(d + 0.1);
      s.bar.setPosition(p.x - s.barWidth / 2, top).setDepth(d + 0.2);
      s.bar.width = s.barWidth * Math.max(0, f.hp / f.maxHp);
      // 体力の棒は、傷ついたときだけ出す（ボスと防壁はいつも）
      const showBar = !!f.boss || !!f.wall || f.hp < f.maxHp - 0.01;
      s.bar.setVisible(showBar);
      s.barBg.setVisible(showBar);
      if (s.boss && f.boss) this.syncBoss(s.boss, f, p.x, top);
      if (s.ring) s.ring.setPosition(p.x, p.y - 2).setDepth(d - 0.5);
      if (s.stars) s.stars.setPosition(p.x, top - 4).setDepth(d + 0.3);
    }
    for (const [id, s] of this.sprites) {
      if (!alive.has(id)) this.remove(id, s);
    }
  }

  /** 攻撃の線、倒れたときのコインなど、一瞬の表示 */
  playEvents(events: readonly BattleEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'attack': {
          const atk = this.sprites.get(e.id);
          if (atk) atk.kickAt = 0;
          const tgt = this.sprites.get(e.targetId);
          if (tgt) tgt.hitAt = 0;
          const a = this.at(e.x1, e.y1);
          const b = this.at(e.x2, e.y2);
          this.tracer(a.x, a.y, b.x, b.y, e.side === 'ally' ? 0xffd36b : 0xff5040, e.splash);
          break;
        }
        case 'merge': {
          const sp = this.sprites.get(e.id);
          if (sp) {
            // 格が上がったら、絵の大きさ・輪・★を変える
            this.applyRankLook(sp, e.tier, sp.kind);
            this.popText(sp.img.x, sp.img.y - sp.height - 20, '格上げ！', '#ffd36b', 30);
          }
          break;
        }
        case 'death':
          if (e.side === 'enemy' && e.coins > 0) {
            const p = this.at(e.x, e.y);
            this.popText(p.x, p.y - 60, `+${e.coins}`, '#f5c96a');
          }
          break;
        case 'bossSpinStart': {
          const b = this.sprites.get(e.id)?.boss;
          if (b) {
            b.spinning = true;
            for (const c of b.crosses) c.setVisible(false);
            for (const r of b.reels) r.clearTint();
          }
          break;
        }
        case 'bossSpinResult': {
          const b = this.sprites.get(e.id)?.boss;
          if (!b) break;
          b.spinning = false;
          e.symbols.forEach((sym, i) => {
            const jammed = sym === JAMMED;
            b.reels[i].setTexture(jammed ? 'sym_junk' : `sym_${sym}`);
            if (jammed) b.reels[i].setTint(0x884444);
            b.crosses[i].setVisible(jammed);
          });
          break;
        }
        case 'bossSpecial': {
          this.field.camera.shake(300, 0.012);
          this.field.camera.flash(250, 255, 80, 40);
          const p = this.at(e.x, e.y);
          this.popText(p.x, p.y - 160, '必殺！', '#ff6a4a', 44);
          break;
        }
        case 'strike':
          this.field.camera.flash(180, 200, 220, 255);
          for (const t of e.targets) {
            const p = this.at(t.x, t.y);
            this.bolt(p.x, p.y);
          }
          break;
        case 'heal':
          if (e.base > 0) this.popText(this.field.baseWorldX + 40, this.field.laneMidY - 140, `拠点 +${Math.round(e.base)}`, '#9ff0a8', 30);
          break;
        case 'reinforce':
          this.popText(this.field.viewCenterX + 200, this.field.laneMidY - 200, `敵 +${e.count}`, '#ff7a5c', 34);
          break;
        case 'wallBuilt':
          const p = this.at(e.x, e.y);
          this.popText(p.x, this.field.laneMidY - 140, e.repaired ? '防壁 修理' : '防壁！', '#d9c7a0', 32);
          break;
        case 'bossJam': {
          const s = this.sprites.get(e.id);
          if (s) this.popText(s.img.x, s.img.y - s.height / 2, '妨害！', '#9fd3ff', 34);
          break;
        }
        default:
          break;
      }
    }
  }

  /** 上から落ちる稲妻 */
  private bolt(x: number, y: number): void {
    const g = this.scene.add.graphics().setDepth(2500);
    g.lineStyle(4, 0xe8f4ff, 1);
    g.beginPath();
    let px = x + Phaser.Math.Between(-30, 30);
    let py = y - 160;
    g.moveTo(px, py);
    for (let i = 0; i < 5; i++) {
      px = x + Phaser.Math.Between(-18, 18);
      py += 32;
      g.lineTo(px, py);
    }
    g.lineTo(x, y - 20);
    g.strokePath();
    this.scene.tweens.add({ targets: g, alpha: 0, duration: 350, onComplete: () => g.destroy() });
  }

  clear(): void {
    for (const [id, s] of this.sprites) this.remove(id, s);
  }

  private create(f: Fighter): FighterSprite {
    const key = f.side === 'ally' ? `unit_${f.kind}` : `enemy_${f.kind}`;
    const height = this.opt.displayHeight(f.side, f.kind) * (1 + (f.tier - 1) * this.opt.tierScaleStep);
    const p = this.at(f.x, f.y);
    const img = this.scene.add.image(p.x, p.y, key).setOrigin(0.5, 1);
    if (f.wall && img.height > img.width) {
      // 縦に積んだ防壁の絵（49）：そのまま立てる
      img.setData('upright', true).setScale(height / img.height);
    } else if (f.wall) {
      // 横長の防壁の絵を、道をふさぐ向きに立てる
      img.setAngle(90).setOrigin(0, 0.5);
      img.setScale((this.field.laneDepth * this.opt.wallSpan) / img.width);
    } else {
      img.setScale(height / img.height);
      const right = this.opt.faceRight(f.side, f.kind);
      img.setFlipX(f.side === 'ally' ? right === false : right === true);
    }
    const barWidth = f.boss ? this.opt.bossBarWidth : f.wall ? this.opt.wallBarWidth : BAR_WIDTH;
    const barH = f.boss ? 10 : 5;
    const color = f.side === 'ally' ? 0x6fd36f : 0xe0533a;
    const barBg = this.scene.add.rectangle(0, 0, barWidth, barH, 0x000000, 0.7).setOrigin(0, 0.5);
    const bar = this.scene.add.rectangle(0, 0, barWidth, barH, color).setOrigin(0, 0.5);
    img.setAlpha(0);
    this.scene.tweens.add({ targets: img, alpha: 1, duration: f.boss ? 600 : 200 });
    const s: FighterSprite = {
      img,
      bar,
      barBg,
      height,
      baseHeight: this.opt.displayHeight(f.side, f.kind),
      barWidth,
      scale: img.scaleX,
      still: !!f.wall,
      dir: f.side === 'ally' ? 1 : -1,
      melee: f.range < this.opt.motion.meleeRange,
      age: 0,
      kickAt: -1,
      hitAt: -1,
      phase: Math.random() * 10000,
      lastX: p.x,
      lastY: p.y,
      tint: null,
    };
    if (f.side === 'ally' && !f.wall) {
      s.ring = this.scene.add.ellipse(p.x, p.y, 10, 10, 0xffffff, 0.5).setBlendMode(Phaser.BlendModes.ADD);
      s.stars = this.scene.add
        .text(p.x, p.y, '', { fontFamily: this.opt.fontFamily, fontSize: '18px', color: '#ffffff', stroke: '#000', strokeThickness: 4 })
        .setOrigin(0.5, 1);
      s.kind = f.kind;
      this.applyRankLook(s, f.tier, f.kind);
    }
    if (f.boss) s.boss = this.createBossParts(f);
    this.sprites.set(f.id, s);
    return s;
  }

  /** 1枚絵をプログラムで動かす：出てくる・歩く・息をする・攻撃・被弾 */
  private animate(s: FighterSprite, x: number, y: number, dtMs: number): void {
    const M = this.opt.motion;
    if (s.still) {
      s.img.setPosition(x, y);
      return;
    }
    s.age += dtMs;
    s.phase += dtMs;
    if (s.kickAt >= 0) s.kickAt += dtMs;
    if (s.hitAt >= 0) s.hitAt += dtMs;
    const moving = Math.hypot(x - s.lastX, y - s.lastY) > 0.15;
    s.lastX = x;
    s.lastY = y;
    let ox = 0;
    let oy = 0;
    let sx = 1;
    let sy = 1;
    // 出てくる：ふくらんで落ち着く
    if (s.age < M.spawnMs) {
      const k = Phaser.Math.Easing.Back.Out(s.age / M.spawnMs);
      sx = sy = Math.max(0.05, k);
    }
    if (s.boss) {
      // ボスはゆっくり揺れる
      s.img.setAngle(Math.sin((s.phase / M.bossSwayMs) * Math.PI * 2) * M.bossSwayDeg);
    } else if (moving) {
      // 歩く：小さく跳ねる
      oy = -Math.abs(Math.sin(s.phase * M.bobSpeed)) * M.bobPx;
    } else {
      // 立ち止まって息をする（足もとは動かさず、縦にだけ伸び縮み）
      sy *= 1 + Math.sin((s.phase / M.breatheMs) * Math.PI * 2) * M.breathe;
    }
    // 攻撃：近接は前へ踏みこみ、遠くを撃つ兵は反動で少し下がる
    if (s.kickAt >= 0 && s.kickAt < M.kickMs) {
      const k = Math.sin((s.kickAt / M.kickMs) * Math.PI);
      ox += s.dir * (s.melee ? M.lungePx : -M.recoilPx) * k;
    }
    s.img.setPosition(x + ox, y + oy).setScale(s.scale * sx, s.scale * sy);
    // 当たった：一瞬白く光る
    const flashing = s.hitAt >= 0 && s.hitAt < M.hitFlashMs;
    if (flashing) s.img.setTintFill(0xffffff);
    else if (s.hitAt >= M.hitFlashMs) {
      s.hitAt = -1;
      if (s.tint !== null) s.img.setTint(s.tint);
      else s.img.clearTint();
    }
  }

  /** ランクに合わせて、大きさ・足もとの輪・★・試作型の絵を変える */
  private applyRankLook(s: FighterSprite, rank: number, kind?: string): void {
    s.height = s.baseHeight * (1 + (rank - 1) * this.opt.tierScaleStep);
    const top = rank >= this.opt.topRank;
    const proto = kind ? `unit_${kind}_proto` : null;
    if (top && proto && this.scene.textures.exists(proto)) s.img.setTexture(proto);
    s.scale = s.height / s.img.height;
    s.img.setScale(s.scale);
    // 専用の絵が無いうちは、金色にして見分ける
    if (top && !(proto && s.img.texture.key === proto)) {
      s.tint = 0xffe6a0;
      s.img.setTint(s.tint);
    }
    const color = this.opt.rankColor(rank);
    if (s.ring) {
      s.ring.setSize(s.height * 0.7, 18).setFillStyle(color, rank <= 1 ? 0.25 : 0.55);
      this.scene.tweens.killTweensOf(s.ring);
      if (top) this.scene.tweens.add({ targets: s.ring, alpha: 0.35, duration: 600, yoyo: true, repeat: -1 });
    }
    if (s.stars) s.stars.setText('★'.repeat(rank)).setColor(`#${color.toString(16).padStart(6, '0')}`);
  }

  private createBossParts(f: Fighter): BossParts {
    const size = this.opt.bossReelSize;
    const font = this.opt.fontFamily;
    const name = this.scene.add
      .text(0, 0, f.boss?.def.name ?? '', { fontFamily: font, fontSize: '22px', color: '#ffd0c0', stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5, 1);
    const reels = [0, 1, 2].map(() => {
      const r = this.scene.add.image(0, 0, `sym_${this.opt.reelSymbols[0]}`);
      r.setDisplaySize(size, size);
      return r;
    });
    const crosses = [0, 1, 2].map(() =>
      this.scene.add
        .text(0, 0, '×', { fontFamily: font, fontSize: `${size}px`, color: '#ff4a3a', stroke: '#000', strokeThickness: 4 })
        .setOrigin(0.5)
        .setVisible(false),
    );
    const jamText = this.scene.add
      .text(0, 0, '', { fontFamily: font, fontSize: '20px', color: '#9fd3ff', stroke: '#000', strokeThickness: 4 })
      .setOrigin(0, 0.5);
    return { name, reels, crosses, jamText, spinning: false };
  }

  private syncBoss(b: BossParts, f: Fighter, x: number, barTop: number): void {
    const size = this.opt.bossReelSize;
    const depth = 1900;
    const reelY = barTop + 12 + size / 2;
    b.name.setPosition(x, barTop - 6).setDepth(depth);
    b.reels.forEach((r, i) => {
      const rx = x + (i - 1) * (size + 4);
      r.setPosition(rx, reelY).setDepth(depth);
      b.crosses[i].setPosition(rx, reelY).setDepth(depth + 1);
      if (b.spinning) {
        const syms = this.opt.reelSymbols;
        r.setTexture(`sym_${syms[Math.floor(this.spinTick / 70 + i * 3) % syms.length]}`);
        r.setDisplaySize(size, size);
      }
    });
    const jams = f.boss?.jams ?? 0;
    b.jamText.setText(jams > 0 ? `妨害×${jams}` : '');
    b.jamText.setPosition(x + 1.5 * (size + 4) + 6, reelY).setDepth(depth);
  }

  private remove(id: number, s: FighterSprite): void {
    this.sprites.delete(id);
    s.bar.destroy();
    s.barBg.destroy();
    s.ring?.destroy();
    s.stars?.destroy();
    if (s.boss) {
      s.boss.name.destroy();
      s.boss.jamText.destroy();
      for (const r of s.boss.reels) r.destroy();
      for (const c of s.boss.crosses) c.destroy();
    }
    // 倒れる：後ろへ傾きながら消える（防壁は崩れて沈む）
    const back = s.still ? 0 : -s.dir * 70;
    s.img.setTint(0x886666);
    this.scene.tweens.add({
      targets: s.img,
      alpha: 0,
      angle: back,
      y: s.img.y + (s.still ? 30 : 6),
      duration: this.opt.motion.deathMs,
      ease: 'Quad.easeIn',
      onComplete: () => s.img.destroy(),
    });
  }

  private tracer(x1: number, y1: number, x2: number, y2: number, color: number, splash: number): void {
    const g = this.scene.add.graphics().setDepth(2000);
    // 体の中ほどから撃つ
    g.lineStyle(3, color, 0.9).lineBetween(x1, y1 - 30, x2, y2 - 30);
    if (splash > 0) g.lineStyle(3, color, 0.7).strokeCircle(x2, y2 - 30, splash);
    this.scene.tweens.add({ targets: g, alpha: 0, duration: 160, onComplete: () => g.destroy() });
  }

  popText(x: number, y: number, text: string, color: string, size = 26): void {
    const t = this.scene.add
      .text(x, y, text, { fontFamily: this.opt.fontFamily, fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(2100);
    this.scene.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }
}
