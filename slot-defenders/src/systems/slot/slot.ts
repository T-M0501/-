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

export type RoleKind = 'line' | 'leftCorner' | 'leftMiddle';
export type BonusType = 'big' | 'reg';

/** 役（小役とボーナス）。出目の形と配当 */
export interface RoleDef {
  id: string;
  name: string;
  /** line: 当たりの線に3つ揃う ／ leftCorner: 左リールの上段か下段 ／ leftMiddle: 左リールの中段 */
  kind: RoleKind;
  symbol: string;
  coins: number;
  /** 再始動（リプレイ）：次の回転がすぐ始まる */
  replay?: boolean;
  /** レア役：モードの昇格抽選や演出のきっかけになる */
  rare?: boolean;
  bonus?: BonusType;
}

export interface SlotConfig {
  /** リールごとの図柄の並び（帯） */
  reels: string[][];
  /** 当たりの線。リールごとの行番号（0=上段, 1=中段, 2=下段） */
  paylines: number[][];
  /** 出撃に使う行 */
  deployRow: number;
  /** 押した位置から、最大何コマ滑らせて止めるか */
  maxSlip: number;
  /** 出撃の行に歯車が1つあるごとのコイン */
  coinPerGearOnDeployRow: number;
  roles: RoleDef[];
  /**
   * レア役を引いたときの、決まった止まり方（スロットに詳しくなくても分かるように）。
   * tenpai：左と中のリールで、その図柄が当たりの線の上に2つ並ぶ（テンパイ）／ row：左リールのその行に止める
   */
  rareStops?: Record<string, RareStop>;
}

export type RareStop = { type: 'tenpai'; reels: number[] } | { type: 'row'; reel: number; row: number };

export interface LineWin {
  /** 線の番号。左リールだけで成立する役は -1 */
  line: number;
  role: string;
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
  /** 揃ったボーナス（なければ null） */
  bonus: BonusType | null;
  replay: boolean;
}

export const ROWS = 3;

export function mod(n: number, len: number): number {
  return ((n % len) + len) % len;
}

/**
 * リールの位置（小数。中段に来ている図柄の番号）から、止まる図柄の番号を求める。
 * タップで止めたとき（目押し）の「押した位置」。リールは戻らないので、次に中段へ来る図柄。
 * 実際に止まる位置は、ここから最大 maxSlip コマ滑らせて control.ts が決める。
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

/** 盤面に出ている役をすべて返す（同じ役が複数の線に出ればその数だけ） */
export function detectRoles(grid: string[][], config: SlotConfig): LineWin[] {
  const wins: LineWin[] = [];
  for (const role of config.roles) {
    if (role.kind === 'line') {
      config.paylines.forEach((rows, line) => {
        if (rows.every((row, reel) => grid[reel][row] === role.symbol)) {
          wins.push({ line, role: role.id, symbol: role.symbol, coins: role.coins });
        }
      });
    } else if (role.kind === 'leftCorner') {
      if (grid[0][0] === role.symbol || grid[0][2] === role.symbol) {
        wins.push({ line: -1, role: role.id, symbol: role.symbol, coins: role.coins });
      }
    } else if (grid[0][1] === role.symbol) {
      wins.push({ line: -1, role: role.id, symbol: role.symbol, coins: role.coins });
    }
  }
  return wins;
}

export function evaluate(grid: string[][], config: SlotConfig, symbols: readonly SymbolDef[]): SpinResult {
  const byId = new Map(symbols.map((s) => [s.id, s]));
  const def = (id: string): SymbolDef => {
    const s = byId.get(id);
    if (!s) throw new Error(`未定義の図柄: ${id}`);
    return s;
  };
  const roleById = new Map(config.roles.map((r) => [r.id, r]));

  const lineWins = detectRoles(grid, config);
  let bonus: BonusType | null = null;
  let replay = false;
  for (const w of lineWins) {
    const r = roleById.get(w.role);
    if (r?.bonus) bonus = r.bonus;
    if (r?.replay) replay = true;
  }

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
  return { grid, lineWins, spawns, junk, coins, bonus, replay };
}
