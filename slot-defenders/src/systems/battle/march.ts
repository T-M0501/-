// 行軍：前へ進み続ける戦場（docs/march-spec.md）。Phaserに依存しない。
// 位置（pos）は前方が＋の px。表示（FieldView・BattleView）は今までの戦闘と同じく
// Fighter.y = field.baseY - pos で受け取る（y が小さいほど前）。
import type { Rng } from '../rng';
import {
  BOSS_SEVEN,
  JAMMED,
  rollBossReels,
  type BattleEvent,
  type BossDef,
  type BossType,
  type CombatStats,
  type EnemyDef,
  type Fighter,
  type Side,
  type SkillConfig,
  type UnitDef,
} from './battle';

export interface MarchConfig {
  /** 1m が何 px か */
  pxPerMeter: number;
  field: { laneLeft: number; laneRight: number; baseY: number };
  /** 中継の釜：ユニットが出てくる位置。敵に壊されると敗北。gapPx は動かしたときの前線からの距離 */
  relay: { hp: number; gapPx: number; /** オートが釜を進める、前線との差（px） */ autoGapPx: number; repairPerJunk: number; moveCost: { base: number; growthPer100m: number } };
  maxUnits: number;
  unitAggroRange: number;
  minSpacing: number;
  enemies: {
    /** 前線のどれだけ先に、敵の群れを置くか */
    spawnAheadPx: number;
    /** 群れを置く間隔（m） */
    groupEveryM: number;
    /** 最初の群れまでの距離（m）。無ければ groupEveryM */
    firstGroupM?: number;
    /** 1体が起きたとき、いっしょに起きる仲間の範囲（px） */
    wakeRadiusPx?: number;
    groupBase: number;
    /** 100m ごとに群れが何体ふえるか */
    groupPer100m: number;
    groupMax: number;
    /** 同時にいる敵の上限（スマホの重さ） */
    maxAlive: number;
    hpGrowthPer100m: number;
    atkGrowthPer100m: number;
    coinGrowthPer100m: number;
    /** enemies.json の fromFloor を何 m として数えるか */
    mPerFloor: number;
  };
  boss: { midEveryM: number; bigEveryM: number; aheadPx: number; maxJams: number };
  tierMultiplier: number[];
  proto?: { regenPerSec: number; auraAtk: number };
  skills?: SkillConfig;
  /** 戦闘の速さ（PlayScene が step に渡す時間に掛ける） */
  speed?: number;
  defeatDelayMs: number;
}

export type MarchState = 'marching' | 'defeated';

/** 距離（m）による敵の強さの倍率 */
export function enemyScale(cfg: MarchConfig, m: number): { hp: number; atk: number; coins: number } {
  const k = Math.max(0, m) / 100;
  const e = cfg.enemies;
  return {
    hp: Math.pow(1 + e.hpGrowthPer100m, k),
    atk: Math.pow(1 + e.atkGrowthPer100m, k),
    coins: Math.pow(1 + e.coinGrowthPer100m, k),
  };
}

/** その位置（m）に置く群れの数 */
export function groupSizeAt(cfg: MarchConfig, m: number): number {
  const e = cfg.enemies;
  return Math.max(1, Math.min(e.groupMax, e.groupBase + Math.floor((Math.max(0, m) / 100) * e.groupPer100m)));
}

/** m より先で、最初のボスの位置と種類（大ボスが優先） */
export function nextBossAt(cfg: MarchConfig, m: number): { m: number; type: BossType } {
  const { midEveryM, bigEveryM } = cfg.boss;
  const mid = Math.floor(m / midEveryM + 1) * midEveryM;
  const big = Math.floor(m / bigEveryM + 1) * bigEveryM;
  return big <= mid ? { m: big, type: 'big' } : { m: mid, type: 'mid' };
}

/** 中継の釜を動かす値段（深いほど高い） */
export function relayMoveCost(cfg: MarchConfig, m: number): number {
  const c = cfg.relay.moveCost;
  return Math.max(1, Math.round(c.base * Math.pow(1 + c.growthPer100m, Math.max(0, m) / 100)));
}

export class March {
  fighters: Fighter[] = [];
  state: MarchState = 'marching';
  /** 中継の釜の位置（px）と体力 */
  relayPos = 0;
  relayHp: number;
  /** 今までに届いた、いちばん前の位置（px） */
  maxFront = 0;
  /** 7の線で味方の攻撃が上がっている残り時間 */
  rallyMs = 0;
  /** 次のボスに取っておく、リールを止める列の数 */
  reservedJams = 0;
  /** 倒したボスの数 */
  midKills = 0;
  bigKills = 0;
  private nextId = 1;
  private nextGroupM: number;
  /** 起きた敵（ユニットか釜に気づいた）。寝ている敵はその場で待つ */
  private awake = new Set<number>();
  /** 次のボス（倒すまで先へ進めない）。出たら gateBossId が入る */
  private gate: { m: number; type: BossType };
  private gateBossId: number | null = null;
  private stateTimer = 0;
  private unitMult: Record<string, number> = {};
  private maxUnitsBonus = 0;
  private relayHpBonus = 0;
  private pending: BattleEvent[] = [];

  constructor(
    private readonly cfg: MarchConfig,
    private readonly units: readonly UnitDef[],
    private readonly enemies: readonly EnemyDef[],
    private readonly bosses: readonly BossDef[],
    private readonly rng: Rng,
    startM = 0,
  ) {
    this.relayHp = cfg.relay.hp;
    const start = Math.max(0, startM) * cfg.pxPerMeter;
    this.relayPos = start;
    this.maxFront = start;
    this.nextGroupM = startM + (cfg.enemies.firstGroupM ?? cfg.enemies.groupEveryM);
    this.gate = nextBossAt(cfg, startM);
  }

  // ---------- 見るためのもの ----------

  get maxRelayHp(): number {
    return this.cfg.relay.hp + this.relayHpBonus;
  }

  get maxUnits(): number {
    return this.cfg.maxUnits + this.maxUnitsBonus;
  }

  get allyCount(): number {
    return this.fighters.filter((f) => f.side === 'ally').length;
  }

  /** 進んだ距離（m。今までに届いたいちばん前） */
  get distance(): number {
    return this.maxFront / this.cfg.pxPerMeter;
  }

  /** 中継の釜の位置（m） */
  get relayM(): number {
    return this.relayPos / this.cfg.pxPerMeter;
  }

  /** 今の前線（いちばん前の味方。いなければ中継の釜） */
  get front(): number {
    let p = -Infinity;
    for (const f of this.fighters) if (f.side === 'ally' && f.hp > 0) p = Math.max(p, this.pos(f));
    return p === -Infinity ? this.relayPos : p;
  }

  /** 次のボスの位置と種類（m） */
  get nextBoss(): { m: number; type: BossType; spawned: boolean } {
    return { ...this.gate, spawned: this.gateBossId !== null };
  }

  get boss(): Fighter | null {
    return this.fighters.find((f) => f.boss && f.hp > 0) ?? null;
  }

  get fighting(): boolean {
    return this.state === 'marching';
  }

  /** 中継の釜を動かしたら行く位置（px）。今より前に行けなければ null */
  relayTarget(): number | null {
    const target = Math.min(this.front, this.gate.m * this.cfg.pxPerMeter) - this.cfg.relay.gapPx;
    return target > this.relayPos + this.cfg.pxPerMeter ? target : null;
  }

  /** Fighter の y を、前方が＋の位置にする */
  pos(f: { y: number }): number {
    return this.cfg.field.baseY - f.y;
  }

  private yOf(pos: number): number {
    return this.cfg.field.baseY - pos;
  }

  // ---------- 操作 ----------

  setModifiers(m: { unitMult: Record<string, number>; maxUnitsBonus: number; baseHpBonus: number }): void {
    for (const f of this.fighters) {
      if (f.side !== 'ally') continue;
      const ratio = (m.unitMult[f.kind] ?? 1) / (this.unitMult[f.kind] ?? 1);
      if (ratio === 1) continue;
      f.hp *= ratio;
      f.maxHp *= ratio;
      f.atk *= ratio;
    }
    const gained = m.baseHpBonus - this.relayHpBonus;
    this.unitMult = { ...m.unitMult };
    this.maxUnitsBonus = m.maxUnitsBonus;
    this.relayHpBonus = m.baseHpBonus;
    if (gained > 0 && this.state !== 'defeated') this.relayHp += gained;
    this.relayHp = Math.min(this.relayHp, this.maxRelayHp);
  }

  /** ユニットを中継の釜の位置に出す。満員なら null */
  summon(unitId: string, tier: number): Fighter | null {
    if (this.state !== 'marching' || this.allyCount >= this.maxUnits) return null;
    const def = this.units.find((u) => u.id === unitId);
    if (!def) throw new Error(`未定義のユニット: ${unitId}`);
    const m = (this.cfg.tierMultiplier[tier] ?? 1) * (this.unitMult[unitId] ?? 1);
    const f = this.makeFighter('ally', def.id, tier, def, def.hp * m, def.atk * m, this.cfg.unitAggroRange, 0, this.relayPos);
    this.fighters.push(f);
    this.pending.push({ type: 'spawn', fighter: f });
    return f;
  }

  /** 中継の釜を前線の近くへ動かす（値段は PlayScene が払う）。動けたら true */
  moveRelay(): boolean {
    const t = this.relayTarget();
    if (t === null || this.state !== 'marching') return false;
    this.relayPos = t;
    this.pending.push({ type: 'relayMoved', pos: t, m: t / this.cfg.pxPerMeter });
    return true;
  }

  /** ガラクタで中継の釜を直す */
  repair(junk: number): number {
    if (junk <= 0 || this.state !== 'marching') return 0;
    const before = this.relayHp;
    this.relayHp = Math.min(this.maxRelayHp, this.relayHp + this.maxRelayHp * this.cfg.relay.repairPerJunk * junk);
    const healed = this.relayHp - before;
    if (healed > 0) this.pending.push({ type: 'heal', allies: 0, base: healed });
    return healed;
  }

  /** 歯車：ボスのリールを止める。ボスがまだなら、次のボスのために取っておく */
  jamBoss(n: number): number {
    if (n <= 0) return 0;
    const b = this.boss;
    const max = this.cfg.boss.maxJams;
    if (!b?.boss) {
      const before = this.reservedJams;
      this.reservedJams = Math.min(max, this.reservedJams + n);
      return this.reservedJams - before;
    }
    const before = b.boss.jams;
    b.boss.jams = Math.min(max, b.boss.jams + n);
    const added = b.boss.jams - before;
    if (added > 0) this.pending.push({ type: 'bossJam', id: b.id, jams: b.boss.jams });
    return added;
  }

  /** 技：kind の味方の攻撃の合計 × mult × 線の上乗せ × power。いなければ中継の釜から弱く撃つ */
  castSkill(kind: string, lines: number, power = 1): number {
    const sk = this.cfg.skills;
    const def = this.units.find((u) => u.id === kind);
    if (!sk || !def?.skill || this.state !== 'marching') return 0;
    const skill = def.skill;
    const casters = this.fighters.filter((f) => f.side === 'ally' && f.kind === kind && f.hp > 0);
    if (casters.length === 0 && sk.absentMult <= 0) return 0; // その種類がいなければ撃てない
    const sum = casters.reduce((n, f) => n + this.atkOf(f), 0);
    const stacked = sk.casterStack === undefined ? sum : (sum / Math.max(1, casters.length)) * (1 + sk.casterStack * (casters.length - 1));
    const baseAtk = casters.length > 0 ? stacked : def.atk * (this.unitMult[kind] ?? 1) * sk.absentMult;
    const dmg = baseAtk * skill.mult * (1 + sk.linesBonus * Math.max(0, lines - 1)) * power;
    // 前線に近い敵から
    const origin = this.front;
    const foes = this.fighters.filter((f) => f.side === 'enemy' && f.hp > 0);
    foes.sort((a, b) => Math.abs(this.pos(a) - origin) - Math.abs(this.pos(b) - origin));
    let targets: Fighter[];
    if (skill.type === 'all') targets = foes.filter((f) => Math.abs(this.pos(f) - origin) < (sk.allRangePx ?? this.cfg.enemies.spawnAheadPx));
    else if (skill.type === 'area') {
      const c = foes[0];
      const r = skill.radius ?? 100;
      targets = c ? foes.filter((f) => Math.hypot(f.x - c.x, f.y - c.y) <= r) : [];
    } else targets = foes.slice(0, Math.max(1, skill.targets ?? 1));
    const hits = targets.map((f) => {
      f.hp -= dmg;
      if (!f.boss) this.wake(f); // 撃たれた敵は起きる
      if (skill.knock && !f.boss) f.y -= skill.knock;
      return { id: f.id, x: f.x, y: f.y, damage: dmg };
    });
    const mid = (this.cfg.field.laneLeft + this.cfg.field.laneRight) / 2;
    const from = casters.length > 0 ? casters.map((f) => ({ id: f.id, x: f.x, y: f.y })) : [{ id: 0, x: mid, y: this.yOf(this.relayPos) }];
    this.pending.push({ type: 'skill', kind, name: skill.name, from, hits, skillType: skill.type, radius: skill.radius ?? 0 });
    return hits.length;
  }

  /** その種類の技を今撃てるか（戦場にいる、または不在でも撃てる設定） */
  canCast(kind: string): boolean {
    if ((this.cfg.skills?.absentMult ?? 0) > 0) return true;
    return this.fighters.some((f) => f.side === 'ally' && f.kind === kind && f.hp > 0);
  }

  /** 7の線：味方全員の攻撃を上げ、体力を少し戻す */
  rally(count = 1): void {
    const r = this.cfg.skills?.rally;
    if (!r || this.state !== 'marching' || count <= 0) return;
    this.rallyMs = Math.max(this.rallyMs, 0) + r.durationMs * count;
    let healed = 0;
    for (const f of this.fighters) {
      if (f.side !== 'ally') continue;
      f.hp = Math.min(f.maxHp, f.hp + f.maxHp * r.heal * count);
      healed++;
    }
    this.pending.push({ type: 'rally', ms: this.rallyMs, heal: healed });
  }

  // ---------- スロットの演出が起こす事件 ----------

  /** 落雷：近くの敵に最大体力の fraction（ボスは bossFraction）のダメージ */
  strikeEnemies(fraction: number, bossFraction: number): number {
    if (this.state !== 'marching') return 0;
    const near = this.front + this.cfg.enemies.spawnAheadPx;
    const targets: { x: number; y: number }[] = [];
    for (const f of this.fighters) {
      if (f.side !== 'enemy' || f.hp <= 0 || this.pos(f) > near) continue;
      f.hp -= f.maxHp * (f.boss ? bossFraction : fraction);
      targets.push({ x: f.x, y: f.y });
    }
    if (targets.length > 0) this.pending.push({ type: 'strike', targets });
    return targets.length;
  }

  /** 蒸気の恵み：味方と中継の釜を回復 */
  heal(allyFraction: number, baseFraction: number): void {
    if (this.state !== 'marching') return;
    let allies = 0;
    for (const f of this.fighters) {
      if (f.side !== 'ally') continue;
      f.hp = Math.min(f.maxHp, f.hp + f.maxHp * allyFraction);
      allies++;
    }
    const before = this.relayHp;
    this.relayHp = Math.min(this.maxRelayHp, this.relayHp + this.maxRelayHp * baseFraction);
    this.pending.push({ type: 'heal', allies, base: this.relayHp - before });
  }

  /** 定刻警報：前線の先に敵を count 体ふやす */
  reinforceEnemies(count: number): number {
    if (count <= 0 || this.state !== 'marching') return 0;
    const m = Math.min(this.gate.m - 1, (this.front + this.cfg.enemies.spawnAheadPx * 0.7) / this.cfg.pxPerMeter);
    const s = enemyScale(this.cfg, m);
    const pool = this.enemies.filter((d) => (d.fromFloor - 1) * this.cfg.enemies.mPerFloor <= m);
    for (let i = 0; i < count; i++) {
      const def = this.pickWeighted(pool.length > 0 ? pool : this.enemies);
      const f = this.makeFighter('enemy', def.id, 1, def, def.hp * s.hp, def.atk * s.atk, def.aggroRange, Math.round(def.coins * s.coins), m * this.cfg.pxPerMeter + i * 24);
      this.fighters.push(f);
      this.awake.add(f.id); // 押し寄せる敵は最初から起きている
      this.pending.push({ type: 'spawn', fighter: f });
    }
    this.pending.push({ type: 'reinforce', count });
    return count;
  }

  /** 援軍：満員でも1体だけ出す（上限を1つ超えられる） */
  spawnReinforcement(unitId: string, tier: number): Fighter | null {
    if (this.state !== 'marching' || this.allyCount >= this.maxUnits + 1) return null;
    this.maxUnitsBonus++;
    const f = this.summon(unitId, tier);
    this.maxUnitsBonus--;
    return f;
  }

  // ---------- 進行 ----------

  step(dtMs: number): BattleEvent[] {
    const events = this.pending;
    this.pending = [];
    if (this.state === 'defeated') {
      this.stateTimer -= dtMs;
      return events;
    }
    this.placeEnemies(events);
    if (this.rallyMs > 0) this.rallyMs = Math.max(0, this.rallyMs - dtMs);
    for (const f of this.fighters) if (f.hp > 0) this.act(f, dtMs, events);
    this.separate();
    this.removeDead(events);
    // 進んだ距離
    const front = this.front;
    if (front > this.maxFront) {
      const before = Math.floor(this.distance / 100);
      this.maxFront = front;
      const after = Math.floor(this.distance / 100);
      if (after > before) events.push({ type: 'milestone', m: after * 100 });
    }
    if (this.relayHp <= 0) {
      this.relayHp = 0;
      this.state = 'defeated';
      this.stateTimer = this.cfg.defeatDelayMs;
      this.fighters = [];
      events.push({ type: 'defeat', floor: Math.floor(this.distance), bossFailed: this.gateBossId !== null });
    }
    return events.concat(this.drain());
  }

  private drain(): BattleEvent[] {
    const e = this.pending;
    this.pending = [];
    return e;
  }

  /** 前線の先に敵の群れを置く。ボスの手前まで来たらボスを出す */
  private placeEnemies(events: BattleEvent[]): void {
    const ppm = this.cfg.pxPerMeter;
    const front = this.front;
    const e = this.cfg.enemies;
    // ボス
    if (this.gateBossId === null && front + this.cfg.boss.aheadPx >= this.gate.m * ppm) this.spawnBoss(events);
    let alive = this.fighters.filter((f) => f.side === 'enemy').length;
    while (this.nextGroupM < this.gate.m && (front + e.spawnAheadPx) / ppm >= this.nextGroupM && alive < e.maxAlive) {
      const m = this.nextGroupM;
      this.nextGroupM += e.groupEveryM;
      const s = enemyScale(this.cfg, m);
      const n = Math.min(groupSizeAt(this.cfg, m), e.maxAlive - alive);
      const pool = this.enemies.filter((d) => (d.fromFloor - 1) * e.mPerFloor <= m);
      for (let i = 0; i < n; i++) {
        const def = this.pickWeighted(pool.length > 0 ? pool : this.enemies);
        const f = this.makeFighter('enemy', def.id, 1, def, def.hp * s.hp, def.atk * s.atk, def.aggroRange, Math.round(def.coins * s.coins), m * ppm + i * 24);
        this.fighters.push(f);
        events.push({ type: 'spawn', fighter: f });
        alive++;
      }
    }
  }

  private pickWeighted(pool: readonly EnemyDef[]): EnemyDef {
    const total = pool.reduce((n, d) => n + d.weight, 0);
    let r = this.rng.next() * total;
    for (const d of pool) {
      r -= d.weight;
      if (r < 0) return d;
    }
    return pool[pool.length - 1];
  }

  private spawnBoss(events: BattleEvent[]): void {
    const def = this.bosses.find((b) => b.type === this.gate.type);
    if (!def) {
      // ボスが無ければ、そのまま次へ
      this.passGate();
      return;
    }
    const s = enemyScale(this.cfg, this.gate.m);
    const f = this.makeFighter('enemy', def.id, 1, def, def.hp * s.hp, def.atk * s.atk, def.aggroRange, Math.round(def.coins * s.coins), this.gate.m * this.cfg.pxPerMeter);
    f.x = (this.cfg.field.laneLeft + this.cfg.field.laneRight) / 2;
    f.boss = { def, phase: 'wait', timer: def.reel.spinIntervalMs, symbols: [], jams: this.reservedJams };
    this.reservedJams = 0;
    this.gateBossId = f.id;
    this.fighters.push(f);
    events.push({ type: 'spawn', fighter: f });
    events.push({ type: 'bossSpawn', id: f.id, bossType: this.gate.type, name: def.name });
  }

  private passGate(): void {
    this.gateBossId = null;
    this.gate = nextBossAt(this.cfg, this.gate.m);
  }

  private tickBossReel(f: Fighter, dtMs: number, events: BattleEvent[]): void {
    const b = f.boss;
    if (!b) return;
    b.timer -= dtMs;
    if (b.timer > 0) return;
    if (b.phase === 'wait') {
      const jammedIndex = b.jams > 0 ? this.rng.int(0, 2) : -1;
      if (jammedIndex >= 0) b.jams--;
      b.symbols = rollBossReels(b.def, jammedIndex, this.rng).symbols;
      b.phase = 'spinning';
      b.timer = b.def.reel.revealMs;
      events.push({ type: 'bossSpinStart', id: f.id, revealMs: b.def.reel.revealMs });
      return;
    }
    const special = b.symbols.every((x) => x === BOSS_SEVEN);
    events.push({ type: 'bossSpinResult', id: f.id, symbols: b.symbols, special, jammed: b.symbols.includes(JAMMED) });
    if (special) {
      const allyDamage = f.atk * b.def.special.allyDamageMult;
      const baseDamage = f.atk * b.def.special.baseDamageMult;
      for (const o of this.fighters) if (o.side === 'ally') o.hp -= allyDamage;
      this.relayHp -= baseDamage;
      events.push({ type: 'bossSpecial', id: f.id, x: f.x, y: f.y, allyDamage, baseDamage });
    }
    b.phase = 'wait';
    b.timer = b.def.reel.spinIntervalMs;
  }

  private makeFighter(side: Side, kind: string, tier: number, def: CombatStats, hp: number, atk: number, aggro: number, coins: number, pos: number): Fighter {
    const { laneLeft, laneRight } = this.cfg.field;
    return {
      id: this.nextId++,
      side,
      kind,
      tier,
      x: this.rng.range(laneLeft, laneRight),
      y: this.yOf(pos),
      hp,
      maxHp: hp,
      atk,
      range: def.range,
      attackIntervalMs: def.attackIntervalMs,
      cooldown: 0,
      speed: def.speed,
      splash: def.splash,
      aggroRange: aggro,
      coins,
    };
  }

  private nearestFoe(f: Fighter): { foe: Fighter; dist: number } | null {
    let best: Fighter | null = null;
    let bestD = Infinity;
    for (const o of this.fighters) {
      if (o.side === f.side || o.hp <= 0) continue;
      const d = Math.hypot(o.x - f.x, o.y - f.y);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (!best || bestD > f.aggroRange) return null;
    return { foe: best, dist: bestD };
  }

  private act(f: Fighter, dtMs: number, events: BattleEvent[]): void {
    const p = this.cfg.proto;
    const top = this.cfg.tierMultiplier.length - 1;
    if (p && f.side === 'ally' && f.tier >= top) f.hp = Math.min(f.maxHp, f.hp + (f.maxHp * p.regenPerSec * dtMs) / 1000);
    f.cooldown = Math.max(0, f.cooldown - dtMs);
    if (f.boss) this.tickBossReel(f, dtMs, events);
    const step = (f.speed * dtMs) / 1000;
    const target = this.nearestFoe(f);
    if (target && f.side === 'enemy') this.wake(f);
    if (target) {
      if (target.dist <= f.range) {
        if (f.cooldown <= 0) this.attack(f, target.foe, events);
        // 射程の長いユニットは、近づかれたら下がる
        const keep = f.side === 'ally' ? (this.units.find((u) => u.id === f.kind)?.keepAway ?? 0) : 0;
        if (keep > 0 && target.dist < f.range * keep) this.moveTo(f, this.pos(f) - step);
      } else {
        this.moveToward(f, target.foe, Math.min(step, target.dist - f.range * 0.9));
      }
      return;
    }
    if (f.side === 'ally') {
      // 相手がいなければ前へ。ボスの先へは行けない
      const gate = this.gate.m * this.cfg.pxPerMeter - 40;
      this.moveTo(f, Math.min(gate, this.pos(f) + step));
      return;
    }
    if (f.boss) return; // ボスは自分の場所で待つ
    // 寝ている敵はその場で待つ。釜が近づいたら起きる
    const at = this.pos(f);
    if (!this.awake.has(f.id)) {
      if (at - this.relayPos <= f.aggroRange) this.wake(f);
      else return;
    }
    // 起きた敵は中継の釜へ向かい、着いたら釜をたたく
    if (at > this.relayPos + f.range * 0.5) this.moveTo(f, Math.max(this.relayPos, at - step));
    else if (f.cooldown <= 0) {
      this.relayHp -= f.atk;
      f.cooldown = f.attackIntervalMs;
      events.push({ type: 'baseHit', damage: f.atk, x: f.x });
    }
  }

  /** 敵を起こす。近くの仲間（同じ群れ）もいっしょに起きる */
  private wake(f: Fighter): void {
    if (this.awake.has(f.id)) return;
    this.awake.add(f.id);
    const r = this.cfg.enemies.wakeRadiusPx ?? 0;
    for (const o of this.fighters) {
      if (o.side === 'enemy' && !o.boss && o.hp > 0 && !this.awake.has(o.id) && Math.abs(this.pos(o) - this.pos(f)) <= r) this.awake.add(o.id);
    }
  }

  private atkOf(f: Fighter): number {
    if (f.side !== 'ally') return f.atk;
    let atk = f.atk;
    const r = this.cfg.skills?.rally;
    if (r && this.rallyMs > 0) atk *= 1 + r.atkBonus;
    const p = this.cfg.proto;
    if (!p) return atk;
    const top = this.cfg.tierMultiplier.length - 1;
    const aura = this.fighters.some((o) => o.side === 'ally' && o.tier >= top && o.hp > 0);
    return aura ? atk * (1 + p.auraAtk) : atk;
  }

  private attack(f: Fighter, foe: Fighter, events: BattleEvent[]): void {
    f.cooldown = f.attackIntervalMs;
    const atk = this.atkOf(f);
    foe.hp -= atk;
    if (f.splash > 0) {
      for (const o of this.fighters) {
        if (o === foe || o.side === f.side || o.hp <= 0) continue;
        if (Math.hypot(o.x - foe.x, o.y - foe.y) <= f.splash) o.hp -= atk;
      }
    }
    events.push({ type: 'attack', id: f.id, targetId: foe.id, side: f.side, x1: f.x, y1: f.y, x2: foe.x, y2: foe.y, splash: f.splash, damage: atk });
  }

  private moveTo(f: Fighter, pos: number): void {
    f.y = this.yOf(pos);
  }

  private moveToward(f: Fighter, t: Fighter, dist: number): void {
    if (dist <= 0) return;
    const dx = t.x - f.x;
    const dy = t.y - f.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const d = Math.min(dist, len);
    const { laneLeft, laneRight } = this.cfg.field;
    f.x = Math.min(laneRight, Math.max(laneLeft, f.x + (dx / len) * d));
    f.y += (dy / len) * d;
    // 味方はボスの先へ行けない
    if (f.side === 'ally') {
      const gate = this.gate.m * this.cfg.pxPerMeter - 40;
      if (this.pos(f) > gate) this.moveTo(f, gate);
    }
  }

  /** 同じ側どうしが重なっていたら離す */
  private separate(): void {
    const min = this.cfg.minSpacing;
    const { laneLeft, laneRight } = this.cfg.field;
    const list = this.fighters;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (a.side !== b.side) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) >= min || Math.abs(dy) >= min) continue;
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        const nx = d > 0.001 ? dx / d : a.id < b.id ? 1 : -1;
        const ny = d > 0.001 ? dy / d : 0;
        const push = (min - d) / 2;
        a.x = Math.min(laneRight, Math.max(laneLeft, a.x - nx * push));
        a.y -= ny * push;
        b.x = Math.min(laneRight, Math.max(laneLeft, b.x + nx * push));
        b.y += ny * push;
      }
    }
  }

  private removeDead(events: BattleEvent[]): void {
    const alive: Fighter[] = [];
    for (const f of this.fighters) {
      if (f.hp > 0) {
        alive.push(f);
        continue;
      }
      events.push({ type: 'death', id: f.id, side: f.side, x: f.x, y: f.y, coins: f.coins });
      if (f.id === this.gateBossId && f.boss) {
        if (f.boss.def.type === 'big') this.bigKills++;
        else this.midKills++;
        events.push({ type: 'bossDown', bossType: f.boss.def.type, m: this.gate.m });
        this.passGate();
      }
    }
    this.fighters = alive;
  }
}
