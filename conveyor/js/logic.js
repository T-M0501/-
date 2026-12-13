// ゲームの中身（画面や音に依存しない純粋なロジック。tests/ でテストする）
import { createRng } from './rng.js';

export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const BUILDINGS = ['drill', 'furnace', 'asm'];
export const opposite = (d) => (d + 2) % 4;

export function dirBetween(a, b) {
  if (b.x > a.x) return 1;
  if (b.x < a.x) return 3;
  if (b.y > a.y) return 2;
  return 0;
}

export function inBounds(s, x, y) {
  return x >= 0 && y >= 0 && x < s.cols && y < s.rows;
}
export function isHub(s, x, y) {
  return x >= s.hub.x && x <= s.hub.x + 1 && y >= s.hub.y && y <= s.hub.y + 1;
}
// 出荷所（2×2）からのマス数。出荷所の中は0、すぐ隣は1
export function hubDistance(s, x, y) {
  const hx = s.hub.x, hy = s.hub.y;
  const dx = x < hx ? hx - x : x > hx + 1 ? x - hx - 1 : 0;
  const dy = y < hy ? hy - y : y > hy + 1 ? y - hy - 1 : 0;
  return dx + dy;
}

function makeCell(type, x, y, dir) {
  return { type, x, y, dir, timer: 0, buf: null, in: null, p: 0, w: 0, item: null, prog: 0, inDir: dir, working: false };
}

export function createGame(cfg, seed) {
  const s = {
    cfg,
    seed,
    rng: createRng(seed),
    cols: cfg.board.cols,
    rows: cfg.board.rows,
    hub: { ...cfg.board.hub },
    grid: [],
    dep: [],
    coins: cfg.start.coins,
    earned: 0,
    gauge: cfg.start.gauge,
    t: 0,
    order: null,
    orderTimer: 0,
    warnT: 0,
    over: false,
    stats: { drill: 0, furnace: 0, asm: 0, delivered: 0 },
  };
  s.grid = Array.from({ length: s.rows }, () => Array(s.cols).fill(null));
  for (let y = s.hub.y; y < s.hub.y + 2; y++) {
    for (let x = s.hub.x; x < s.hub.x + 2; x++) s.grid[y][x] = { type: 'hub', x, y };
  }
  generateMap(s);
  nextOrder(s);
  return s;
}

export function generateMap(s) {
  const m = s.cfg.map, rng = s.rng;
  s.dep = Array.from({ length: s.rows }, () => Array(s.cols).fill(null));
  const free = (x, y) => inBounds(s, x, y) && hubDistance(s, x, y) >= m.hubMargin && !s.dep[y][x];
  for (const [kind, mn, mx] of m.clusters) {
    const ty = kind === 'any' ? (rng.next() < 0.5 ? 'ore_i' : 'ore_c') : kind;
    for (let tries = 0; tries < 400; tries++) {
      const x = rng.int(s.cols), y = rng.int(s.rows);
      if (!free(x, y)) continue;
      const d = hubDistance(s, x, y);
      if (d < mn || d > mx) continue;
      const size = m.clusterMin + rng.int(m.clusterMax - m.clusterMin + 1);
      let cx = x, cy = y, n = 0, guard = 0;
      while (n < size && guard++ < 80) {
        if (free(cx, cy)) { s.dep[cy][cx] = ty; n++; }
        const k = rng.int(4), nx = cx + DX[k], ny = cy + DY[k];
        if (inBounds(s, nx, ny) && hubDistance(s, nx, ny) >= m.hubMargin && (!s.dep[ny][nx] || s.dep[ny][nx] === ty)) {
          cx = nx; cy = ny;
        }
      }
      break;
    }
  }
}

export function nextOrder(s) {
  const pools = s.cfg.order.pools;
  const pool = (pools.find((p) => s.t < p.until) || pools[pools.length - 1]).items;
  let o, guard = 0;
  do { o = s.rng.pick(pool); } while (o === s.order && guard++ < 20);
  s.order = o;
  s.orderTimer = s.cfg.order.interval;
  return o;
}

/* ---------- 建設 ---------- */
// 戻り値：{ ok: true, cell } または { ok: false, reason }
export function placeBelt(s, x, y, dir) {
  if (!inBounds(s, x, y)) return { ok: false, reason: 'out' };
  if (s.grid[y][x]) return { ok: false, reason: 'occupied' };
  const cost = s.cfg.cost.belt;
  if (s.coins < cost) return { ok: false, reason: 'money', need: cost - s.coins };
  s.coins -= cost;
  const c = makeCell('belt', x, y, dir);
  s.grid[y][x] = c;
  return { ok: true, cell: c };
}

export function placeBuilding(s, type, x, y, dir) {
  if (!BUILDINGS.includes(type)) return { ok: false, reason: 'type' };
  if (!inBounds(s, x, y)) return { ok: false, reason: 'out' };
  const cur = s.grid[y][x];
  if (cur && cur.type !== 'belt') return { ok: false, reason: 'occupied' };
  if (type === 'drill' && !s.dep[y][x]) return { ok: false, reason: 'noDeposit' };
  const refund = cur ? s.cfg.cost.belt : 0; // コンベアの上に置くと置き換え
  const cost = s.cfg.cost[type];
  if (s.coins + refund < cost) return { ok: false, reason: 'money', need: cost - s.coins - refund };
  s.coins += refund - cost;
  const c = makeCell(type, x, y, dir);
  s.grid[y][x] = c;
  s.stats[type]++;
  return { ok: true, cell: c };
}

export function refundOf(s, type) {
  if (type === 'belt') return s.cfg.cost.belt;
  return Math.floor(s.cfg.cost[type] * s.cfg.refundRate);
}

export function removeAt(s, x, y) {
  if (!inBounds(s, x, y)) return false;
  const c = s.grid[y][x];
  if (!c || c.type === 'hub') return false;
  s.coins += refundOf(s, c.type);
  s.grid[y][x] = null;
  return true;
}

export function rotateAt(s, x, y) {
  if (!inBounds(s, x, y)) return false;
  const c = s.grid[y][x];
  if (!c || c.type === 'hub') return false;
  c.dir = (c.dir + 1) % 4;
  return true;
}

/* ---------- 物流 ---------- */
// 動いている向き mdir で item がマス t に入れるか。入れたら受け取る
export function accept(s, t, item, mdir, events) {
  const front = opposite(t.dir); // 出口側から入ってくる向き
  switch (t.type) {
    case 'belt':
      if (t.item || t.dir === opposite(mdir)) return false;
      t.item = item; t.prog = 0; t.inDir = mdir;
      return true;
    case 'hub':
      deliver(s, item, t, events);
      return true;
    case 'furnace':
      if (mdir === front) return false;
      if (s.cfg.recipes.furnace[item] && !t.in) { t.in = item; return true; }
      return false;
    case 'asm': {
      if (mdir === front) return false;
      const max = s.cfg.asmStock;
      if (item === 'plate' && t.p < max) { t.p++; return true; }
      if (item === 'wire' && t.w < max) { t.w++; return true; }
      return false;
    }
    default:
      return false;
  }
}

export function push(s, x, y, dir, item, events) {
  const nx = x + DX[dir], ny = y + DY[dir];
  if (!inBounds(s, nx, ny)) return false;
  const t = s.grid[ny][nx];
  if (!t) return false;
  return accept(s, t, item, dir, events);
}

export function deliver(s, item, at, events) {
  const it = s.cfg.items[item];
  const bonus = item === s.order;
  const mul = bonus ? s.cfg.order.multiplier : 1;
  const value = it.value * mul;
  s.coins += value;
  s.earned += value;
  s.gauge = Math.min(s.cfg.gauge.max, s.gauge + it.gauge * mul);
  s.stats.delivered++;
  if (events) events.push({ type: 'deliver', item, value, bonus, x: at.x, y: at.y });
}

export function drainAt(cfg, t) {
  const g = cfg.gauge;
  return t < g.grace ? 0 : g.baseDrain + ((t - g.grace) / 60) * g.drainPerMinute;
}

// 時間を dt 秒進める。起きたこと（出荷・注文・警告・終了）を配列で返す
export function step(s, dt) {
  const events = [];
  if (s.over) return events;
  const cfg = s.cfg, sp = cfg.speed;
  s.t += dt;
  for (let y = 0; y < s.rows; y++) {
    for (let x = 0; x < s.cols; x++) {
      const c = s.grid[y][x];
      if (!c || c.type === 'hub') continue;
      switch (c.type) {
        case 'belt':
          if (c.item) {
            if (c.prog < 1) c.prog = Math.min(1, c.prog + sp.belt * dt);
            else if (push(s, x, y, c.dir, c.item, events)) c.item = null;
          }
          break;
        case 'drill':
          c.working = !c.buf;
          if (!c.buf) {
            c.timer += dt;
            if (c.timer >= sp.drill) { c.timer = 0; c.buf = s.dep[y][x]; }
          }
          if (c.buf && push(s, x, y, c.dir, c.buf, events)) c.buf = null;
          break;
        case 'furnace':
          c.working = !!c.in && !c.buf;
          if (c.working) {
            c.timer += dt;
            if (c.timer >= sp.furnace) { c.timer = 0; c.buf = cfg.recipes.furnace[c.in]; c.in = null; }
          }
          if (c.buf && push(s, x, y, c.dir, c.buf, events)) c.buf = null;
          break;
        case 'asm':
          c.working = c.p > 0 && c.w > 0 && !c.buf;
          if (c.working) {
            c.timer += dt;
            if (c.timer >= sp.asm) { c.timer = 0; c.p--; c.w--; c.buf = cfg.recipes.asm.output; }
          }
          if (c.buf && push(s, x, y, c.dir, c.buf, events)) c.buf = null;
          break;
      }
    }
  }
  s.gauge -= drainAt(cfg, s.t) * dt;
  s.orderTimer -= dt;
  if (s.orderTimer <= 0) events.push({ type: 'order', item: nextOrder(s) });
  if (s.gauge < cfg.gauge.warnBelow) {
    s.warnT -= dt;
    if (s.warnT <= 0) { s.warnT = cfg.gauge.warnInterval; events.push({ type: 'warn' }); }
  }
  if (s.gauge <= 0) {
    s.gauge = 0;
    s.over = true;
    events.push({ type: 'gameover', score: s.earned, time: s.t });
  }
  return events;
}
