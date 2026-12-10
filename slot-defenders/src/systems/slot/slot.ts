// スロット本体の純粋なロジック。Phaserに依存しない。
// 3×3の盤の、8本の線（横3・縦3・斜め2）のどれかに同じ図柄が3つ並ぶと、その図柄のユニットが出る。
// 「蒸気の7」（wild）は何にでもなる。9マス全部が同じ図柄なら大当たり。
import type { Rng } from '../rng';

export type SymbolRole = 'unit' | 'coin' | 'junk' | 'wild';

export interface SymbolDef {
  id: string;
  name: string;
  image: string;
  role: SymbolRole;
  /** role が unit のとき、出撃するユニットのID */
  unit?: string;
  /** ボスのリールを止める数（歯車） */
  bossJam?: number;
}

export interface SlotConfig {
  /** リールごとの図柄の並び（帯） */
  reels: string[][];
  /** 当たりの線。[リール, 行] のマス3つ（行0=上段） */
  lines: [number, number][][];
  /** 何にでもなる図柄 */
  wild: string;
  /** 盤にある歯車1つごとの金貨 */
  coinPerGear: number;
  /** 7だけで揃った線1本ごとの金貨 */
  wildLineCoins: number;
  /** 大当たり（図柄ごと）の金貨 */
  jackpotCoins: number;
}

export interface LineWin {
  /** lines の番号 */
  line: number;
  /** 揃った図柄（7だけなら wild の図柄） */
  symbol: string;
}

export interface Summon {
  unit: string;
  /** その図柄の線が何本揃ったか */
  lines: number;
}

export interface SpinResult {
  /** grid[リール][行]。行0が上段 */
  grid: string[][];
  lineWins: LineWin[];
  /** 出るユニット（種類ごとに1体。ランクは本数で決まる） */
  summons: Summon[];
  /** 7だけで揃った線の数 */
  wildLines: number;
  /** 盤にあったガラクタの数 */
  junk: number;
  /** 盤にあった歯車の数 */
  gears: number;
  coins: number;
  /** 9マス全部が同じ図柄なら、その図柄（7だけなら wild） */
  jackpot: string | null;
}

export const ROWS = 3;

export function mod(n: number, len: number): number {
  return ((n % len) + len) % len;
}

/**
 * リールの位置（小数。中段に来ている図柄の番号）から、止まる図柄の番号を求める。
 * タップで止めたとき（目押し）の「押した位置」。リールは戻らないので、次に中段へ来る図柄。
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

/** マスの並びが1つの図柄にそろうなら、その図柄（7だけなら wild）。そろわなければ null */
export function matchOf(cells: readonly string[], wild: string): string | null {
  let found: string | null = null;
  for (const c of cells) {
    if (c === wild) continue;
    if (found === null) found = c;
    else if (found !== c) return null;
  }
  return found ?? wild;
}

/** 盤面で揃った線をすべて返す */
export function detectLines(grid: string[][], config: Pick<SlotConfig, 'lines' | 'wild'>): LineWin[] {
  const wins: LineWin[] = [];
  config.lines.forEach((cells, line) => {
    const symbol = matchOf(
      cells.map(([reel, row]) => grid[reel][row]),
      config.wild,
    );
    if (symbol !== null) wins.push({ line, symbol });
  });
  return wins;
}

export function evaluate(grid: string[][], config: SlotConfig, symbols: readonly SymbolDef[]): SpinResult {
  const byId = new Map(symbols.map((s) => [s.id, s]));
  const def = (id: string): SymbolDef => {
    const s = byId.get(id);
    if (!s) throw new Error(`未定義の図柄: ${id}`);
    return s;
  };

  const lineWins = detectLines(grid, config);
  const perUnit = new Map<string, number>();
  let wildLines = 0;
  for (const w of lineWins) {
    const s = def(w.symbol);
    if (s.role === 'wild') wildLines++;
    else if (s.role === 'unit' && s.unit) perUnit.set(s.unit, (perUnit.get(s.unit) ?? 0) + 1);
  }
  const summons: Summon[] = [...perUnit].map(([unit, lines]) => ({ unit, lines }));

  const all = grid.flat();
  const junk = all.filter((id) => def(id).role === 'junk').length;
  const gears = all.filter((id) => def(id).role === 'coin').length;
  const jackpot = matchOf(all, config.wild);
  const coins = gears * config.coinPerGear + wildLines * config.wildLineCoins + (jackpot ? config.jackpotCoins : 0);
  return { grid, lineWins, summons, wildLines, junk, gears, coins, jackpot };
}
