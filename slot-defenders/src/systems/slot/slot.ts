// スロット本体の純粋なロジック。Phaserに依存しない。
import type { Rng } from '../rng';

export type SymbolRole = 'unit' | 'coin' | 'junk' | 'bonus';

export interface SymbolDef {
  id: string;
  name: string;
  image: string;
  role: SymbolRole;
  /** role が unit のとき、出撃するユニットのID */
  unit?: string;
}

export interface SlotConfig {
  /** リールごとの図柄の並び（帯） */
  reels: string[][];
  /** 当たりの線。リールごとの行番号（0=上段, 1=中段, 2=下段） */
  paylines: number[][];
  /** 出撃に使う行 */
  deployRow: number;
  /** 線の上に3つ揃ったときのコイン */
  lineWinCoins: Record<string, number>;
  /** 出撃の行に歯車が1つあるごとのコイン */
  coinPerGearOnDeployRow: number;
}

export interface LineWin {
  line: number;
  symbol: string;
  coins: number;
}

export interface Spawn {
  unit: string;
  /** 出撃の行に同じ図柄がいくつあったか（1〜3） */
  tier: number;
}

export interface SpinResult {
  /** grid[リール][行]。行0が上段 */
  grid: string[][];
  lineWins: LineWin[];
  spawns: Spawn[];
  /** 出撃の行にあったガラクタの数 */
  junk: number;
  coins: number;
  /** 蒸気の7がどこかの線で揃った */
  bonus: boolean;
}

export const ROWS = 3;

export function mod(n: number, len: number): number {
  return ((n % len) + len) % len;
}

/**
 * リールの位置（小数。中段に来ている図柄の番号）から、止まる図柄の番号を求める。
 * タップで止めたとき（目押し）に使う。リールは戻らないので、次に中段へ来る図柄で止まる。
 * TODO(仕様未定): 実機のような「滑り」（数コマ先の図柄に寄せる）を入れるか
 */
export function stopFromPosition(position: number, len: number): number {
  return mod(Math.ceil(position), len);
}

/**
 * 現在位置から、少なくとも minTravel コマ進んだ先で、指定の図柄が中段に来る位置を返す。
 * リールは位置が増える向きに回る。
 */
export function targetPosition(current: number, stop: number, len: number, minTravel: number): number {
  const base = Math.ceil(current + minTravel);
  return base + mod(stop - base, len);
}

/** リールの位置から、表示されている3行の図柄の番号を返す（上段・中段・下段） */
export function visibleIndices(stop: number, len: number): number[] {
  // 位置が増えるとき図柄は下へ流れるので、上段には中段の次の図柄が来る
  return [mod(stop + 1, len), mod(stop, len), mod(stop - 1, len)];
}

export function gridFromStops(reels: string[][], stops: number[]): string[][] {
  return reels.map((strip, r) => visibleIndices(stops[r], strip.length).map((i) => strip[i]));
}

export function randomStops(reels: string[][], rng: Rng): number[] {
  return reels.map((strip) => rng.int(0, strip.length - 1));
}

export function evaluate(grid: string[][], config: SlotConfig, symbols: readonly SymbolDef[]): SpinResult {
  const byId = new Map(symbols.map((s) => [s.id, s]));
  const def = (id: string): SymbolDef => {
    const s = byId.get(id);
    if (!s) throw new Error(`未定義の図柄: ${id}`);
    return s;
  };

  const lineWins: LineWin[] = [];
  let bonus = false;
  config.paylines.forEach((rows, line) => {
    const ids = rows.map((row, reel) => grid[reel][row]);
    if (ids.every((id) => id === ids[0])) {
      const symbol = ids[0];
      if (def(symbol).role === 'bonus') bonus = true;
      const coins = config.lineWinCoins[symbol] ?? 0;
      if (coins > 0 || def(symbol).role === 'bonus') lineWins.push({ line, symbol, coins });
    }
  });

  const deploy = grid.map((col) => col[config.deployRow]);
  const counts = new Map<string, number>();
  for (const id of deploy) counts.set(id, (counts.get(id) ?? 0) + 1);

  const spawns: Spawn[] = [];
  let junk = 0;
  let gearCoins = 0;
  for (const [id, n] of counts) {
    const s = def(id);
    if (s.role === 'unit' && s.unit) spawns.push({ unit: s.unit, tier: n });
    else if (s.role === 'junk') junk += n;
    else if (s.role === 'coin') gearCoins += n * config.coinPerGearOnDeployRow;
  }

  const coins = gearCoins + lineWins.reduce((sum, w) => sum + w.coins, 0);
  return { grid, lineWins, spawns, junk, coins, bonus };
}
