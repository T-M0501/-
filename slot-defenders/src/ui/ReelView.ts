import Phaser from 'phaser';
import { mod, stopFromPosition, targetPosition } from '../systems/slot/slot';

export interface ReelGeometry {
  /** 窓の列の左右（画面座標） */
  left: number;
  right: number;
  /** 上段・中段・下段の窓の上下（画面座標） */
  rows: { top: number; bottom: number }[];
  symbolSize: number;
}

export interface ReelTiming {
  spinSpeedSymbolsPerSec: number;
  minTravelSymbols: number;
  settleMs: number;
  /** 止める位置まで残りがこのコマ数より多いときは、早送りする（レア役の決まった止まり方で長く滑るとき） */
  fastForwardOverSymbols?: number;
  fastForwardMult?: number;
}

type State = 'idle' | 'spinning' | 'stopping';

/** 1本のリールの表示。位置（小数）を持ち、位置が増える向きに図柄が下へ流れる */
export class ReelView {
  private position = 0;
  private state: State = 'idle';
  private target = 0;
  private readonly images: Phaser.GameObjects.Image[] = [];
  private readonly centerY: number;
  private readonly pitch: number;
  private bounce = 0;
  private onStopped: (() => void) | null = null;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly strip: string[],
    private readonly geo: ReelGeometry,
    private readonly timing: ReelTiming,
    initialStop: number,
  ) {
    this.position = initialStop;
    const mid = geo.rows[1];
    this.centerY = (mid.top + mid.bottom) / 2;
    const top = geo.rows[0];
    const bottom = geo.rows[2];
    this.pitch = ((bottom.top + bottom.bottom) / 2 - (top.top + top.bottom) / 2) / 2;

    // 3つの窓の中だけ図柄が見えるようにする
    const g = scene.make.graphics({}, false);
    g.fillStyle(0xffffff);
    for (const r of geo.rows) g.fillRect(geo.left, r.top, geo.right - geo.left, r.bottom - r.top);
    const mask = g.createGeometryMask();

    for (let k = 0; k < 5; k++) {
      const img = scene.add.image((geo.left + geo.right) / 2, 0, '__DEFAULT');
      img.setMask(mask);
      this.images.push(img);
    }
    this.render();
  }

  get isIdle(): boolean {
    return this.state === 'idle';
  }

  get isSpinning(): boolean {
    return this.state === 'spinning';
  }

  /** 中段に止まっている図柄の番号 */
  get stop(): number {
    return mod(Math.round(this.position), this.strip.length);
  }

  start(onStopped: () => void): void {
    this.state = 'spinning';
    this.onStopped = onStopped;
  }

  /** いま押したら滑りなしで中段に来る図柄の番号（目押しの「押した位置」） */
  get pressIndex(): number {
    return stopFromPosition(this.position, this.strip.length);
  }

  /**
   * 指定の図柄で止める。
   * slip: 目押し。押した位置からそのまま進んで止める（滑りの分だけ進む）
   * travel: オート。最低移動量だけ回ってから止める
   */
  requestStop(stop: number, how: 'slip' | 'travel'): void {
    if (this.state !== 'spinning') return;
    const len = this.strip.length;
    this.target =
      how === 'slip'
        ? this.position + mod(stop - this.position, len)
        : targetPosition(this.position, stop, len, this.timing.minTravelSymbols);
    this.state = 'stopping';
  }

  update(dtMs: number): void {
    if (this.state !== 'idle') {
      const t = this.timing;
      const fast = this.state === 'stopping' && t.fastForwardOverSymbols !== undefined && this.target - this.position > t.fastForwardOverSymbols;
      this.position += (t.spinSpeedSymbolsPerSec * (fast ? (t.fastForwardMult ?? 1) : 1) * dtMs) / 1000;
      if (this.state === 'stopping' && this.position >= this.target) {
        this.position = this.target;
        this.state = 'idle';
        this.playBounce();
        const cb = this.onStopped;
        this.onStopped = null;
        cb?.();
      }
    }
    this.render();
  }

  /** 止まったときに少し行き過ぎて戻る動き */
  private playBounce(): void {
    this.bounce = this.pitch * 0.12;
    this.scene.tweens.addCounter({
      from: this.bounce,
      to: 0,
      duration: this.timing.settleMs,
      ease: 'Back.easeOut',
      onUpdate: (tw) => {
        this.bounce = tw.getValue() ?? 0;
      },
    });
  }

  private render(): void {
    const base = Math.floor(this.position);
    const len = this.strip.length;
    this.images.forEach((img, k) => {
      const i = base + k - 2;
      img.setTexture(`sym_${this.strip[mod(i, len)]}`);
      img.setDisplaySize(this.geo.symbolSize, this.geo.symbolSize);
      img.y = this.centerY + (this.position - i) * this.pitch + this.bounce;
    });
  }
}
