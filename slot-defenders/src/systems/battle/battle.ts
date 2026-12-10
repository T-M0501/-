// 戦闘の純粋なロジック。Phaserに依存しない。
// 座標は画面と同じ（上が y=0）。敵は上から下（拠点）へ進み、味方は下から上へ迎え撃つ。
import type { Rng } from '../rng';

export interface CombatStats {
  hp: number;
  atk: number;
  range: number;
  attackIntervalMs: number;
  speed: number;
  /** 0より大きいと、攻撃した相手の周りにも同じダメージ */
  splash: number;
}

export interface UnitDef extends CombatStats {
  id: string;
  name: string;
}

export interface EnemyDef extends CombatStats {
  id: string;
  name: string;
  aggroRange: number;
  coins: number;
  fromFloor: number;
  weight: number;
}

export interface BattleConfig {
  field: { laneLeft: number; laneRight: number; enemySpawnY: number; baseY: number; rallyY: number };
  baseHp: number;
  maxUnits: number;
  unitAggroRange: number;
  /** 同じ側のユニット同士が近づける距離（重なり防止） */
  minSpacing: number;
  /** tier（1〜3）ごとの体力・攻撃の倍率 */
  tierMultiplier: number[];
  floor: {
    enemyCountBase: number;
    enemyCountPerFloor: number;
    enemyCountMax: number;
    spawnIntervalMs: number;
    hpGrowthPerFloor: number;
    atkGrowthPerFloor: number;
    coinGrowthPerFloor: number;
    startDelayMs: number;
    clearDelayMs: number;
    defeatDelayMs: number;
  };
}

export type Side = 'ally' | 'enemy';

export interface Fighter {
  id: number;
  side: Side;
  kind: string;
  tier: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  atk: number;
  range: number;
  attackIntervalMs: number;
  cooldown: number;
  speed: number;
  splash: number;
  aggroRange: number;
  coins: number;
}

export type BattleEvent =
  | { type: 'spawn'; fighter: Fighter }
  | { type: 'attack'; side: Side; x1: number; y1: number; x2: number; y2: number; splash: number }
  | { type: 'death'; id: number; side: Side; x: number; y: number; coins: number }
  | { type: 'baseHit'; damage: number; x: number }
  | { type: 'floorStart'; floor: number }
  | { type: 'floorClear'; floor: number }
  | { type: 'defeat'; floor: number };

export type BattleState = 'starting' | 'fighting' | 'cleared' | 'defeated';

/** 階層ごとの敵の数 */
export function enemyCountForFloor(cfg: BattleConfig, floor: number): number {
  const f = cfg.floor;
  return Math.min(f.enemyCountMax, f.enemyCountBase + f.enemyCountPerFloor * (floor - 1));
}

/** 階層による敵の強さの倍率。階層ごとに一定の割合で増える（複利） */
export function floorScale(cfg: BattleConfig, floor: number): { hp: number; atk: number; coins: number } {
  const n = floor - 1;
  return {
    hp: Math.pow(1 + cfg.floor.hpGrowthPerFloor, n),
    atk: Math.pow(1 + cfg.floor.atkGrowthPerFloor, n),
    coins: Math.pow(1 + cfg.floor.coinGrowthPerFloor, n),
  };
}

/** その階層に出る敵を、重みに従って1体選ぶ */
export function pickEnemy(enemies: readonly EnemyDef[], floor: number, rng: Rng): EnemyDef {
  const pool = enemies.filter((e) => e.fromFloor <= floor);
  if (pool.length === 0) throw new Error(`階層${floor}に出る敵がいない`);
  const total = pool.reduce((s, e) => s + e.weight, 0);
  let r = rng.next() * total;
  for (const e of pool) {
    r -= e.weight;
    if (r < 0) return e;
  }
  return pool[pool.length - 1];
}

export class Battle {
  fighters: Fighter[] = [];
  floor = 1;
  baseHp: number;
  state: BattleState = 'starting';
  private toSpawn = 0;
  private spawnTimer = 0;
  private stateTimer = 0;
  private nextId = 1;
  /** コインの強化による補正 */
  private unitMult: Record<string, number> = {};
  private maxUnitsBonus = 0;
  private baseHpBonus = 0;
  private pending: BattleEvent[] = [];

  constructor(
    private readonly cfg: BattleConfig,
    private readonly units: readonly UnitDef[],
    private readonly enemies: readonly EnemyDef[],
    private readonly rng: Rng,
    startFloor = 1,
  ) {
    this.baseHp = cfg.baseHp;
    this.startFloor(startFloor);
  }

  get maxBaseHp(): number {
    return this.cfg.baseHp + this.baseHpBonus;
  }

  get maxUnits(): number {
    return this.cfg.maxUnits + this.maxUnitsBonus;
  }

  get allyCount(): number {
    return this.fighters.filter((f) => f.side === 'ally').length;
  }

  /** まだ倒していない敵の数（出現待ちを含む） */
  get enemiesLeft(): number {
    return this.toSpawn + this.fighters.filter((f) => f.side === 'enemy').length;
  }

  /**
   * 強化の補正を反映する。すでに戦っている味方も強くなり、
   * 拠点の最大体力が増えたぶんは今の体力にも足す。
   */
  setModifiers(m: { unitMult: Record<string, number>; maxUnitsBonus: number; baseHpBonus: number }): void {
    for (const f of this.fighters) {
      if (f.side !== 'ally') continue;
      const ratio = (m.unitMult[f.kind] ?? 1) / (this.unitMult[f.kind] ?? 1);
      if (ratio === 1) continue;
      f.hp *= ratio;
      f.maxHp *= ratio;
      f.atk *= ratio;
    }
    const gained = m.baseHpBonus - this.baseHpBonus;
    this.unitMult = { ...m.unitMult };
    this.maxUnitsBonus = m.maxUnitsBonus;
    this.baseHpBonus = m.baseHpBonus;
    if (gained > 0 && this.state !== 'defeated') this.baseHp += gained;
    this.baseHp = Math.min(this.baseHp, this.maxBaseHp);
  }

  startFloor(floor: number): void {
    this.floor = floor;
    this.state = 'starting';
    this.stateTimer = this.cfg.floor.startDelayMs;
    this.toSpawn = enemyCountForFloor(this.cfg, floor);
    this.spawnTimer = 0;
    this.pending.push({ type: 'floorStart', floor });
  }

  /** スロットの結果でユニットを出撃させる。満員なら null */
  spawnUnit(unitId: string, tier: number): Fighter | null {
    if (this.allyCount >= this.maxUnits) return null;
    if (this.state === 'defeated') return null;
    const def = this.units.find((u) => u.id === unitId);
    if (!def) throw new Error(`未定義のユニット: ${unitId}`);
    const m = (this.cfg.tierMultiplier[tier] ?? 1) * (this.unitMult[unitId] ?? 1);
    const f = this.makeFighter('ally', def.id, tier, def, {
      hp: def.hp * m,
      atk: def.atk * m,
      aggro: this.cfg.unitAggroRange,
      coins: 0,
      y: this.cfg.field.baseY,
    });
    this.fighters.push(f);
    this.pending.push({ type: 'spawn', fighter: f });
    return f;
  }

  step(dtMs: number): BattleEvent[] {
    const events = this.pending;
    this.pending = [];

    if (this.state === 'starting') {
      this.stateTimer -= dtMs;
      if (this.stateTimer <= 0) this.state = 'fighting';
    } else if (this.state === 'cleared') {
      this.stateTimer -= dtMs;
      if (this.stateTimer <= 0) this.startFloor(this.floor + 1);
    } else if (this.state === 'defeated') {
      this.stateTimer -= dtMs;
      if (this.stateTimer <= 0) {
        // TODO(仕様未定): S6で転生（ジェム）を作るまでは、同じ階層をやり直す
        this.baseHp = this.maxBaseHp;
        this.startFloor(this.floor);
      }
      return events.concat(this.drainPending());
    }

    if (this.state === 'fighting') this.spawnEnemies(dtMs, events);

    for (const f of this.fighters) {
      if (f.hp > 0) this.act(f, dtMs, events);
    }
    this.separate();
    this.removeDead(events);

    if (this.state === 'fighting' && this.enemiesLeft === 0) {
      this.state = 'cleared';
      this.stateTimer = this.cfg.floor.clearDelayMs;
      events.push({ type: 'floorClear', floor: this.floor });
    }
    if (this.baseHp <= 0) {
      this.baseHp = 0;
      this.state = 'defeated';
      this.stateTimer = this.cfg.floor.defeatDelayMs;
      // 敗北したら戦場を片付ける
      this.fighters = [];
      this.toSpawn = 0;
      events.push({ type: 'defeat', floor: this.floor });
    }
    return events.concat(this.drainPending());
  }

  private drainPending(): BattleEvent[] {
    const e = this.pending;
    this.pending = [];
    return e;
  }

  private spawnEnemies(dtMs: number, events: BattleEvent[]): void {
    if (this.toSpawn <= 0) return;
    this.spawnTimer -= dtMs;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = this.cfg.floor.spawnIntervalMs;
    this.toSpawn--;
    const def = pickEnemy(this.enemies, this.floor, this.rng);
    const s = floorScale(this.cfg, this.floor);
    const f = this.makeFighter('enemy', def.id, 1, def, {
      hp: def.hp * s.hp,
      atk: def.atk * s.atk,
      aggro: def.aggroRange,
      coins: Math.round(def.coins * s.coins),
      y: this.cfg.field.enemySpawnY,
    });
    this.fighters.push(f);
    events.push({ type: 'spawn', fighter: f });
  }

  private makeFighter(
    side: Side,
    kind: string,
    tier: number,
    def: CombatStats,
    o: { hp: number; atk: number; aggro: number; coins: number; y: number },
  ): Fighter {
    const { laneLeft, laneRight } = this.cfg.field;
    return {
      id: this.nextId++,
      side,
      kind,
      tier,
      x: this.rng.range(laneLeft, laneRight),
      y: o.y,
      hp: o.hp,
      maxHp: o.hp,
      atk: o.atk,
      range: def.range,
      attackIntervalMs: def.attackIntervalMs,
      cooldown: 0,
      speed: def.speed,
      splash: def.splash,
      aggroRange: o.aggro,
      coins: o.coins,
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
    f.cooldown = Math.max(0, f.cooldown - dtMs);
    const step = (f.speed * dtMs) / 1000;
    const field = this.cfg.field;
    const target = this.state === 'fighting' || this.state === 'starting' || this.state === 'cleared' ? this.nearestFoe(f) : null;

    if (target) {
      if (target.dist <= f.range) {
        if (f.cooldown <= 0) this.attack(f, target.foe, events);
      } else {
        this.moveToward(f, target.foe.x, target.foe.y, Math.min(step, target.dist - f.range * 0.9));
      }
      return;
    }

    if (f.side === 'enemy') {
      // 狙う相手がいなければ拠点へ進み、着いたら拠点を攻撃する
      if (f.y < field.baseY) {
        f.y = Math.min(field.baseY, f.y + step);
      } else if (f.cooldown <= 0) {
        this.baseHp -= f.atk;
        f.cooldown = f.attackIntervalMs;
        events.push({ type: 'baseHit', damage: f.atk, x: f.x });
      }
    } else {
      // 味方は待機線まで進んで待つ
      this.moveToward(f, f.x, field.rallyY, step);
    }
  }

  private attack(f: Fighter, foe: Fighter, events: BattleEvent[]): void {
    f.cooldown = f.attackIntervalMs;
    foe.hp -= f.atk;
    if (f.splash > 0) {
      for (const o of this.fighters) {
        if (o === foe || o.side === f.side || o.hp <= 0) continue;
        if (Math.hypot(o.x - foe.x, o.y - foe.y) <= f.splash) o.hp -= f.atk;
      }
    }
    events.push({ type: 'attack', side: f.side, x1: f.x, y1: f.y, x2: foe.x, y2: foe.y, splash: f.splash });
  }

  private moveToward(f: Fighter, tx: number, ty: number, dist: number): void {
    if (dist <= 0) return;
    const dx = tx - f.x;
    const dy = ty - f.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const d = Math.min(dist, len);
    const { laneLeft, laneRight, enemySpawnY, baseY } = this.cfg.field;
    f.x = Math.min(laneRight, Math.max(laneLeft, f.x + (dx / len) * d));
    f.y = Math.min(baseY, Math.max(enemySpawnY, f.y + (dy / len) * d));
  }

  /** 同じ側どうしが重なっていたら、左右に少し離す */
  private separate(): void {
    const min = this.cfg.minSpacing;
    const { laneLeft, laneRight } = this.cfg.field;
    const list = this.fighters;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.side !== b.side) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        // 真上下に重なったときは、IDの順で左右に分ける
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
      if (f.hp > 0) alive.push(f);
      else events.push({ type: 'death', id: f.id, side: f.side, x: f.x, y: f.y, coins: f.coins });
    }
    this.fighters = alive;
  }
}
