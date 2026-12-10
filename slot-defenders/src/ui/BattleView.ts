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
  /** 攻撃のしかた（layout.json の battleView.attack） */
  attack: AttackConfig;
}

export type AttackStyle = 'gun' | 'cannon' | 'zap' | 'swing' | 'bite' | 'drill' | 'boss';

export interface AttackConfig {
  styles: Record<string, AttackStyle>;
  windupMs: number;
  strikeMs: number;
  swingDeg: number;
  windBackPx: number;
  lungePx: number;
  recoilPx: number;
  bossLungePx: number;
  bulletMs: number;
  shellMs: number;
  shellArc: number;
  boltMs: number;
  damageText: { size: number; allyColor: string; enemyColor: string; riseMs: number };
  shake: Record<string, [number, number]>;
  maxParticles: number;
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
  /** 味方のユニットだけ：ランクの輪と★ */
  kind?: string;
  /** 絵の基本の大きさ（動きの倍率をかける前） */
  scale: number;
  /** 動かさない（防壁） */
  still: boolean;
  /** 前を向く向き（味方 +1、敵 -1） */
  dir: number;
  melee: boolean;
  style: AttackStyle;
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
  private particles = 0;
  /** 攻撃の型ごとの、当たる瞬間（構え・振りかぶりのあと）に鳴らす音などを受け取る */
  onStrike: ((style: AttackStyle, side: Fighter['side']) => void) | null = null;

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

  /** 攻撃の線、倒れたときの金貨など、一瞬の表示 */
  playEvents(events: readonly BattleEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'attack':
          this.playAttack(e);
          break;
        case 'merge': {
          const sp = this.sprites.get(e.id);
          if (sp) {
            // 格が上がったら、絵の大きさ・輪・★を変える
            this.applyRankLook(sp, e.tier, sp.kind);
            this.popText(sp.img.x, sp.img.y - sp.height - 20, '格上げ！', '#ffd36b', 30);
          }
          break;
        }
        case 'absorb': {
          const sp = this.sprites.get(e.id);
          if (sp) this.popText(sp.img.x, sp.img.y - sp.height - 20, '吸収！', '#9fe8ff', 28);
          break;
        }
        case 'death': {
          const p = this.at(e.x, e.y);
          const s = this.sprites.get(e.id);
          const h = s?.height ?? 100;
          if (s?.boss) {
            // ボスの最期：何度も爆ぜて、画面が大きく揺れる
            const [ms, k] = this.opt.attack.shake.bossDeath;
            this.field.camera.shake(ms, k);
            this.field.camera.flash(300, 255, 200, 120);
            for (let i = 0; i < 5; i++) {
              this.scene.time.delayedCall(i * 110, () =>
                this.explosion(p.x + Phaser.Math.Between(-60, 60), p.y - Phaser.Math.Between(20, h * 0.8), 70),
              );
            }
          } else {
            // 部品が飛び散り、煙が上がる
            this.burst(p.x, p.y - h * 0.45, { count: 12, colors: [0x6a5a48, 0x8a7a60, 0x3a3028, 0xc89a50], speed: 120, size: 6, life: 520, gravity: 260 });
            this.smoke(p.x, p.y - h * 0.3, 3, 26);
          }
          if (e.side === 'enemy' && e.coins > 0) {
            this.burst(p.x, p.y - h * 0.6, { count: 6, colors: [0xffd34d, 0xfff0a0], speed: 90, size: 4, life: 500, gravity: -40 });
            this.popText(p.x, p.y - h - 10, `+${e.coins}`, '#f5c96a');
          }
          break;
        }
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
        case 'skill':
          this.playSkill(e);
          break;
        case 'rally':
          this.field.camera.flash(220, 120, 255, 230);
          for (const sp of this.sprites.values()) {
            if (!sp.kind) continue;
            this.ring(sp.img.x, sp.img.y - sp.height * 0.4, 46, 0x60e0d0);
          }
          this.popText(this.field.viewCenterX, this.field.laneMidY - 220, '全軍 攻撃上昇！', '#9fe8e0', 40);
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
      style: this.opt.attack.styles[f.kind] ?? (f.boss ? 'boss' : f.range < this.opt.motion.meleeRange ? 'swing' : 'gun'),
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
    // 攻撃のモーション（構え・振りかぶり → 打つ）
    let angle = s.boss ? s.img.angle : 0;
    const A = this.opt.attack;
    if (s.kickAt >= 0 && s.kickAt < A.windupMs + A.strikeMs) {
      const m = this.attackPose(s, s.kickAt);
      ox += m.ox;
      oy += m.oy;
      sx *= m.sx;
      sy *= m.sy;
      angle += m.angle;
    } else if (s.kickAt >= 0) {
      s.kickAt = -1;
    }
    s.img.setPosition(x + ox, y + oy).setScale(s.scale * sx, s.scale * sy).setAngle(angle);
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

  // ---------- 攻撃 ----------

  /**
   * 攻撃の姿勢。t は攻撃を始めてからの時間。
   * 前半（windupMs）で構える・振りかぶる、後半（strikeMs）で打って戻る
   */
  private attackPose(s: FighterSprite, t: number): { ox: number; oy: number; sx: number; sy: number; angle: number } {
    const A = this.opt.attack;
    const d = s.dir;
    const pose = { ox: 0, oy: 0, sx: 1, sy: 1, angle: 0 };
    if (t < A.windupMs) {
      const k = Phaser.Math.Easing.Quadratic.Out(t / A.windupMs);
      switch (s.style) {
        case 'swing':
        case 'boss':
          // 武器を振りかぶる：後ろへ反り、少し沈む
          pose.ox = -d * A.windBackPx * k;
          pose.angle = -d * A.swingDeg * 0.7 * k;
          pose.sy = 1 - 0.04 * k;
          break;
        case 'bite':
        case 'drill':
          // 身を縮めて溜める
          pose.ox = -d * A.windBackPx * 0.7 * k;
          pose.sx = 1 + 0.05 * k;
          pose.sy = 1 - 0.08 * k;
          break;
        case 'zap':
          // 力を溜めて、ふくらむ
          pose.sx = pose.sy = 1 + 0.05 * k;
          pose.oy = -3 * k;
          break;
        case 'gun':
        case 'cannon':
          // 構える：少しかがむ
          pose.sy = 1 - 0.03 * k;
          pose.angle = d * 2 * k;
          break;
      }
      return pose;
    }
    // 打つ：一気に前へ、そのあと元へ戻る
    const u = (t - A.windupMs) / A.strikeMs;
    const k = u < 0.25 ? u / 0.25 : 1 - Phaser.Math.Easing.Quadratic.In((u - 0.25) / 0.75);
    switch (s.style) {
      case 'swing':
        pose.ox = d * A.lungePx * k;
        pose.angle = d * A.swingDeg * k;
        break;
      case 'boss':
        pose.ox = d * A.bossLungePx * k;
        pose.angle = d * A.swingDeg * 0.5 * k;
        pose.sy = 1 + 0.03 * k;
        break;
      case 'bite':
        pose.ox = d * A.lungePx * 1.2 * k;
        pose.oy = -10 * Math.sin(u * Math.PI);
        break;
      case 'drill':
        pose.ox = d * A.lungePx * k + Math.sin(t * 0.9) * 3 * k;
        pose.oy = Math.cos(t * 1.1) * 2 * k;
        break;
      case 'zap':
        pose.ox = -d * A.recoilPx * 0.6 * k;
        pose.sx = pose.sy = 1 + 0.03 * (1 - u);
        break;
      case 'gun':
        pose.ox = -d * A.recoilPx * k;
        pose.angle = -d * 3 * k;
        break;
      case 'cannon':
        pose.ox = -d * A.recoilPx * 1.8 * k;
        pose.sy = 1 - 0.05 * k;
        pose.angle = -d * 4 * k;
        break;
    }
    return pose;
  }

  /** 攻撃のイベント：構えのあと、打つ瞬間に弾・稲妻・斬撃を出し、当たった相手を光らせる */
  private playAttack(e: Extract<BattleEvent, { type: 'attack' }>): void {
    const A = this.opt.attack;
    const atk = this.sprites.get(e.id);
    if (atk) atk.kickAt = 0;
    const style: AttackStyle = atk?.style ?? 'gun';
    const ally = e.side === 'ally';
    this.scene.time.delayedCall(A.windupMs, () => {
      // 攻撃した側・された側が消えていても、位置は今の絵（無ければ計算の位置）から出す
      const a = this.sprites.get(e.id);
      const tgt = this.sprites.get(e.targetId);
      const pa = a ? { x: a.img.x, y: a.img.y } : this.at(e.x1, e.y1);
      const pb = tgt ? { x: tgt.img.x, y: tgt.img.y } : this.at(e.x2, e.y2);
      const ah = a?.height ?? 80;
      const th = tgt?.height ?? 80;
      const d = ally ? 1 : -1;
      const muzzle = { x: pa.x + d * (a ? a.img.displayWidth * 0.42 : 30), y: pa.y - ah * 0.55 };
      const hit = { x: pb.x - d * (tgt ? Math.min(tgt.img.displayWidth * 0.2, 30) : 10), y: pb.y - th * 0.5 };
      const land = (delay: number, fn: () => void) => (delay > 0 ? this.scene.time.delayedCall(delay, fn) : fn());
      const onHit = () => {
        const t2 = this.sprites.get(e.targetId);
        if (t2) t2.hitAt = 0;
        this.damageText(hit.x, hit.y - th * 0.3, e.damage, ally);
      };
      this.onStrike?.(style, e.side);
      switch (style) {
        case 'gun':
          this.muzzleFlash(muzzle.x, muzzle.y, 0xffd36b, 1);
          this.bullet(muzzle.x, muzzle.y, hit.x, hit.y, 0xfff0b0, A.bulletMs);
          land(A.bulletMs, () => {
            this.burst(hit.x, hit.y, { count: 5, colors: [0xffe08a, 0xffffff], speed: 110, size: 3, life: 220, gravity: 0 });
            onHit();
          });
          break;
        case 'cannon':
          this.muzzleFlash(muzzle.x, muzzle.y, 0xffa040, 1.8);
          this.smoke(muzzle.x, muzzle.y, 3, 18);
          this.shake('cannon');
          this.shell(muzzle.x, muzzle.y, pb.x, pb.y - th * 0.3);
          land(A.shellMs, () => {
            this.explosion(pb.x, pb.y - th * 0.3, Math.max(40, e.splash * 1.2));
            onHit();
          });
          break;
        case 'zap': {
          const hand = { x: pa.x + d * ah * 0.3, y: pa.y - ah * 0.7 };
          this.lightning(hand.x, hand.y, hit.x, hit.y);
          if (e.splash > 0) this.ring(pb.x, pb.y - th * 0.4, e.splash, 0x9fd3ff);
          this.burst(hit.x, hit.y, { count: 7, colors: [0xbfe4ff, 0xffffff, 0x6ab0ff], speed: 150, size: 3, life: 260, gravity: 0 });
          onHit();
          break;
        }
        default: {
          // 近接：斬撃の弧と火花
          const big = style === 'boss';
          this.slash(hit.x, hit.y, d, big ? 1.8 : 1, ally ? 0xffffff : 0xffb0a0);
          this.burst(hit.x, hit.y, { count: big ? 14 : 7, colors: [0xffe08a, 0xffffff, 0xff9a50], speed: big ? 200 : 140, size: big ? 5 : 3, life: 300, gravity: 200 });
          if (big || (style === 'swing' && ally)) this.shake(big ? 'boss' : 'swing');
          onHit();
          break;
        }
      }
    });
  }

  /** 戦闘中の回転で出た技：撃ったユニット（いなければ拠点）から、当たった敵へ一斉に */
  private playSkill(e: Extract<BattleEvent, { type: 'skill' }>): void {
    const style: AttackStyle = this.opt.attack.styles[e.kind] ?? 'gun';
    const srcs = e.from.map((f) => {
      const sp = f.id ? this.sprites.get(f.id) : undefined;
      if (sp) {
        sp.kickAt = 0;
        return { x: sp.img.x, y: sp.img.y - sp.height * 0.55 };
      }
      return { x: this.field.baseWorldX + 60, y: this.field.laneMidY - 90 };
    });
    const tgt = e.hits.map((h) => {
      const sp = this.sprites.get(h.id);
      const th = sp?.height ?? 80;
      const p = sp ? { x: sp.img.x, y: sp.img.y } : this.at(h.x, h.y);
      return { id: h.id, x: p.x, y: p.y - th * 0.5, top: p.y - th, damage: h.damage };
    });
    // 技の名前を戦場に大きく
    const first = tgt[0];
    const labelX = first ? first.x : this.field.viewCenterX;
    this.popText(labelX, (first?.top ?? this.field.laneMidY - 160) - 50, `${e.name}！`, '#ffd36b', 38);
    this.onStrike?.(style, 'ally');
    const A = this.opt.attack;
    const hitOne = (t: (typeof tgt)[number], i: number) => {
      const sp = this.sprites.get(t.id);
      if (sp) sp.hitAt = 0;
      this.damageText(t.x, t.top, t.damage, true);
      if (i === 0) this.shake(style === 'cannon' || style === 'swing' ? 'boss' : 'cannon');
    };
    tgt.forEach((t, i) => {
      const s = srcs[i % srcs.length];
      const delay = i * 70;
      this.scene.time.delayedCall(delay, () => {
        switch (style) {
          case 'cannon':
            this.muzzleFlash(s.x, s.y, 0xffa040, 2.2);
            this.shell(s.x, s.y, t.x, t.y);
            this.scene.time.delayedCall(A.shellMs, () => {
              this.explosion(t.x, t.y, Math.max(70, e.radius));
              hitOne(t, i);
            });
            break;
          case 'zap': {
            // 連鎖：1体目は撃ったものから、2体目からは前の敵から
            const p = i === 0 ? s : tgt[i - 1];
            this.lightning(p.x, p.y, t.x, t.y);
            this.ring(t.x, t.y, 50, 0x9fd3ff);
            hitOne(t, i);
            break;
          }
          case 'swing':
            this.slash(t.x, t.y, 1, 2.4, 0xffe8a0);
            this.slash(t.x, t.y - 20, -1, 2, 0xffffff);
            this.burst(t.x, t.y, { count: 18, colors: [0xffe08a, 0xffffff, 0xff9a50], speed: 240, size: 5, life: 380, gravity: 200 });
            hitOne(t, i);
            break;
          default: {
            // 銃・掃射：何発も撃ちこむ
            const from = e.skillType === 'all' ? { x: t.x - 120, y: t.y - 260 } : s;
            for (let k = 0; k < 3; k++) {
              this.scene.time.delayedCall(k * 60, () => {
                this.muzzleFlash(from.x, from.y, 0xffd36b, 1.2);
                this.bullet(from.x, from.y, t.x + Phaser.Math.Between(-10, 10), t.y + Phaser.Math.Between(-12, 12), 0xfff0b0, A.bulletMs);
              });
            }
            this.scene.time.delayedCall(A.bulletMs + 120, () => {
              this.burst(t.x, t.y, { count: 10, colors: [0xffe08a, 0xffffff], speed: 150, size: 4, life: 260, gravity: 0 });
              hitOne(t, i);
            });
            break;
          }
        }
      });
    });
  }

  private shake(key: string): void {
    const s = this.opt.attack.shake[key];
    if (s) this.field.camera.shake(s[0], s[1]);
  }

  private damageText(x: number, y: number, dmg: number, ally: boolean): void {
    const D = this.opt.attack.damageText;
    const t = this.scene.add
      .text(x + Phaser.Math.Between(-10, 10), y, `${Math.max(1, Math.round(dmg))}`, {
        fontFamily: this.opt.fontFamily,
        fontSize: `${D.size}px`,
        color: ally ? D.allyColor : D.enemyColor,
        stroke: '#000',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(2150)
      .setScale(1.4);
    this.scene.tweens.add({ targets: t, scale: 1, duration: 120, ease: 'Back.easeOut' });
    this.scene.tweens.add({ targets: t, y: y - 34, alpha: 0, duration: D.riseMs, delay: 120, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  /** 銃口の光（加算で光らせる） */
  private muzzleFlash(x: number, y: number, color: number, size: number): void {
    const g = this.scene.add.graphics().setDepth(2050).setBlendMode(Phaser.BlendModes.ADD);
    g.fillStyle(color, 0.9).fillCircle(0, 0, 9 * size);
    g.fillStyle(0xffffff, 1).fillCircle(0, 0, 4 * size);
    g.fillStyle(color, 0.8).fillTriangle(0, -4 * size, 0, 4 * size, 22 * size, 0);
    g.setPosition(x, y);
    this.scene.tweens.add({ targets: g, alpha: 0, scale: 1.4, duration: 90, onComplete: () => g.destroy() });
  }

  /** 速い弾：短い光の筋が飛ぶ */
  private bullet(x1: number, y1: number, x2: number, y2: number, color: number, ms: number): void {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const r = this.scene.add.rectangle(x1, y1, 22, 3, color).setDepth(2040).setRotation(ang).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: r, x: x2, y: y2, duration: ms, onComplete: () => r.destroy() });
  }

  /** 砲弾：放物線を描いて飛ぶ */
  private shell(x1: number, y1: number, x2: number, y2: number): void {
    const A = this.opt.attack;
    const c = this.scene.add.circle(x1, y1, 6, 0x2a2420).setStrokeStyle(2, 0xffb060).setDepth(2040);
    const o = { t: 0 };
    this.scene.tweens.add({
      targets: o,
      t: 1,
      duration: A.shellMs,
      onUpdate: () => c.setPosition(x1 + (x2 - x1) * o.t, y1 + (y2 - y1) * o.t - Math.sin(o.t * Math.PI) * A.shellArc),
      onComplete: () => c.destroy(),
    });
  }

  /** 爆発：光の球がふくらみ、火花と煙が出る */
  private explosion(x: number, y: number, radius: number): void {
    const g = this.scene.add.graphics().setDepth(2060).setBlendMode(Phaser.BlendModes.ADD).setPosition(x, y);
    g.fillStyle(0xff7a20, 0.8).fillCircle(0, 0, radius * 0.6);
    g.fillStyle(0xffe08a, 0.9).fillCircle(0, 0, radius * 0.3);
    g.setScale(0.3);
    this.scene.tweens.add({ targets: g, scale: 1.2, alpha: 0, duration: 320, ease: 'Quad.easeOut', onComplete: () => g.destroy() });
    this.ring(x, y, radius, 0xffb060);
    this.burst(x, y, { count: 12, colors: [0xffb060, 0xffe08a, 0x6a5a48, 0x3a3028], speed: 220, size: 5, life: 520, gravity: 320 });
    this.smoke(x, y, 4, radius * 0.5);
  }

  private ring(x: number, y: number, radius: number, color: number): void {
    const g = this.scene.add.graphics().setDepth(2055).setPosition(x, y);
    g.lineStyle(4, color, 0.9).strokeEllipse(0, 0, radius * 2, radius * 0.9);
    g.setScale(0.4);
    this.scene.tweens.add({ targets: g, scale: 1, alpha: 0, duration: 300, ease: 'Quad.easeOut', onComplete: () => g.destroy() });
  }

  /** 稲妻：ぎざぎざの光を2重に描き、ちらつかせる */
  private lightning(x1: number, y1: number, x2: number, y2: number): void {
    const g = this.scene.add.graphics().setDepth(2050).setBlendMode(Phaser.BlendModes.ADD);
    const pts: { x: number; y: number }[] = [];
    const n = 7;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const jitter = i === 0 || i === n ? 0 : Phaser.Math.Between(-14, 14);
      pts.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t + jitter });
    }
    const draw = (w: number, c: number, a: number) => {
      g.lineStyle(w, c, a).beginPath().moveTo(pts[0].x, pts[0].y);
      for (const p of pts.slice(1)) g.lineTo(p.x, p.y);
      g.strokePath();
    };
    draw(9, 0x3a80ff, 0.5);
    draw(3, 0xe8f4ff, 1);
    g.fillStyle(0xbfe4ff, 0.8).fillCircle(x1, y1, 8);
    this.scene.tweens.add({ targets: g, alpha: { from: 1, to: 0 }, duration: this.opt.attack.boltMs, ease: 'Stepped', easeParams: [3], onComplete: () => g.destroy() });
  }

  /** 近接の斬撃：三日月の弧 */
  private slash(x: number, y: number, dir: number, size: number, color: number): void {
    const g = this.scene.add.graphics().setDepth(2050).setBlendMode(Phaser.BlendModes.ADD).setPosition(x, y);
    const r = 34 * size;
    g.lineStyle(6 * size, color, 0.9);
    g.beginPath();
    g.arc(0, 0, r, dir > 0 ? -2.2 : Math.PI - 0.9, dir > 0 ? 0.9 : Math.PI + 2.2);
    g.strokePath();
    g.setScale(0.6);
    this.scene.tweens.add({ targets: g, scale: 1.1, alpha: 0, duration: 200, ease: 'Quad.easeOut', onComplete: () => g.destroy() });
  }

  /** 煙：灰色の丸がふくらんで上がる */
  private smoke(x: number, y: number, n: number, r: number): void {
    for (let i = 0; i < n; i++) {
      if (this.particles >= this.opt.attack.maxParticles) return;
      this.particles++;
      const c = this.scene.add.circle(x + Phaser.Math.Between(-10, 10), y, r * 0.5, 0x9a948a, 0.45).setDepth(2045);
      this.scene.tweens.add({
        targets: c,
        y: y - Phaser.Math.Between(30, 60),
        scale: 2,
        alpha: 0,
        duration: Phaser.Math.Between(500, 800),
        onComplete: () => {
          c.destroy();
          this.particles--;
        },
      });
    }
  }

  /** 火花や部品が飛び散る（数は maxParticles までにおさえる） */
  private burst(
    x: number,
    y: number,
    o: { count: number; colors: number[]; speed: number; size: number; life: number; gravity: number },
  ): void {
    for (let i = 0; i < o.count; i++) {
      if (this.particles >= this.opt.attack.maxParticles) return;
      this.particles++;
      const ang = Math.random() * Math.PI * 2;
      const v = o.speed * (0.4 + Math.random() * 0.8);
      const life = o.life * (0.6 + Math.random() * 0.6);
      const sec = life / 1000;
      const dx = Math.cos(ang) * v * sec;
      const dy = Math.sin(ang) * v * sec + 0.5 * o.gravity * sec * sec;
      const col = o.colors[i % o.colors.length];
      const p = this.scene.add.rectangle(x, y, o.size, o.size, col).setDepth(2045).setAngle(Math.random() * 90);
      this.scene.tweens.add({
        targets: p,
        x: x + dx,
        y: y + dy,
        angle: p.angle + Phaser.Math.Between(-180, 180),
        alpha: 0,
        duration: life,
        ease: 'Quad.easeOut',
        onComplete: () => {
          p.destroy();
          this.particles--;
        },
      });
    }
  }

  popText(x: number, y: number, text: string, color: string, size = 26): void {
    const t = this.scene.add
      .text(x, y, text, { fontFamily: this.opt.fontFamily, fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(2100);
    this.scene.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }
}
