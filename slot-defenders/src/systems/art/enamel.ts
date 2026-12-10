// 図柄の色分け：丸い真鍮の縁は残して、内側だけを指定の色に寄せる（エナメル塗りのように）。
// 画素の配列（RGBA）を直接書きかえる純粋な関数。Phaserに依存しない。

export interface EnamelDef {
  /** 色相（0〜360）。gray が true のときは使わない */
  hue: number;
  /** 色を寄せる強さ（0〜1） */
  amount: number;
  /** true なら色を抜いて灰色にする（ガラクタ用） */
  gray?: boolean;
  /** 色を変える範囲（中心からの距離。半径を1とする）。外側の縁はそのまま */
  rim: number;
}

/** 縁の境目をぼかす幅（半径を1として） */
const FEATHER = 0.04;

export function applyEnamel(data: Uint8ClampedArray, width: number, height: number, def: EnamelDef): void {
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(cx, cy);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius;
      const w = d < def.rim - FEATHER ? 1 : d > def.rim ? 0 : (def.rim - d) / FEATHER;
      if (w <= 0) continue;
      const i = (y * width + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const [, s, l] = rgbToHsl(r, g, b);
      const [tr, tg, tb] = def.gray ? [l * 0.85, l * 0.85, l * 0.85] : hslToRgb(def.hue / 360, Math.max(s, 0.55), Math.min(1, l * 1.08));
      const k = (def.gray ? 1 : def.amount) * w;
      data[i] = Math.round(((1 - k) * r + k * tr) * 255);
      data[i + 1] = Math.round(((1 - k) * g + k * tg) * 255);
      data[i + 2] = Math.round(((1 - k) * b + k * tb) * 255);
    }
  }
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
