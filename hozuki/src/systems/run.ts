import { weightedPick, type Rng } from './rng';
import { levelCost } from './cost';
import { heroStats, type HeroStats } from './stats';
import type { Buffs, GameData, GateOption, Levels } from './types';

/**
 * 道中のしくみ（横から見た1本の道）
 * - 主人公は右へ歩く。妖怪の群れは右から迫ってくる
 * - 主人公は射程内のいちばん近い妖怪へ手裏剣を投げる（本数・貫通は門で増える）
 * - 妖怪が主人公に触れると、その場で殴ってくる。触れている間は主人公も進めない
 * 位置はすべて道の上の距離（m）で持つ。描画の上下の位置（lane）は見た目だけに使う
 */

export interface Enemy {
  uid: number;
  id: string;
  name: string;
  glyph: string;
  color: string;
  boss: boolean;
  /** 道の上の位置（m） */
  pos: number;
  /** 見た目の上下の位置（-1〜1）。ロジックには使わない */
  lane: number;
  speed: number;
  hp: number;
  maxHp: number;
  atk: number;
  interval: number;
  coin: number;
  /** 次の攻撃までの秒 */
  cooldown: number;
}

export interface Projectile {
  uid: number;
  /** 道の上の位置（m） */
  pos: number;
  /** 投げた位置（描画用） */
  from: number;
  /** 狙った妖怪（描画で上下の位置を合わせるため） */
  targetUid: number;
  damage: number;
  crit: boolean;
  /** あと何体貫けるか */
  pierceLeft: number;
  hit: number[];
  /** ここまで飛んだら消える（m） */
  maxPos: number;
}

export interface RunState {
  distance: number;
  hp: number;
  coins: number;
  runLv: Levels;
  enemies: Enemy[];
  projectiles: Projectile[];
  nextUid: number;
  spawnTimer: number;
  heroCooldown: number;
  nextBossAt: number;
  /** いま出ているボス（倒すまで nextBossAt から先へ進めない） */
  bossUid: number | null;
  kills: number;
  bossKills: number;
  dead: boolean;
  /** 鳥居の門の前で選んでいる途中なら、その選択肢 */
  gate: { at: number; options: GateOption[]; waited: number } | null;
  nextGateAt: number;
  /** 選んだ門の効果の合計 */
  buffs: Buffs;
}

export type RunEvent =
  | { type: 'spawn'; enemy: Enemy }
  | { type: 'throw'; projectile: Projectile }
  | { type: 'hit'; enemy: Enemy; damage: number; crit: boolean }
  | { type: 'enemyHit'; enemy: Enemy; damage: number }
  | { type: 'kill'; enemy: Enemy; coin: number }
  | { type: 'gate'; options: GateOption[] }
  | { type: 'gateChosen'; option: GateOption; auto: boolean }
  | { type: 'dead' };

export function newRun(data: GameData, potLv: Levels): RunState {
  const s = heroStats(data, {}, potLv);
  return {
    distance: 0,
    hp: s.maxHp,
    coins: 0,
    runLv: {},
    enemies: [],
    projectiles: [],
    nextUid: 1,
    spawnTimer: data.enemies.spawn.firstDelay,
    heroCooldown: 0,
    nextBossAt: data.enemies.bossEvery,
    bossUid: null,
    kills: 0,
    bossKills: 0,
    dead: false,
    gate: null,
    nextGateAt: data.gates.firstAt,
    buffs: {},
  };
}

/** 距離 at の敵の強さの倍率 */
export function growth(rate: number, at: number): number {
  return Math.pow(1 + rate, at / 10);
}

/** 妖怪を1体作る。強さは「いまの距離」で決まる */
export function makeEnemy(data: GameData, rng: Rng, distance: number, pos: number, boss: boolean, uid = 0): Enemy {
  const e = data.enemies;
  let def: (typeof e.enemies)[number] | (typeof e.bosses)[number];
  if (boss) {
    const idx = Math.max(0, Math.round(distance / e.bossEvery) - 1) % e.bosses.length;
    def = e.bosses[idx];
  } else {
    const pool = e.enemies.filter((d) => d.minDistance <= distance);
    const id = weightedPick(rng, Object.fromEntries(pool.map((d) => [d.id, d.weight])));
    def = pool.find((d) => d.id === id)!;
  }
  const hp = Math.round(e.base.hp * def.hpMul * growth(e.growthPer10m.hp, distance));
  return {
    uid,
    id: def.id,
    name: def.name,
    glyph: def.glyph,
    color: def.color,
    boss,
    pos,
    lane: boss ? 0 : rng.range(-1, 1),
    speed: def.speed,
    hp,
    maxHp: hp,
    atk: Math.max(1, Math.round(e.base.atk * def.atkMul * growth(e.growthPer10m.atk, distance))),
    interval: def.interval,
    coin: Math.max(1, Math.round(e.base.coin * def.coinMul * growth(e.growthPer10m.coin, distance))),
    cooldown: def.interval * 0.5,
  };
}

/** いまの距離での、群れが出る間隔（秒）と1回の数の上限 */
export function spawnRate(data: GameData, distance: number): { interval: number; groupMax: number } {
  const sp = data.enemies.spawn;
  const k = distance / 100;
  return {
    interval: Math.max(sp.intervalMin, sp.interval / (1 + sp.intervalShrinkPer100m * k)),
    groupMax: sp.groupMax + Math.floor(sp.groupGrowPer100m * k),
  };
}

/** 門の選択肢を重みつきで、重ならないように選ぶ */
export function rollGateOptions(data: GameData, rng: Rng): GateOption[] {
  const pool = [...data.gates.options];
  const out: GateOption[] = [];
  while (out.length < data.gates.choices && pool.length > 0) {
    const id = weightedPick(rng, Object.fromEntries(pool.map((o) => [o.id, o.weight])));
    const i = pool.findIndex((o) => o.id === id);
    out.push(pool[i]);
    pool.splice(i, 1);
  }
  return out;
}

/** 門を1つ選ぶ。回復の門はその場で回復、ほかはその旅のあいだ効果が続く */
export function chooseGate(data: GameData, state: RunState, potLv: Levels, index: number): GateOption | null {
  const g = state.gate;
  if (!g || state.dead) return null;
  const opt = g.options[index];
  if (!opt) return null;
  const before = heroStats(data, state.runLv, potLv, state.buffs);
  if (opt.stat === 'healPct') {
    state.hp = Math.min(before.maxHp, state.hp + (before.maxHp * opt.value) / 100);
  } else {
    state.buffs = { ...state.buffs, [opt.stat]: (state.buffs[opt.stat] ?? 0) + opt.value };
    const after = heroStats(data, state.runLv, potLv, state.buffs);
    state.hp += Math.max(0, after.maxHp - before.maxHp);
  }
  state.gate = null;
  state.nextGateAt += data.gates.every;
  // ボスの位置と重なる門は飛ばす
  if (state.nextGateAt % data.enemies.bossEvery === 0) state.nextGateAt += data.gates.every;
  return opt;
}

function spawnGroup(data: GameData, state: RunState, rng: Rng, ev: RunEvent[]): void {
  const sp = data.enemies.spawn;
  const { groupMax } = spawnRate(data, state.distance);
  const n = rng.int(sp.groupMin, groupMax);
  for (let i = 0; i < n && state.enemies.length < sp.maxAlive; i++) {
    const pos = state.distance + sp.ahead + rng.range(0, sp.aheadJitter) + i * 0.6;
    const e = makeEnemy(data, rng, state.distance, pos, false, state.nextUid++);
    state.enemies.push(e);
    ev.push({ type: 'spawn', enemy: e });
  }
}

function spawnBoss(data: GameData, state: RunState, rng: Rng, ev: RunEvent[]): void {
  const e = makeEnemy(data, rng, state.nextBossAt, state.nextBossAt + 1, true, state.nextUid++);
  state.bossUid = e.uid;
  state.enemies.push(e);
  ev.push({ type: 'spawn', enemy: e });
}

function damage(state: RunState, e: Enemy, dmg: number, crit: boolean, s: HeroStats, ev: RunEvent[]): void {
  e.hp -= dmg;
  ev.push({ type: 'hit', enemy: e, damage: dmg, crit });
  if (e.hp > 0) return;
  const coin = Math.round(e.coin * s.coinMul);
  state.coins += coin;
  state.kills += 1;
  if (e.boss) {
    state.bossKills += 1;
    state.bossUid = null; // 次のボスの位置は、片づけのときに進める（step の 6.）
  }
  ev.push({ type: 'kill', enemy: e, coin });
}

/**
 * dt 秒すすめる。状態は書きかえる。起きたことを返す。
 */
export function step(state: RunState, dt: number, data: GameData, potLv: Levels, rng: Rng): RunEvent[] {
  const ev: RunEvent[] = [];
  if (state.dead) return ev;
  const s = heroStats(data, state.runLv, potLv, state.buffs);
  const contact = data.enemies.contactRange;
  state.hp = Math.min(s.maxHp, state.hp + s.regen * dt);

  // 門の前：選ぶまで世界が止まる。放っておいても止まらないよう、一定時間で最初の門を自動で選ぶ
  if (state.gate) {
    state.gate.waited += dt;
    if (state.gate.waited >= data.gates.autoPickSeconds) {
      const option = chooseGate(data, state, potLv, 0);
      if (option) ev.push({ type: 'gateChosen', option, auto: true });
    }
    return ev;
  }

  // 1. 歩く（妖怪に触れている間は進めない。ボスがいる間はボスの位置より先へ進めない）
  const blocked = state.enemies.some((e) => e.pos - state.distance <= contact);
  if (!blocked) {
    let next = state.distance + s.walkSpeed * dt;
    if (state.bossUid !== null) next = Math.min(next, state.nextBossAt);
    // 門は、まわりに妖怪がいないときだけ開く（群れの途中で止めない）
    if (next >= state.nextGateAt && state.bossUid === null) {
      next = state.nextGateAt;
      if (state.enemies.length === 0) {
        state.distance = next;
        state.gate = { at: next, options: rollGateOptions(data, rng), waited: 0 };
        state.projectiles = [];
        ev.push({ type: 'gate', options: state.gate.options });
        return ev;
      }
    }
    state.distance = next;
  }

  // 2. 群れとボスを出す
  if (state.bossUid === null && state.distance >= state.nextBossAt - data.enemies.bossSpawnLead) {
    spawnBoss(data, state, rng, ev);
  }
  // 門の手前では新しい群れを出さない（門を開けるため）
  const nearGate = state.nextGateAt - state.distance < data.enemies.spawn.ahead;
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) {
    state.spawnTimer += spawnRate(data, state.distance).interval;
    if (state.bossUid === null && !nearGate) spawnGroup(data, state, rng, ev);
  }

  // 3. 妖怪が迫る・殴る
  for (const e of state.enemies) {
    const gap = e.pos - state.distance;
    if (gap > contact) {
      e.pos = Math.max(state.distance + contact * 0.8, e.pos - e.speed * dt);
      continue;
    }
    e.cooldown -= dt;
    while (e.cooldown <= 0) {
      e.cooldown += e.interval;
      state.hp -= e.atk;
      ev.push({ type: 'enemyHit', enemy: e, damage: e.atk });
    }
  }
  if (state.hp <= 0) {
    state.hp = 0;
    state.dead = true;
    ev.push({ type: 'dead' });
    return ev;
  }

  // 4. 手裏剣を投げる（射程内の近い妖怪から、本数ぶん別々に狙う）
  state.heroCooldown -= dt;
  if (state.heroCooldown <= 0) {
    const targets = state.enemies
      .filter((e) => e.hp > 0 && e.pos - state.distance <= s.range)
      .sort((a, b) => a.pos - b.pos);
    if (targets.length === 0) {
      state.heroCooldown = 0;
    } else {
      state.heroCooldown += s.attackInterval;
      for (let i = 0; i < s.projectiles; i++) {
        const t = targets[i % targets.length];
        const crit = rng.chance(s.critRate);
        const p: Projectile = {
          uid: state.nextUid++,
          pos: state.distance,
          from: state.distance,
          targetUid: t.uid,
          damage: Math.round(s.atk * (crit ? s.critMultiplier : 1)),
          crit,
          pierceLeft: s.pierce,
          hit: [],
          maxPos: state.distance + s.range + 1,
        };
        state.projectiles.push(p);
        ev.push({ type: 'throw', projectile: p });
      }
    }
  }

  // 5. 手裏剣が飛ぶ・当たる（通り過ぎた妖怪に当たる。貫通があれば次の妖怪へ）
  for (const p of state.projectiles) {
    const before = p.pos;
    p.pos += s.projectileSpeed * dt;
    const passed = state.enemies
      .filter((e) => e.hp > 0 && !p.hit.includes(e.uid) && e.pos <= p.pos && e.pos >= before - contact)
      .sort((a, b) => a.pos - b.pos);
    for (const e of passed) {
      if (p.pierceLeft < 0) break;
      p.hit.push(e.uid);
      damage(state, e, p.damage, p.crit, s, ev);
      p.pierceLeft -= 1;
    }
  }
  state.projectiles = state.projectiles.filter((p) => p.pierceLeft >= 0 && p.pos < p.maxPos);

  // 6. 倒れた妖怪を片づける。ボスを倒したら次のボスの位置へ
  const bossDead = state.enemies.some((e) => e.boss && e.hp <= 0);
  state.enemies = state.enemies.filter((e) => e.hp > 0);
  if (bossDead) {
    state.nextBossAt += data.enemies.bossEvery;
    if (state.nextGateAt % data.enemies.bossEvery === 0) state.nextGateAt += data.gates.every;
  }
  return ev;
}

export function upgradeCost(data: GameData, state: RunState, id: string): number {
  const def = data.upgrades.upgrades.find((u) => u.id === id);
  if (!def) throw new Error(`unknown upgrade: ${id}`);
  return levelCost(def.baseCost, def.costGrowth, state.runLv[id] ?? 0);
}

/** 小判で道中の強化を買う。買えたら true。体力を上げたら増えた分だけ回復する */
export function buyUpgrade(data: GameData, state: RunState, potLv: Levels, id: string): boolean {
  if (state.dead) return false;
  const cost = upgradeCost(data, state, id);
  if (state.coins < cost) return false;
  const before: HeroStats = heroStats(data, state.runLv, potLv, state.buffs);
  state.coins -= cost;
  state.runLv = { ...state.runLv, [id]: (state.runLv[id] ?? 0) + 1 };
  const after = heroStats(data, state.runLv, potLv, state.buffs);
  state.hp += Math.max(0, after.maxHp - before.maxHp);
  return true;
}
