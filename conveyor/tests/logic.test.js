import { describe, it, expect } from 'vitest';
import { CONFIG } from '../js/config.js';
import {
  createGame, step, placeBelt, placeBuilding, removeAt, rotateAt, hubDistance, drainAt, dirBetween,
} from '../js/logic.js';

const STEP = CONFIG.ui.step;
const run = (s, seconds) => {
  const all = [];
  for (let i = 0; i < Math.round(seconds / STEP); i++) all.push(...step(s, STEP));
  return all;
};
// 鉱床を消した、まっさらな盤面
function blank(seed = 1, coins = 1000) {
  const s = createGame(CONFIG, seed);
  s.dep = s.dep.map((r) => r.map(() => null));
  s.coins = coins;
  return s;
}

describe('盤面づくり', () => {
  it('同じシードなら同じ地図になる', () => {
    expect(createGame(CONFIG, 42).dep).toEqual(createGame(CONFIG, 42).dep);
  });

  it('鉄と銅の鉱床が必ずあり、出荷所のすぐ隣には置かれない', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = createGame(CONFIG, seed);
      const flat = s.dep.flat();
      expect(flat).toContain('ore_i');
      expect(flat).toContain('ore_c');
      for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
        if (s.dep[y][x]) expect(hubDistance(s, x, y)).toBeGreaterThanOrEqual(CONFIG.map.hubMargin);
      }
    }
  });

  it('近くに鉄の鉱床がある（最初の1台目を置きやすい）', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = createGame(CONFIG, seed);
      let near = Infinity;
      for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
        if (s.dep[y][x] === 'ore_i') near = Math.min(near, hubDistance(s, x, y));
      }
      expect(near).toBeLessThanOrEqual(4);
    }
  });

  it('出荷所は2×2で、最初の資金とゲージは設定どおり', () => {
    const s = createGame(CONFIG, 3);
    const h = CONFIG.board.hub;
    expect(s.grid[h.y][h.x].type).toBe('hub');
    expect(s.grid[h.y + 1][h.x + 1].type).toBe('hub');
    expect(s.coins).toBe(CONFIG.start.coins);
    expect(s.gauge).toBe(CONFIG.start.gauge);
    expect(s.order).toBeTruthy();
  });
});

describe('建設と撤去', () => {
  it('コンベアは資金を使い、資金が足りなければ置けない', () => {
    const s = blank(1, 1);
    expect(placeBelt(s, 0, 0, 1).ok).toBe(true);
    expect(s.coins).toBe(0);
    const r = placeBelt(s, 1, 0, 1);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('money');
  });

  it('採掘機は鉱床の上にしか置けない', () => {
    const s = blank();
    expect(placeBuilding(s, 'drill', 0, 0, 1).reason).toBe('noDeposit');
    s.dep[0][0] = 'ore_i';
    expect(placeBuilding(s, 'drill', 0, 0, 1).ok).toBe(true);
    expect(s.coins).toBe(1000 - CONFIG.cost.drill);
  });

  it('出荷所や建物の上には置けない', () => {
    const s = blank();
    const h = CONFIG.board.hub;
    expect(placeBelt(s, h.x, h.y, 0).ok).toBe(false);
    expect(placeBuilding(s, 'furnace', h.x, h.y, 0).ok).toBe(false);
    placeBuilding(s, 'furnace', 0, 0, 1);
    expect(placeBuilding(s, 'asm', 0, 0, 1).reason).toBe('occupied');
  });

  it('コンベアの上に建物を置くと置き換わり、コンベア代が戻る', () => {
    const s = blank(1, 100);
    placeBelt(s, 0, 0, 1);
    placeBuilding(s, 'furnace', 0, 0, 1);
    expect(s.grid[0][0].type).toBe('furnace');
    expect(s.coins).toBe(100 - CONFIG.cost.furnace);
  });

  it('撤去すると半額（コンベアは全額）戻り、出荷所は消せない', () => {
    const s = blank(1, 100);
    placeBuilding(s, 'asm', 0, 0, 1);
    removeAt(s, 0, 0);
    expect(s.coins).toBe(100 - CONFIG.cost.asm + Math.floor(CONFIG.cost.asm * CONFIG.refundRate));
    placeBelt(s, 1, 1, 1);
    const before = s.coins;
    removeAt(s, 1, 1);
    expect(s.coins).toBe(before + CONFIG.cost.belt);
    const h = CONFIG.board.hub;
    expect(removeAt(s, h.x, h.y)).toBe(false);
  });

  it('回転で向きが時計回りに変わる', () => {
    const s = blank();
    placeBelt(s, 0, 0, 3);
    rotateAt(s, 0, 0);
    expect(s.grid[0][0].dir).toBe(0);
  });

  it('なぞった向きを正しく求める', () => {
    expect(dirBetween({ x: 1, y: 1 }, { x: 2, y: 1 })).toBe(1);
    expect(dirBetween({ x: 1, y: 1 }, { x: 0, y: 1 })).toBe(3);
    expect(dirBetween({ x: 1, y: 1 }, { x: 1, y: 2 })).toBe(2);
    expect(dirBetween({ x: 1, y: 1 }, { x: 1, y: 0 })).toBe(0);
  });
});

describe('物流', () => {
  // 出荷所の左側 (hub.x-1, hub.y) に右向きで流し込む一本道をつくる
  function line(s, ore) {
    const h = CONFIG.board.hub;
    const y = h.y;
    s.dep[y][0] = ore;
    placeBuilding(s, 'drill', 0, y, 1);
    for (let x = 1; x < h.x; x++) placeBelt(s, x, y, 1);
    return y;
  }

  it('採掘機 → コンベア → 出荷所で、お金とスコアが増える', () => {
    const s = blank();
    line(s, 'ore_i');
    s.order = 'chip'; s.orderTimer = 999;
    const coins = s.coins;
    const ev = run(s, 10);
    const delivered = ev.filter((e) => e.type === 'deliver');
    expect(delivered.length).toBeGreaterThanOrEqual(3);
    expect(delivered.every((e) => e.item === 'ore_i')).toBe(true);
    expect(s.earned).toBe(delivered.length * CONFIG.items.ore_i.value);
    expect(s.coins).toBe(coins + s.earned);
  });

  it('精錬炉で鉄鉱石が鉄板、銅鉱石が銅線になる', () => {
    for (const [ore, out] of [['ore_i', 'plate'], ['ore_c', 'wire']]) {
      const s = blank();
      const y = line(s, ore);
      removeAt(s, 1, y);
      placeBuilding(s, 'furnace', 1, y, 1);
      s.order = 'chip'; s.orderTimer = 999;
      const ev = run(s, 12).filter((e) => e.type === 'deliver');
      expect(ev.length).toBeGreaterThan(0);
      expect(ev.every((e) => e.item === out)).toBe(true);
    }
  });

  it('組立機は鉄板と銅線がそろうと回路を作る', () => {
    const s = blank();
    const h = CONFIG.board.hub;
    const ax = h.x - 1, ay = h.y;
    placeBuilding(s, 'asm', ax, ay, 1); // 出口は出荷所
    const a = s.grid[ay][ax];
    a.p = 1;
    s.order = 'ore_i'; s.orderTimer = 999;
    expect(run(s, 5).filter((e) => e.type === 'deliver').length).toBe(0); // 銅線が無いと作れない
    a.w = 1;
    const ev = run(s, 4).filter((e) => e.type === 'deliver');
    expect(ev.map((e) => e.item)).toEqual(['chip']);
    expect(s.earned).toBe(CONFIG.items.chip.value);
  });

  it('向かい合ったコンベアには物が入らない', () => {
    const s = blank();
    placeBelt(s, 0, 0, 1);
    placeBelt(s, 1, 0, 3);
    s.grid[0][0].item = 'ore_i'; s.grid[0][0].prog = 1;
    run(s, 1);
    expect(s.grid[0][0].item).toBe('ore_i');
    expect(s.grid[0][1].item).toBe(null);
  });

  it('建物の出口側からは物が入らない', () => {
    const s = blank();
    placeBuilding(s, 'furnace', 1, 0, 3); // 出口は左
    placeBelt(s, 0, 0, 1);               // 左から右へ流す（出口に向かって入れる）
    s.grid[0][0].item = 'ore_i'; s.grid[0][0].prog = 1;
    run(s, 0.5);
    expect(s.grid[0][1].in).toBe(null);
  });

  it('注文の品は2倍の値段になる', () => {
    const s = blank();
    const h = CONFIG.board.hub;
    placeBelt(s, h.x - 1, h.y, 1);
    s.order = 'plate'; s.orderTimer = 999;
    s.grid[h.y][h.x - 1].item = 'plate'; s.grid[h.y][h.x - 1].prog = 1;
    const ev = step(s, STEP).filter((e) => e.type === 'deliver');
    expect(ev[0].bonus).toBe(true);
    expect(ev[0].value).toBe(CONFIG.items.plate.value * CONFIG.order.multiplier);
  });
});

describe('ゲージとゲームオーバー', () => {
  it('準備時間のあいだはゲージが減らず、その後は時間とともに速く減る', () => {
    expect(drainAt(CONFIG, 0)).toBe(0);
    expect(drainAt(CONFIG, CONFIG.gauge.grace - 1)).toBe(0);
    const a = drainAt(CONFIG, CONFIG.gauge.grace + 1);
    const b = drainAt(CONFIG, CONFIG.gauge.grace + 600);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
  });

  it('何もしないとゲームオーバーになり、それ以降は進まない', () => {
    const s = blank();
    const ev = run(s, 400);
    const over = ev.filter((e) => e.type === 'gameover');
    expect(over.length).toBe(1);
    expect(s.over).toBe(true);
    expect(s.gauge).toBe(0);
    expect(step(s, STEP)).toEqual([]);
  });

  it('採掘機1台の流れがあれば、最初の数分は持ちこたえられる', () => {
    const s = blank();
    const h = CONFIG.board.hub;
    s.dep[h.y][0] = 'ore_i';
    placeBuilding(s, 'drill', 0, h.y, 1);
    for (let x = 1; x < h.x; x++) placeBelt(s, x, h.y, 1);
    run(s, 120);
    expect(s.over).toBe(false);
  });

  it('ゲージが少ないと警告が出る', () => {
    const s = blank();
    s.t = 100; s.gauge = CONFIG.gauge.warnBelow - 1;
    expect(run(s, 0.5).some((e) => e.type === 'warn')).toBe(true);
  });

  it('時間がたつと注文が変わる', () => {
    const s = blank();
    s.gauge = 1e9;
    const ev = run(s, CONFIG.order.interval + 1);
    expect(ev.some((e) => e.type === 'order')).toBe(true);
  });
});
