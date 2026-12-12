import { weightedPick, type Rng } from './rng';
import { levelCost } from './cost';
import { heroStats, type HeroStats } from './stats';
import type { Buffs, GameData, GateOption, Levels } from './types';

/** 道中の敵 */
export interface Enemy {
  id: string;
  name: string;
  glyph: string;
  color: string;
  boss: boolean;
  /** 出てくる位置（m） */
  at: number;
  hp: number;
  maxHp: number;
  atk: number;
  interval: number;
  coin: number;
  /** 次の攻撃までの秒 */
  cooldown: number;
}

/** 1回の旅（倒れるまで）。倒れたら新しく作り直して 0m から */
export interface RunState {
  distance: number;
  hp: number;
  coins: number;
  runLv: Levels;
  enemy: Enemy | null;
  nextSpawnAt: number;
  nextBossAt: number;
  heroCooldown: number;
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
  | { type: 'heroHit'; damage: number; crit: boolean }
  | { type: 'enemyHit'; damage: number }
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
    enemy: null,
    nextSpawnAt: data.enemies.firstSpawnAt,
    nextBossAt: data.enemies.bossEvery,
    heroCooldown: 0,
    kills: 0,
    bossKills: 0,
    dead: false,
    gate: null,
    nextGateAt: data.gates.firstAt,
    buffs: {},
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
  return opt;
}

/** 距離 at の敵の強さの倍率 */
export function growth(rate: number, at: number): number {
  return Math.pow(1 + rate, at / 10);
}

export function makeEnemy(data: GameData, rng: Rng, at: number, boss: boolean): Enemy {
  const e = data.enemies;
  let def: { id: string; name: string; glyph: string; color: string; hpMul: number; atkMul: number; interval: number; coinMul: number };
  if (boss) {
    const idx = Math.floor(at / e.bossEvery - 1) % e.bosses.length;
    def = e.bosses[idx];
  } else {
    const pool = e.enemies.filter((d) => d.minDistance <= at);
    const id = weightedPick(rng, Object.fromEntries(pool.map((d) => [d.id, d.weight])));
    def = pool.find((d) => d.id === id)!;
  }
  const hp = Math.round(e.base.hp * def.hpMul * growth(e.growthPer10m.hp, at));
  return {
    id: def.id,
    name: def.name,
    glyph: def.glyph,
    color: def.color,
    boss,
    at,
    hp,
    maxHp: hp,
    atk: Math.max(1, Math.round(e.base.atk * def.atkMul * growth(e.growthPer10m.atk, at))),
    interval: def.interval,
    coin: Math.max(1, Math.round(e.base.coin * def.coinMul * growth(e.growthPer10m.coin, at))),
    cooldown: def.interval * 0.5,
  };
}

/**
 * dt 秒すすめる。主人公は右へ歩き、敵の位置に着いたら止まって斬り合う。
 * 状態は書きかえる。起きたことを返す。
 */
export function step(state: RunState, dt: number, data: GameData, potLv: Levels, rng: Rng): RunEvent[] {
  const ev: RunEvent[] = [];
  if (state.dead) return ev;
  const s = heroStats(data, state.runLv, potLv, state.buffs);
  state.hp = Math.min(s.maxHp, state.hp + s.regen * dt);

  // 門の前：選ぶまで止まる。放っておいても止まらないよう、一定時間で最初の門を自動で選ぶ
  if (state.gate) {
    state.gate.waited += dt;
    if (state.gate.waited >= data.gates.autoPickSeconds) {
      const option = chooseGate(data, state, potLv, 0);
      if (option) ev.push({ type: 'gateChosen', option, auto: true });
    }
    return ev;
  }

  if (!state.enemy) {
    state.distance += s.walkSpeed * dt;
    // 敵より手前に門があれば、先に門で止まる
    if (state.distance >= state.nextGateAt && state.nextGateAt <= Math.min(state.nextSpawnAt, state.nextBossAt)) {
      state.distance = state.nextGateAt;
      state.gate = { at: state.nextGateAt, options: rollGateOptions(data, rng), waited: 0 };
      ev.push({ type: 'gate', options: state.gate.options });
      return ev;
    }
    // ボスの位置を先に置く（雑魚とボスが重なったらボスを優先）
    if (state.distance >= state.nextSpawnAt || state.distance >= state.nextBossAt) {
      const boss = state.nextBossAt <= state.nextSpawnAt + 1e-9 || state.distance >= state.nextBossAt;
      const at = boss ? state.nextBossAt : state.nextSpawnAt;
      state.distance = Math.min(state.distance, at);
      state.enemy = makeEnemy(data, rng, at, boss);
      if (boss) state.nextBossAt += data.enemies.bossEvery;
      state.nextSpawnAt = at + rng.range(data.enemies.spawnGap.min, data.enemies.spawnGap.max);
      if (state.nextSpawnAt >= state.nextBossAt) state.nextSpawnAt = state.nextBossAt;
      state.heroCooldown = Math.min(state.heroCooldown, s.attackInterval * 0.3);
      ev.push({ type: 'spawn', enemy: state.enemy });
    }
    return ev;
  }

  const e = state.enemy;
  state.heroCooldown -= dt;
  while (state.heroCooldown <= 0 && e.hp > 0) {
    state.heroCooldown += s.attackInterval;
    const crit = rng.chance(s.critRate);
    const dmg = Math.round(s.atk * (crit ? s.critMultiplier : 1));
    e.hp -= dmg;
    ev.push({ type: 'heroHit', damage: dmg, crit });
  }
  if (e.hp <= 0) {
    const coin = Math.round(e.coin * s.coinMul);
    state.coins += coin;
    state.kills += 1;
    if (e.boss) state.bossKills += 1;
    state.enemy = null;
    state.heroCooldown = Math.max(state.heroCooldown, 0);
    ev.push({ type: 'kill', enemy: e, coin });
    return ev;
  }
  e.cooldown -= dt;
  while (e.cooldown <= 0) {
    e.cooldown += e.interval;
    state.hp -= e.atk;
    ev.push({ type: 'enemyHit', damage: e.atk });
  }
  if (state.hp <= 0) {
    state.hp = 0;
    state.dead = true;
    ev.push({ type: 'dead' });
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
