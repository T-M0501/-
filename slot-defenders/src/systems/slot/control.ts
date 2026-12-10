// リール制御：押した位置から最大 maxSlip コマ滑らせて、止める位置を選ぶ。
// 実機と同じく「当選している役は引き込み、当選していない役は蹴る」。
// 届かない位置で押した役は取りこぼす（小役はその回だけ、ボーナスは持ち越す）。
import { mod, type SlotConfig } from './slot';

export interface ControlRequest {
  /** リールごとの停止位置。まだ回っているリールは null */
  stops: (number | null)[];
  /** いま止めるリール */
  reel: number;
  /** 押した位置（滑らせない場合に中段へ来る図柄の番号） */
  press: number;
  /** 揃えにいく役（なければ null） */
  target: string | null;
}

/** 揃う見込みがこれ以内の差なら、滑りの少ない方を選ぶ */
const HIT_TOLERANCE = 0.03;

/** 盤面の結果。violation：当選していない役が出た ／ hit：狙いの役が揃った */
interface Outlook {
  /** 残りのリールを適当に押したとき、当選していない役が出てしまう確率 */
  violation: number;
  /** 残りのリールを適当に押したとき、狙いの役が揃う確率 */
  hit: number;
  /** 残りのリールをうまく押せば（目押しすれば）狙いの役が揃うか */
  reachable: boolean;
}

/** 滑りの選び方：まず当選していない役を出さない。次に狙いの役を揃える */
function better(a: Outlook, b: Outlook): boolean {
  if (Math.abs(a.violation - b.violation) > 1e-9) return a.violation < b.violation;
  return a.hit > b.hit + 1e-9;
}

/**
 * 止める位置を返す。優先順位は
 * 1. 当選していない役が出ない（残りのリールがどこで押されても蹴れる）
 * 2. 狙いの役が、残りのリールの押し方しだいで揃う（目押しに応える）
 * 3. 滑りが少ない（狙って押した位置に、そのまま止まる）
 */
export function chooseStop(config: SlotConfig, req: ControlRequest): number {
  const fixed = fixedStop(config, req);
  if (fixed) return fixed.stop;
  const len = config.reels[req.reel].length;
  const judge = makeJudge(config, req.target);
  const rest = req.stops.map((s, i) => (s === null && i !== req.reel ? i : -1)).filter((i) => i >= 0);
  const stops = req.stops.map((s) => s ?? 0);

  const outlooks: Outlook[] = [];
  for (let slip = 0; slip <= config.maxSlip; slip++) {
    stops[req.reel] = mod(req.press + slip, len);
    outlooks.push(outlook(config, stops, rest, judge));
  }
  const minViolation = Math.min(...outlooks.map((o) => o.violation));
  const safe = outlooks.map((o, slip) => ({ o, slip })).filter(({ o }) => o.violation <= minViolation + 1e-9);
  const reach = safe.filter(({ o }) => o.reachable);
  const pool = reach.length > 0 ? reach : safe;
  // 揃う見込みが一番高いものと大差なければ、滑りの少ない方（押した位置に近い方）
  const maxHit = Math.max(...pool.map(({ o }) => o.hit));
  const pick = pool.find(({ o }) => o.hit >= maxHit - HIT_TOLERANCE) ?? pool[0];
  return mod(req.press + pick.slip, len);
}

/** 残りのリールを順に、押し位置ごとに最善に滑らせたときの見通し */
function outlook(config: SlotConfig, stops: number[], rest: number[], judge: (stops: number[]) => Outlook): Outlook {
  if (rest.length === 0) return judge(stops);
  const [r, ...others] = rest;
  const len = config.reels[r].length;
  // この先の見通しはリール r の止まる位置だけで決まるので、先に全部計算しておく
  const byStop: Outlook[] = [];
  for (let i = 0; i < len; i++) {
    stops[r] = i;
    byStop.push(outlook(config, stops, others, judge));
  }
  let violation = 0;
  let hit = 0;
  for (let press = 0; press < len; press++) {
    let b = byStop[mod(press, len)];
    for (let slip = 1; slip <= config.maxSlip; slip++) {
      const o = byStop[mod(press + slip, len)];
      if (better(o, b)) b = o;
    }
    violation += b.violation;
    hit += b.hit;
  }
  return { violation: violation / len, hit: hit / len, reachable: byStop.some((o) => o.reachable && o.violation === 0) };
}

/** 盤面を判定する関数を作る。図柄の帯を直接見るので速い */
function makeJudge(config: SlotConfig, target: string | null): (stops: number[]) => Outlook {
  const { reels, paylines, roles } = config;
  const NONE: Outlook = { violation: 0, hit: 0, reachable: false };
  const BAD: Outlook = { violation: 1, hit: 0, reachable: false };
  const HIT: Outlook = { violation: 0, hit: 1, reachable: true };
  return (stops) => {
    const at = (reel: number, row: number): string => {
      const strip = reels[reel];
      return strip[mod(stops[reel] + 1 - row, strip.length)];
    };
    let hit = false;
    for (const role of roles) {
      let found = false;
      if (role.kind === 'line') {
        for (const rows of paylines) {
          if (at(0, rows[0]) === role.symbol && at(1, rows[1]) === role.symbol && at(2, rows[2]) === role.symbol) {
            found = true;
            break;
          }
        }
      } else if (role.kind === 'leftCorner') {
        found = at(0, 0) === role.symbol || at(0, 2) === role.symbol;
      } else {
        found = at(0, 1) === role.symbol;
      }
      if (!found) continue;
      if (role.id !== target) return BAD;
      hit = true;
    }
    return hit ? HIT : NONE;
  };
}
/**
 * レア役の決まった止まり方（slot.json の rareStops）。押した位置から先へ、何コマでも滑らせて
 * その形になる位置を探す（当選していない役が出ない位置のうち、いちばん近いもの）。
 * 当てはまらないリール・役なら null。rows は光らせる行
 */
export function fixedStop(config: SlotConfig, req: ControlRequest): { stop: number; rows: number[] } | null {
  const rs = req.target ? config.rareStops?.[req.target] : undefined;
  const role = config.roles.find((r) => r.id === req.target);
  if (!rs || !role) return null;
  const reels = rs.type === 'tenpai' ? rs.reels : [rs.reel];
  if (!reels.includes(req.reel)) return null;
  const strip = config.reels[req.reel];
  const len = strip.length;
  const stops = req.stops.map((s) => s ?? 0);
  const rowsOf = (reel: number, stop: number): number[] =>
    [0, 1, 2].filter((row) => config.reels[reel][mod(stop + 1 - row, config.reels[reel].length)] === role.symbol);
  const judge = makeJudge(config, req.target);
  const rest = req.stops.map((s, i) => (s === null && i !== req.reel ? i : -1)).filter((i) => i >= 0);
  let best: { stop: number; rows: number[]; violation: number } | null = null;
  for (let slip = 0; slip < len; slip++) {
    const stop = mod(req.press + slip, len);
    let rows = rowsOf(req.reel, stop);
    if (rs.type === 'row') rows = rows.filter((r) => r === rs.row);
    else {
      // もう一方のリールが止まっていれば、その図柄と同じ当たりの線に並ぶ行だけ
      const other = rs.reels.find((r) => r !== req.reel && req.stops[r] !== null && req.stops[r] !== undefined);
      if (other !== undefined) {
        const otherRows = rowsOf(other, req.stops[other]!);
        rows = rows.filter((row) => config.paylines.some((line) => line[req.reel] === row && otherRows.includes(line[other])));
      }
    }
    if (rows.length === 0) continue;
    stops[req.reel] = stop;
    const violation = outlook(config, stops, rest, judge).violation;
    if (!best || violation < best.violation - 1e-9) best = { stop, rows, violation };
    if (violation === 0) break;
  }
  // 当選していない役が出てしまう形しか無ければ、ふつうの制御にまかせる
  return best && best.violation <= 1e-9 ? { stop: best.stop, rows: best.rows } : null;
}

/** オートや目押しで「この役を狙う」ときの押す位置。役の図柄を中段に置く位置を返す */
export function aimPress(config: SlotConfig, reel: number, symbol: string): number | null {
  const i = config.reels[reel].indexOf(symbol);
  return i >= 0 ? i : null;
}
