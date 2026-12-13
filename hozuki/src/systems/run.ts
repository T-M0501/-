import { weightedPick, type Rng } from './rng';
import { squadStats, weaponStats, type SquadStats } from './stats';
import type { GameData, Levels } from './types';

/**
 * 道中のしくみ（上から見た1本の道。奥＝y が大きい方）
 * - 侍の部隊は自動で奥へ進む。プレイヤーは左右に動かすだけ
 * - 部隊の侍は全員、まっすぐ奥へ撃ち続ける（武器は手裏剣 → 弓 → 火縄銃 → 大筒。武器の門で変わる）
 * - 妖怪の群れが奥から押し寄せる。侍に触れると、その侍と相打ちで消える
 * - 道の左右に並ぶ門をくぐると、部隊の人数が増減する（門を撃つと数が良くなる）
 * - 道の端の仁王像に手裏剣を当てて目覚めさせると、妖怪を撃ってくれる
 * - 100mごとに大妖（ボス）。倒すまで先へ進めない
 * - 部隊が0人になったら倒れる → 0m からやり直し
 * 位置の単位はすべて m。x は道の中心が 0。
 */

export interface Enemy {
  uid: number;
  kind: string;
  name: string;
  glyph: string;
  color: string;
  boss: boolean;
  x: number;
  y: number;
  radius: number;
  speed: number;
  hp: number;
  maxHp: number;
  /** ボスが次に侍を倒すまでの秒 */
  bite: number;
}

export interface Bullet {
  uid: number;
  /** 撃った武器の番号（見た目用） */
  weapon: number;
  x: number;
  y: number;
  maxY: number;
  damage: number;
  /** あと何体貫けるか（0なら次に当たった妖怪で消える） */
  pierceLeft: number;
  splash: number;
  hit: number[];
}

/** add：+N/-N人、mul：×N人、weapon：武器が value 番に変わる（need 発当てて解放してから） */
export type GateOp = 'add' | 'mul' | 'weapon';

export interface GateSide {
  op: GateOp;
  value: number;
  hits: number;
  /** 武器の門を開けるのに必要な数 */
  need?: number;
}

/** 道の左右に並ぶ門の組。left は x<0、right は x>=0 */
export interface GatePair {
  uid: number;
  y: number;
  left: GateSide;
  right: GateSide;
  passed: boolean;
}

export interface Statue {
  uid: number;
  y: number;
  side: -1 | 1;
  hits: number;
  awake: boolean;
  cooldown: number;
}

export interface RunState {
  distance: number;
  squadX: number;
  /** 指（キー）で動かしたい位置。部隊はここへ向かって動く */
  targetX: number;
  count: number;
  /** いまの武器の番号（data/weapons.json の順） */
  weapon: number;
  enemies: Enemy[];
  bullets: Bullet[];
  gates: GatePair[];
  statues: Statue[];
  nextUid: number;
  cooldown: number;
  spawnTimer: number;
  nextGateAt: number;
  nextStatueAt: number;
  nextBossAt: number;
  bossUid: number | null;
  kills: number;
  bossKills: number;
  dead: boolean;
}

export type RunEvent =
  | { type: 'kill'; enemy: Enemy }
  | { type: 'memberLost'; x: number; y: number }
  | { type: 'gatePassed'; side: GateSide; before: number; after: number }
  | { type: 'weaponChange'; weapon: number }
  | { type: 'weaponLocked' }
  | { type: 'gateUnlocked'; side: GateSide }
  | { type: 'statueWake'; statue: Statue }
  | { type: 'statueShot'; statue: Statue; target: Enemy }
  | { type: 'bossAppear'; enemy: Enemy }
  | { type: 'bossKill'; enemy: Enemy }
  | { type: 'dead' };

export function newRun(data: GameData, potLv: Levels): RunState {
  return {
    distance: 0,
    squadX: 0,
    targetX: 0,
    count: squadStats(data, potLv).startCount,
    weapon: 0,
    enemies: [],
    bullets: [],
    gates: [],
    statues: [],
    nextUid: 1,
    cooldown: 0,
    spawnTimer: data.enemies.spawn.firstDelay,
    nextGateAt: data.gates.firstAt,
    nextStatueAt: data.statues.firstAt,
    nextBossAt: data.enemies.bossEvery,
    bossUid: null,
    kills: 0,
    bossKills: 0,
    dead: false,
  };
}

// ---------- 部隊の並び ----------

/** 部隊の侍の位置（部隊の中心からのずれ）。前の列から順に、1列 rowWidth 人まで */
export function formation(data: GameData, count: number): { dx: number; dy: number }[] {
  const q = data.squad;
  const out: { dx: number; dy: number }[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / q.rowWidth);
    const inRow = Math.min(q.rowWidth, count - row * q.rowWidth);
    const col = i % q.rowWidth;
    out.push({ dx: (col - (inRow - 1) / 2) * q.spacing, dy: -row * q.spacing });
  }
  return out;
}

/** 部隊が道からはみ出さない、中心の x の範囲 */
export function squadLimit(data: GameData, count: number): number {
  const q = data.squad;
  const half = ((Math.min(Math.max(count, 1), q.rowWidth) - 1) / 2) * q.spacing + q.radius;
  return Math.max(0, data.enemies.road.halfWidth - half);
}

export function members(data: GameData, state: RunState): { x: number; y: number }[] {
  return formation(data, state.count).map((o) => ({ x: state.squadX + o.dx, y: state.distance + o.dy }));
}

// ---------- 門 ----------

export function applyGate(count: number, side: GateSide): number {
  if (side.op === 'weapon') return count;
  return side.op === 'mul' ? count * side.value : count + side.value;
}

export function isGoodGate(s: GateSide): boolean {
  return s.op !== 'add' || s.value > 0;
}

export function isUnlocked(s: GateSide): boolean {
  return s.op !== 'weapon' || s.hits >= (s.need ?? 0);
}

export function rollGateSide(data: GameData, rng: Rng): GateSide {
  const kinds = data.gates.kinds;
  const idx = Number(weightedPick(rng, Object.fromEntries(kinds.map((k, i) => [String(i), k.weight]))));
  const k = kinds[idx];
  return { op: k.op as GateOp, value: rng.int(k.min, k.max), hits: 0 };
}

/**
 * 門の組を作る。少なくとも片方は良い門にする。
 * まだ上の武器があれば、ときどき片方を「次の武器の門」にする
 */
export function rollGatePair(data: GameData, rng: Rng, y: number, uid: number, weapon = 0): GatePair {
  let left = rollGateSide(data, rng);
  let right = rollGateSide(data, rng);
  if (!isGoodGate(left) && !isGoodGate(right)) {
    const good: GateSide = { op: 'add', value: rng.int(1, 3), hits: 0 };
    if (rng.chance(0.5)) left = good;
    else right = good;
  }
  const next = weapon + 1;
  if (next < data.weapons.weapons.length && rng.chance(data.weapons.gate.chance)) {
    const w: GateSide = { op: 'weapon', value: next, hits: 0, need: data.weapons.gate.hitsToUnlock[next] ?? 0 };
    // 武器の門と、人数の良い門が並ぶようにする
    if (rng.chance(0.5)) {
      left = w;
      if (!isGoodGate(right)) right = { op: 'add', value: rng.int(1, 3), hits: 0 };
    } else {
      right = w;
      if (!isGoodGate(left)) left = { op: 'add', value: rng.int(1, 3), hits: 0 };
    }
  }
  return { uid, y, left, right, passed: false };
}

/** 門に手裏剣が当たった。hitsPerStep 発ごとに数が1つ良くなる（×の門は4倍当てる） */
export function hitGate(data: GameData, side: GateSide): void {
  side.hits += 1;
  if (side.op === 'weapon') return; // 武器の門は、数を貯めると開く
  const per = side.op === 'mul' ? data.gates.hitsPerStep * 4 : data.gates.hitsPerStep;
  if (side.hits % per !== 0) return;
  const cap = side.op === 'mul' ? data.gates.maxValue.mul : data.gates.maxValue.add;
  side.value = Math.min(cap, side.value + 1);
  if (side.op === 'add' && side.value === 0) side.value = 1; // 「+0」は飛ばす
}

// ---------- 妖怪 ----------

function enemyHp(data: GameData, hpMul: number, distance: number): number {
  return data.enemies.base.hp * hpMul * (1 + (data.enemies.hpGrowthPer100m * distance) / 100);
}

/** いまの距離での、群れが出る間隔（秒）と1つの群れの数の上限 */
export function spawnRate(data: GameData, distance: number): { interval: number; clusterMax: number } {
  const sp = data.enemies.spawn;
  const k = distance / 100;
  return {
    interval: Math.max(sp.intervalMin, sp.interval / (1 + sp.intervalShrinkPer100m * k)),
    clusterMax: sp.clusterMax + Math.floor(sp.clusterGrowPer100m * k),
  };
}

function spawnCluster(data: GameData, state: RunState, rng: Rng): void {
  const e = data.enemies;
  const sp = e.spawn;
  const half = e.road.halfWidth - e.radius;
  const { clusterMax } = spawnRate(data, state.distance);
  const n = rng.int(sp.clusterMin, clusterMax);
  const pool = e.kinds.filter((k) => k.minDistance <= state.distance);
  const kindId = weightedPick(rng, Object.fromEntries(pool.map((k) => [k.id, k.weight])));
  const kind = pool.find((k) => k.id === kindId)!;
  const cx = rng.range(-half, half);
  const cy = state.distance + sp.ahead;
  for (let i = 0; i < n && state.enemies.length < sp.maxAlive; i++) {
    const hp = enemyHp(data, kind.hpMul, state.distance);
    state.enemies.push({
      uid: state.nextUid++,
      kind: kind.id,
      name: kind.name,
      glyph: kind.glyph,
      color: kind.color,
      boss: false,
      x: Math.max(-half, Math.min(half, cx + rng.range(-sp.clusterSpread, sp.clusterSpread))),
      y: cy + rng.range(0, sp.clusterSpread * 1.5),
      radius: e.radius,
      speed: e.base.speed * kind.speedMul,
      hp,
      maxHp: hp,
      bite: 0,
    });
  }
}

/** at m のボスを作る（100m:1体目、200m:2体目…。一巡したら強くなって繰り返す） */
export function makeBoss(data: GameData, at: number, y: number, uid: number): Enemy {
  const e = data.enemies;
  const index = Math.max(0, Math.round(at / e.bossEvery) - 1);
  const def = e.bosses[index % e.bosses.length];
  const hp = def.hp * (1 + e.bossHpGrowthPer100m * index);
  return {
    uid,
    kind: def.id,
    name: def.name,
    glyph: def.glyph,
    color: def.color,
    boss: true,
    x: 0,
    y,
    radius: e.bossRadius,
    speed: def.speed,
    hp,
    maxHp: hp,
    bite: 0,
  };
}

// ---------- 1コマすすめる ----------

/** dt 秒すすめる。状態は書きかえる。起きたことを返す */
export function step(state: RunState, dt: number, data: GameData, potLv: Levels, rng: Rng): RunEvent[] {
  const ev: RunEvent[] = [];
  if (state.dead) return ev;
  const s: SquadStats = squadStats(data, potLv);
  const q = data.squad;

  // 1. 左右に動く（道からはみ出さない）
  const lim = squadLimit(data, state.count);
  const target = Math.max(-lim, Math.min(lim, state.targetX));
  const dx = target - state.squadX;
  state.squadX += Math.sign(dx) * Math.min(Math.abs(dx), q.moveSpeed * dt);
  state.squadX = Math.max(-lim, Math.min(lim, state.squadX));

  // 2. 奥へ進む（ボスがいる間は止まる）
  if (state.bossUid === null) state.distance += q.advanceSpeed * dt;

  // 3. 門をくぐる（部隊の中心がいる側の門が効く）
  for (const g of state.gates) {
    if (g.passed || g.y > state.distance) continue;
    g.passed = true;
    const side = state.squadX < 0 ? g.left : g.right;
    const before = state.count;
    state.count = Math.max(0, Math.min(q.maxCount, applyGate(state.count, side)));
    ev.push({ type: 'gatePassed', side, before, after: state.count });
    if (side.op === 'weapon') {
      if (!isUnlocked(side)) ev.push({ type: 'weaponLocked' });
      else if (side.value > state.weapon) {
        state.weapon = side.value;
        ev.push({ type: 'weaponChange', weapon: state.weapon });
      }
    }
  }
  if (state.count <= 0) return die(state, ev);

  // 4. 群れ・門・仁王像・ボスを出す
  const ahead = data.enemies.spawn.ahead;
  const nearBoss = (y: number): boolean => Math.abs(y - state.nextBossAt) < 8;
  if (state.bossUid === null && state.distance >= state.nextBossAt - data.enemies.bossAhead) {
    const boss = makeBoss(data, state.nextBossAt, state.distance + data.enemies.bossAhead, state.nextUid++);
    state.enemies.push(boss);
    state.bossUid = boss.uid;
    ev.push({ type: 'bossAppear', enemy: boss });
  }
  while (state.nextGateAt - state.distance <= ahead) {
    if (!nearBoss(state.nextGateAt)) state.gates.push(rollGatePair(data, rng, state.nextGateAt, state.nextUid++, state.weapon));
    state.nextGateAt += data.gates.every;
  }
  while (state.nextStatueAt - state.distance <= ahead) {
    if (!nearBoss(state.nextStatueAt)) {
      state.statues.push({ uid: state.nextUid++, y: state.nextStatueAt, side: rng.chance(0.5) ? -1 : 1, hits: 0, awake: false, cooldown: 0 });
    }
    state.nextStatueAt += data.statues.every;
  }
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) {
    state.spawnTimer += spawnRate(data, state.distance).interval;
    if (state.bossUid === null) spawnCluster(data, state, rng);
  }

  // 5. 妖怪が迫る（少しずつ部隊の方へ寄ってくる）
  for (const e of state.enemies) {
    e.y -= e.speed * dt;
    const toward = state.squadX - e.x;
    e.x += Math.sign(toward) * Math.min(Math.abs(toward), e.speed * 0.35 * dt);
  }

  // 6. 侍に触れた妖怪は相打ち。ボスは触れている侍を少しずつ倒す
  let mem = members(data, state);
  for (const e of state.enemies) {
    if (e.hp <= 0) continue;
    const r = e.radius + q.radius;
    const i = mem.findIndex((m) => (m.x - e.x) ** 2 + (m.y - e.y) ** 2 <= r * r);
    if (i < 0) continue;
    if (e.boss) {
      e.bite -= dt;
      if (e.bite > 0) continue;
      e.bite = 0.25;
    } else {
      e.hp = 0;
      state.kills -= 1; // 相打ちは「倒した数」に数えない（下の片づけで +1 されるため）
    }
    ev.push({ type: 'memberLost', x: mem[i].x, y: mem[i].y });
    state.count -= 1;
    mem = members(data, state);
    if (state.count <= 0) return die(state, ev);
  }

  // 7. 撃つ（全員、まっすぐ奥へ）
  const w = data.weapons.weapons[state.weapon];
  const ws = weaponStats(data, s, state.weapon);
  state.cooldown -= dt;
  if (state.cooldown <= 0) {
    state.cooldown += ws.interval;
    for (const m of mem) {
      if (state.bullets.length >= q.maxBullets) break;
      state.bullets.push({
        uid: state.nextUid++,
        weapon: state.weapon,
        x: m.x,
        y: m.y + q.radius,
        maxY: state.distance + q.range,
        damage: ws.damage,
        pierceLeft: w.pierce,
        splash: w.splash,
        hit: [],
      });
    }
  }

  // 8. 目覚めた仁王像が、近くの妖怪を撃つ
  for (const st of state.statues) {
    if (!st.awake) continue;
    st.cooldown -= dt;
    if (st.cooldown > 0) continue;
    const sx = st.side * data.statues.x;
    let best: Enemy | null = null;
    let bestD = data.statues.range ** 2;
    for (const e of state.enemies) {
      if (e.hp <= 0 || e.y < state.distance - 1) continue;
      const d = (e.x - sx) ** 2 + (e.y - st.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) continue;
    st.cooldown = data.statues.attackInterval;
    best.hp -= s.statueAtk;
    ev.push({ type: 'statueShot', statue: st, target: best });
  }

  // 9. 弾が飛ぶ。通り道で手前のものから当たる。
  //    門・仁王像に当たると消える。妖怪は貫通の数だけ貫ける。大筒は当たった所のまわりにも効く
  const gateH = data.gates.height / 2;
  const stW = data.statues.width / 2;
  for (const b of state.bullets) {
    const y0 = b.y;
    const y1 = b.y + w.bulletSpeed * dt;
    b.y = y1;
    type Hit = { y: number; apply: () => boolean }; // apply が true を返したら弾は消える
    const hits: Hit[] = [];
    for (const e of state.enemies) {
      if (e.hp <= 0 || b.hit.includes(e.uid) || Math.abs(e.x - b.x) > e.radius + 0.08) continue;
      const ey = e.y - e.radius;
      if (ey >= y0 - e.radius * 2 && ey <= y1) {
        hits.push({
          y: ey,
          apply: () => {
            if (e.hp <= 0) return false;
            b.hit.push(e.uid);
            e.hp -= b.damage;
            if (b.splash > 0) {
              for (const o of state.enemies) {
                if (o === e || o.hp <= 0) continue;
                if ((o.x - e.x) ** 2 + (o.y - e.y) ** 2 <= b.splash ** 2) o.hp -= b.damage * 0.6;
              }
            }
            b.pierceLeft -= 1;
            return b.pierceLeft < 0;
          },
        });
      }
    }
    for (const g of state.gates) {
      if (g.passed) continue;
      const gy = g.y - gateH;
      if (gy >= y0 && gy <= y1) {
        const side = b.x < 0 ? g.left : g.right;
        hits.push({
          y: gy,
          apply: () => {
            const was = isUnlocked(side);
            hitGate(data, side);
            if (!was && isUnlocked(side)) ev.push({ type: 'gateUnlocked', side });
            return true;
          },
        });
      }
    }
    for (const st of state.statues) {
      if (st.awake || Math.abs(b.x - st.side * data.statues.x) > stW) continue;
      const sy = st.y - stW;
      if (sy >= y0 && sy <= y1) {
        hits.push({
          y: sy,
          apply: () => {
            st.hits += 1;
            if (!st.awake && st.hits >= data.statues.hitsToWake) {
              st.awake = true;
              ev.push({ type: 'statueWake', statue: st });
            }
            return true;
          },
        });
      }
    }
    hits.sort((a, c) => a.y - c.y);
    for (const h of hits) {
      if (h.apply()) {
        b.y = Infinity; // 消えた弾
        break;
      }
    }
  }
  state.bullets = state.bullets.filter((b) => b.y <= b.maxY);

  // 10. 倒れた妖怪・通り過ぎたものを片づける
  for (const e of state.enemies) {
    if (e.hp > 0) continue;
    state.kills += 1;
    ev.push({ type: 'kill', enemy: e });
    if (e.boss) {
      state.bossKills += 1;
      state.bossUid = null;
      state.nextBossAt += data.enemies.bossEvery;
      ev.push({ type: 'bossKill', enemy: e });
    }
  }
  const behind = state.distance - 4;
  state.enemies = state.enemies.filter((e) => e.hp > 0 && e.y > behind);
  state.gates = state.gates.filter((g) => g.y > behind);
  state.statues = state.statues.filter((st) => st.y > behind - 4);
  return ev;
}

function die(state: RunState, ev: RunEvent[]): RunEvent[] {
  state.count = 0;
  state.dead = true;
  ev.push({ type: 'dead' });
  return ev;
}
