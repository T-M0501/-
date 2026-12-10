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

/** ユニットの立ち位置。front は前に出て敵を止める、mid と back は前衛の後ろから撃つ */
export type UnitLine = 'front' | 'mid' | 'back';

export interface UnitDef extends CombatStats {
  id: string;
  name: string;
  /** 立ち位置（省略すると front と同じ動き） */
  line?: UnitLine;
  /** 敵が射程のこの割合より近づいたら、下がって間合いを取る（0 や省略なら下がらない） */
  keepAway?: number;
  /** 戦闘中の回転で、この図柄の線が揃ったときに出す技 */
  skill?: SkillDef;
}

/**
 * 技の当て方。front：拠点に近い敵から targets 体、area：いちばん前の敵のまわり radius、all：敵全員
 * 威力は「その種類の味方の攻撃の合計 × mult」。knock は当たった敵を押し戻す距離
 */
export interface SkillDef {
  name: string;
  type: 'front' | 'area' | 'all';
  mult: number;
  targets?: number;
  radius?: number;
  knock?: number;
}

/** 戦闘中の回転で出る技の決まり */
export interface SkillConfig {
  /** 同じ図柄の線が1本ふえるごとの威力の上乗せ（0.5 = +50%） */
  linesBonus: number;
  /** その種類の味方が戦場にいないときの威力（ユニットの元の攻撃 × absentMult。拠点から撃つ） */
  absentMult: number;
  /** 7の線：味方全員の攻撃を atkBonus ふやす（durationMs のあいだ）、体力を heal 回復 */
  rally: { atkBonus: number; durationMs: number; heal: number };
  /** 大当たり：全種類の技を jackpotMult 倍で */
  jackpotMult: number;
  /** 同じ種類が何体いても威力は平均の攻撃 ×（1 + casterStack ×（体数−1））。無ければ全員の攻撃の合計 */
  casterStack?: number;
  /** 『all』の技が届く、前線からの距離（px）。無ければ敵の出る範囲いっぱい */
  allRangePx?: number;
}

export interface EnemyDef extends CombatStats {
  id: string;
  name: string;
  aggroRange: number;
  coins: number;
  fromFloor: number;
  weight: number;
}

export type BossType = 'mid' | 'big';

export interface BossDef extends CombatStats {
  id: string;
  type: BossType;
  name: string;
  aggroRange: number;
  coins: number;
  /** 出てくる高さ（省略すると雑魚と同じ） */
  spawnY?: number;
  reel: { spinIntervalMs: number; revealMs: number; sevenChance: number; otherSymbols: string[] };
  /** 必殺技：攻撃力に掛ける倍率（味方全員へ／拠点へ） */
  special: { allyDamageMult: number; baseDamageMult: number };
}

export interface BossConfig {
  midEvery: number;
  bigEvery: number;
  /** ボスの階層で、ボスと一緒に出る雑魚の割合 */
  minionRatio: number;
  /** ボスのリールを止められる回数の上限（溜めておける数） */
  maxJams: number;
  bosses: BossDef[];
}

/** ボスのリールの図柄。'jammed' は妨害で止められた列 */
export type BossSymbol = string;
export const JAMMED = 'jammed';
export const BOSS_SEVEN = 'seven';

export interface BossState {
  def: BossDef;
  phase: 'wait' | 'spinning';
  timer: number;
  /** 回転中の結果（回り終わると公開） */
  symbols: BossSymbol[];
  jams: number;
}

export interface BattleConfig {
  /** rallyY：待つ位置。advanceY：戦闘中に進む位置（rallyY と同じなら進まない） */
  field: { laneLeft: number; laneRight: number; enemySpawnY: number; baseY: number; rallyY: number; advanceY?: number };
  /** 射程の長いユニットは、射程 × rangeFactor（最大 max）だけ後ろに立つ */
  standBack?: { rangeFactor: number; max: number };
  /** 立ち位置ごとに、いちばん前の前衛からどれだけ後ろにいるか（y の差）。前衛がいなければ制限しない */
  formation?: Record<UnitLine, number>;
  /** 毎階層の準備：spins 回まわすまで敵が来ない（PlayScene が enablePrep で有効にする） */
  prep?: { spins: number };
  /** 満員のときの吸収：格を上げられないときに、体力と攻撃を何割ふやすか */
  absorb: { statBonus: number };
  /** 戦闘中の回転で出る技（無ければ技は出ない） */
  skills?: SkillConfig;
  /** 戦闘の速さ（PlayScene が step に渡す時間に掛ける。1 が元の速さ） */
  speed?: number;
  /** 階層をクリアしたときの金貨（深い階層ほど増える：PlayScene が floorCoinScale を掛ける） */
  clearCoins?: number;
  baseHp: number;
  maxUnits: number;
  unitAggroRange: number;
  /** 同じ側のユニット同士が近づける距離（重なり防止） */
  minSpacing: number;
  /** ガラクタの防壁：junkPerWall 個溜まるごとに、ハズレが防壁を積む */
  junkWall: { junkPerWall: number; hp: number; y: number; maxHpStack: number };
  /** ランク（tier。1 量産型〜4 試作型）ごとの体力・攻撃の倍率。添字がランク */
  tierMultiplier: number[];
  /** 試作型（いちばん上のランク）の力：毎秒の回復（最大体力の割合）と、味方全員の攻撃の上乗せ */
  proto?: { regenPerSec: number; auraAtk: number };
  floor: {
    enemyCountBase: number;
    enemyCountPerFloor: number;
    enemyCountMax: number;
    spawnIntervalMs: number;
    /** 1度に出てくる敵の数：groupBase ＋ groupEvery 階層ごとに1（最大 groupMax） */
    groupBase?: number;
    groupEvery?: number;
    groupMax?: number;
    hpGrowthPerFloor: number;
    atkGrowthPerFloor: number;
    coinGrowthPerFloor: number;
    startDelayMs: number;
    clearDelayMs: number;
    defeatDelayMs: number;
  };
}

export type Side = 'ally' | 'enemy';

/** 敵が防壁の手前で止まる最小の距離（防壁の厚みの半分くらい） */
const WALL_GAP = 20;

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
  /** ボスのときだけ持つ */
  boss?: BossState;
  /** ガラクタの防壁（動かず攻撃もしない。敵の行く手をふさぐ） */
  wall?: true;
  /** 吸収でふえた体力・攻撃の倍率（セーブ用） */
  boost?: number;
}

export type BattleEvent =
  | { type: 'spawn'; fighter: Fighter }
  | { type: 'attack'; id: number; targetId: number; side: Side; x1: number; y1: number; x2: number; y2: number; splash: number; damage: number }
  | { type: 'death'; id: number; side: Side; x: number; y: number; coins: number }
  | { type: 'baseHit'; damage: number; x: number }
  | { type: 'floorStart'; floor: number }
  | { type: 'floorClear'; floor: number }
  | { type: 'defeat'; floor: number; bossFailed: boolean }
  | { type: 'bossSpawn'; id: number; bossType: BossType; name: string }
  | { type: 'bossSpinStart'; id: number; revealMs: number }
  | { type: 'bossSpinResult'; id: number; symbols: BossSymbol[]; special: boolean; jammed: boolean }
  | { type: 'bossSpecial'; id: number; x: number; y: number; allyDamage: number; baseDamage: number }
  | { type: 'bossJam'; id: number; jams: number }
  | { type: 'farming'; floor: number }
  | { type: 'strike'; targets: { x: number; y: number }[] }
  | { type: 'heal'; allies: number; base: number }
  | { type: 'reinforce'; count: number }
  | { type: 'wallBuilt'; x: number; y: number; hp: number; maxHp: number; repaired: boolean }
  | { type: 'prepStart'; floor: number; spins: number }
  | { type: 'prepEnd'; floor: number }
  | { type: 'merge'; id: number; tier: number }
  | { type: 'absorb'; id: number }
  | {
      type: 'skill';
      kind: string;
      name: string;
      /** 技を撃ったもの（味方がいなければ拠点の位置） */
      from: { id: number; x: number; y: number }[];
      hits: { id: number; x: number; y: number; damage: number }[];
      skillType: SkillDef['type'];
      radius: number;
    }
  | { type: 'rally'; ms: number; heal: number }
  // 行軍（march.ts）だけで使う
  | { type: 'relayMoved'; pos: number; m: number }
  | { type: 'milestone'; m: number }
  | { type: 'bossDown'; bossType: BossType; m: number };

export type BattleState = 'prep' | 'starting' | 'fighting' | 'cleared' | 'defeated';

/**
 * スロットの出目でユニットを出した結果。
 * merged：満員なので、同じ種類のユニットが吸収して格が上がった ／ absorbed：吸収して体力と攻撃がふえた（格は上がらない）
 */
export type DeployResult =
  | { kind: 'spawned'; fighter: Fighter }
  | { kind: 'merged'; fighter: Fighter }
  | { kind: 'absorbed'; fighter: Fighter }
  | { kind: 'full' };

/** 階層ごとの敵の数 */
export function enemyCountForFloor(cfg: BattleConfig, floor: number): number {
  const f = cfg.floor;
  return Math.min(f.enemyCountMax, Math.floor(f.enemyCountBase + f.enemyCountPerFloor * (floor - 1)));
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

/** 1度に出てくる敵の数（groupBase ＋ groupEvery 階層ごとに1、最大 groupMax） */
export function groupSizeForFloor(cfg: BattleConfig, floor: number): number {
  const f = cfg.floor;
  if (!f.groupBase) return 1;
  const extra = f.groupEvery ? Math.floor((floor - 1) / f.groupEvery) : 0;
  return Math.max(1, Math.min(f.groupMax ?? Infinity, f.groupBase + extra));
}

/** その階層がボスの階層なら種類を返す（大ボスが優先） */
export function bossTypeForFloor(cfg: BossConfig, floor: number): BossType | null {
  if (cfg.bigEvery > 0 && floor % cfg.bigEvery === 0) return 'big';
  if (cfg.midEvery > 0 && floor % cfg.midEvery === 0) return 'mid';
  return null;
}

/** ボスのリールを1回まわした結果。jammed の列はかならず外れる */
export function rollBossReels(def: BossDef, jammedIndex: number, rng: Rng): { symbols: BossSymbol[]; special: boolean } {
  const symbols: BossSymbol[] = [0, 1, 2].map((i) => {
    if (i === jammedIndex) return JAMMED;
    return rng.chance(def.reel.sevenChance) ? BOSS_SEVEN : rng.pick(def.reel.otherSymbols);
  });
  return { symbols, special: symbols.every((x) => x === BOSS_SEVEN) };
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
  /** 金貨の強化による補正 */
  private unitMult: Record<string, number> = {};
  private maxUnitsBonus = 0;
  private baseHpBonus = 0;
  private pending: BattleEvent[] = [];
  /** 格上げで届く最高のランク（永久強化で開放する） */
  private maxTier = Infinity;
  /** 毎階層の準備で回せる回数（0 なら準備なし） */
  private prepSpins = 0;
  /** この階層の準備で、あと何回まわせるか */
  prepLeft = 0;
  /** この階層のボスがまだ出ていない */
  private bossPending: BossType | null = null;
  /** 準備中に取っておいた、ボスのリールを止める列の数 */
  reservedJams = 0;
  /** ボスに負けて、1つ前の階層を周回している */
  private farmingFlag = false;
  /** 次の敗北をボスの失敗として扱うか（その階層の開始時に決める） */
  private isBossFloorNow = false;

  constructor(
    private readonly cfg: BattleConfig,
    private readonly units: readonly UnitDef[],
    private readonly enemies: readonly EnemyDef[],
    private readonly rng: Rng,
    startFloor = 1,
    private readonly bossCfg: BossConfig | null = null,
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

  /** 出撃しているユニットの数（防壁は数えない） */
  get allyCount(): number {
    return this.fighters.filter((f) => f.side === 'ally' && !f.wall).length;
  }

  /** 戦場の防壁（なければ null） */
  get wall(): Fighter | null {
    return this.fighters.find((f) => f.wall) ?? null;
  }

  /** 溜まっているガラクタの数（防壁を積むと減る） */
  junk = 0;

  /** 7の線で味方の攻撃が上がっている残り時間 */
  rallyMs = 0;

  /** 戦闘中（敵が来ている）か。準備中・クリア後・敗北後は false */
  get fighting(): boolean {
    return this.state === 'fighting' || this.state === 'starting';
  }

  // ---------- 戦闘中の回転で出る技 ----------

  /**
   * 技を撃つ。kind の味方全員の攻撃の合計 × mult × 線の本数の上乗せ × power。
   * 味方がいなければ、拠点からユニットの元の攻撃 × absentMult で撃つ。当たった数を返す
   */
  castSkill(kind: string, lines: number, power = 1): number {
    const sk = this.cfg.skills;
    const def = this.units.find((u) => u.id === kind);
    if (!sk || !def?.skill || !this.fighting) return 0;
    const skill = def.skill;
    const casters = this.fighters.filter((f) => f.side === 'ally' && !f.wall && f.kind === kind && f.hp > 0);
    const baseAtk =
      casters.length > 0
        ? casters.reduce((n, f) => n + this.atkOf(f), 0)
        : def.atk * (this.unitMult[kind] ?? 1) * sk.absentMult;
    const dmg = baseAtk * skill.mult * (1 + sk.linesBonus * Math.max(0, lines - 1)) * power;
    const foes = this.fighters.filter((f) => f.side === 'enemy' && f.hp > 0);
    // 拠点に近い敵から
    foes.sort((a, b) => b.y - a.y);
    let targets: Fighter[];
    if (skill.type === 'all') targets = foes;
    else if (skill.type === 'area') {
      const c = foes[0];
      const r = skill.radius ?? 100;
      targets = c ? foes.filter((f) => Math.hypot(f.x - c.x, f.y - c.y) <= r) : [];
    } else targets = foes.slice(0, Math.max(1, skill.targets ?? 1));
    const hits = targets.map((f) => {
      f.hp -= dmg;
      if (skill.knock && !f.boss) f.y = Math.max(this.cfg.field.enemySpawnY, f.y - skill.knock);
      return { id: f.id, x: f.x, y: f.y, damage: dmg };
    });
    const from =
      casters.length > 0
        ? casters.map((f) => ({ id: f.id, x: f.x, y: f.y }))
        : [{ id: 0, x: (this.cfg.field.laneLeft + this.cfg.field.laneRight) / 2, y: this.cfg.field.baseY }];
    this.pending.push({ type: 'skill', kind, name: skill.name, from, hits, skillType: skill.type, radius: skill.radius ?? 0 });
    return hits.length;
  }

  /** 7の線：味方全員の攻撃を上げ、体力を少し戻す（重ねると時間がのびる） */
  rally(count = 1): void {
    const r = this.cfg.skills?.rally;
    if (!r || !this.fighting || count <= 0) return;
    this.rallyMs = Math.max(this.rallyMs, 0) + r.durationMs * count;
    let healed = 0;
    for (const f of this.fighters) {
      if (f.side !== 'ally' || f.wall) continue;
      f.hp = Math.min(f.maxHp, f.hp + f.maxHp * r.heal * count);
      healed++;
    }
    this.pending.push({ type: 'rally', ms: this.rallyMs, heal: healed });
  }

  // ---------- スロットの演出が起こす事件 ----------

  /**
   * 落雷：敵全員に、最大体力の fraction の割合のダメージ。ボスには bossFraction。
   * 当たった敵の位置を返す
   */
  strikeEnemies(fraction: number, bossFraction: number): number {
    if (this.state === 'defeated') return 0;
    const targets: { x: number; y: number }[] = [];
    for (const f of this.fighters) {
      if (f.side !== 'enemy' || f.hp <= 0) continue;
      f.hp -= f.maxHp * (f.boss ? bossFraction : fraction);
      targets.push({ x: f.x, y: f.y });
    }
    if (targets.length > 0) this.pending.push({ type: 'strike', targets });
    return targets.length;
  }

  /** 蒸気の恵み：ユニットを最大体力の allyFraction、拠点を最大体力の baseFraction だけ回復 */
  heal(allyFraction: number, baseFraction: number): void {
    if (this.state === 'defeated') return;
    let allies = 0;
    for (const f of this.fighters) {
      if (f.side !== 'ally' || f.wall) continue;
      f.hp = Math.min(f.maxHp, f.hp + f.maxHp * allyFraction);
      allies++;
    }
    const before = this.baseHp;
    this.baseHp = Math.min(this.maxBaseHp, this.baseHp + this.maxBaseHp * baseFraction);
    this.pending.push({ type: 'heal', allies, base: this.baseHp - before });
  }

  /** 定刻警報：この階層の敵を count 体ふやす（戦闘中だけ） */
  reinforceEnemies(count: number): number {
    if (count <= 0 || (this.state !== 'fighting' && this.state !== 'starting')) return 0;
    this.toSpawn += count;
    this.pending.push({ type: 'reinforce', count });
    return count;
  }

  /** 援軍：満員でも1体だけ出撃させる（上限を1つ超えられる） */
  spawnReinforcement(unitId: string, tier: number): Fighter | null {
    if (this.state === 'defeated') return null;
    if (this.allyCount >= this.maxUnits + 1) return null;
    return this.spawnUnitNow(unitId, tier);
  }

  /**
   * ガラクタを足す。junkPerWall 個溜まるごとに防壁を積む（すでにあれば修理して厚くする）。
   * 積んだ回数を返す
   */
  addJunk(n: number): number {
    if (n <= 0) return 0;
    this.junk += n;
    const per = this.cfg.junkWall.junkPerWall;
    let built = 0;
    while (this.junk >= per && this.state !== 'defeated') {
      this.junk -= per;
      this.buildWall();
      built++;
    }
    return built;
  }

  private buildWall(): void {
    const w = this.cfg.junkWall;
    const hp = w.hp * floorScale(this.cfg, this.floor).hp;
    const existing = this.wall;
    if (existing) {
      // 修理：体力を足す。上限は1枚ぶんの maxHpStack 倍
      existing.maxHp = Math.min(hp * w.maxHpStack, existing.maxHp + hp);
      existing.hp = Math.min(existing.maxHp, existing.hp + hp);
      this.pending.push({ type: 'wallBuilt', x: existing.x, y: existing.y, hp: existing.hp, maxHp: existing.maxHp, repaired: true });
      return;
    }
    const { laneLeft, laneRight } = this.cfg.field;
    const f: Fighter = {
      id: this.nextId++,
      side: 'ally',
      kind: 'wall',
      tier: 1,
      x: (laneLeft + laneRight) / 2,
      y: w.y,
      hp,
      maxHp: hp,
      atk: 0,
      range: 0,
      attackIntervalMs: 0,
      cooldown: 0,
      speed: 0,
      splash: 0,
      aggroRange: 0,
      coins: 0,
      wall: true,
    };
    this.fighters.push(f);
    this.pending.push({ type: 'wallBuilt', x: f.x, y: f.y, hp, maxHp: hp, repaired: false });
  }

  /** まだ倒していない敵の数（出現待ちを含む） */
  get enemiesLeft(): number {
    return this.toSpawn + (this.bossPending ? 1 : 0) + this.fighters.filter((f) => f.side === 'enemy').length;
  }

  get farming(): boolean {
    return this.farmingFlag;
  }

  /** 戦場にいるボス（いなければ null） */
  get boss(): Fighter | null {
    return this.fighters.find((f) => f.boss) ?? null;
  }

  /**
   * スロットの図柄でボスのリールを止める回数を足す。足せた数を返す。
   * 次にボスがリールを回すとき、1列が止まって必殺技が出なくなる。
   */
  jamBoss(n: number): number {
    const b = this.boss;
    // ボスがまだ出ていないボスの階層（準備中）なら、出てきたときに止める列として取っておく
    if (!b?.boss && this.bossCfg && this.isBossFloorNow && this.bossPending && n > 0) {
      const before = this.reservedJams;
      this.reservedJams = Math.min(this.bossCfg.maxJams, before + n);
      return this.reservedJams - before;
    }
    if (!b?.boss || !this.bossCfg || n <= 0) return 0;
    const before = b.boss.jams;
    b.boss.jams = Math.min(this.bossCfg.maxJams, before + n);
    const added = b.boss.jams - before;
    if (added > 0) this.pending.push({ type: 'bossJam', id: b.id, jams: b.boss.jams });
    return added;
  }

  /** 周回をやめて、ボスの階層にすぐ挑みなおす */
  /** セーブから戻したとき：今の階層を周回中として扱う（ボスに負けて稼ぎ直している途中） */
  resumeFarming(): void {
    this.farmingFlag = true;
  }

  retryBoss(): boolean {
    if (!this.farmingFlag || this.state === 'defeated') return false;
    this.farmingFlag = false;
    this.fighters = this.fighters.filter((f) => f.side === 'ally');
    this.startFloor(this.floor + 1);
    return true;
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

  /**
   * 毎階層の準備を有効にする。階層の始めにユニットを引き上げ、spins 回まわすまで敵を出さない。
   * 階層が始まったばかり（敵がまだ出ていない）なら、今の階層もすぐ準備にする
   */
  enablePrep(spins: number): void {
    this.prepSpins = Math.max(0, Math.floor(spins));
    const fresh = this.state === 'starting' && !this.fighters.some((f) => f.side === 'enemy');
    if (this.prepSpins > 0 && fresh) this.enterPrep();
  }

  /** 準備の回数を変える（強化を買ったとき）。準備中なら、残りの回数も同じだけ増える */
  setPrepSpins(spins: number): void {
    const n = Math.max(0, Math.floor(spins));
    if (this.state === 'prep') this.prepLeft = Math.max(1, this.prepLeft + n - this.prepSpins);
    this.prepSpins = n;
  }

  /** 格上げで届く最高のランク */
  setMaxTier(tier: number): void {
    this.maxTier = tier;
  }

  get inPrep(): boolean {
    return this.state === 'prep';
  }

  /** 準備の1回を使う。残りの回数を返す（使い切っても、戦闘は startBattle で始める） */
  usePrepSpin(): number {
    if (this.state !== 'prep') return 0;
    this.prepLeft = Math.max(0, this.prepLeft - 1);
    return this.prepLeft;
  }

  /** 準備を終えて戦闘を始める（残りの回数は消える） */
  startBattle(): boolean {
    if (this.state !== 'prep') return false;
    this.prepLeft = 0;
    this.state = 'starting';
    this.stateTimer = this.cfg.floor.startDelayMs;
    this.pending.push({ type: 'prepEnd', floor: this.floor });
    return true;
  }

  private enterPrep(): void {
    // ユニットは次の階層へ持ち越し、傷は治す（敵は片付ける）
    this.fighters = this.fighters.filter((f) => f.side === 'ally');
    for (const f of this.fighters) f.hp = f.maxHp;
    this.state = 'prep';
    this.prepLeft = this.prepSpins;
    this.pending.push({ type: 'prepStart', floor: this.floor, spins: this.prepSpins });
  }

  /**
   * スロットの出目でユニットを出す。満員なら吸収する：
   * 同じ種類がいれば、いちばん格の低いものが吸収し、出たユニットの格が同じか上なら格が1つ上がる（上げられなければ強くなる）。
   * 同じ種類がいなければ、いちばん弱いユニットが吸収して強くなる。外れの回が無駄にならないように
   */
  deploy(unitId: string, tier: number): DeployResult {
    if (this.state === 'defeated') return { kind: 'full' };
    if (this.allyCount < this.maxUnits) {
      const f = this.spawnUnitNow(unitId, tier);
      return f ? { kind: 'spawned', fighter: f } : { kind: 'full' };
    }
    const top = this.cfg.tierMultiplier.length - 1;
    const allies = this.fighters.filter((f) => f.side === 'ally' && !f.wall);
    const same = allies.filter((f) => f.kind === unitId).sort((a, b) => a.tier - b.tier);
    const target = same[0] ?? allies.sort((a, b) => a.maxHp * a.atk - b.maxHp * b.atk)[0];
    if (!target) return { kind: 'full' };
    // 格の上限は、試作の許可（maxTier）か、出てきたユニットの格（大当たりは上限を超える）の高いほう
    const cap = Math.min(top, Math.max(this.maxTier, tier));
    if (same[0] && tier >= target.tier && target.tier < cap) {
      this.setTier(target, target.tier + 1);
      this.pending.push({ type: 'merge', id: target.id, tier: target.tier });
      return { kind: 'merged', fighter: target };
    }
    const k = 1 + this.cfg.absorb.statBonus * ((this.cfg.tierMultiplier[tier] ?? 1) / (this.cfg.tierMultiplier[target.tier] ?? 1));
    target.maxHp *= k;
    target.atk *= k;
    target.hp = target.maxHp;
    target.boost = (target.boost ?? 1) * k;
    this.pending.push({ type: 'absorb', id: target.id });
    return { kind: 'absorbed', fighter: target };
  }

  /** 残っているユニット（セーブ用） */
  exportAllies(): { kind: string; tier: number; boost: number }[] {
    return this.fighters.filter((f) => f.side === 'ally' && !f.wall).map((f) => ({ kind: f.kind, tier: f.tier, boost: f.boost ?? 1 }));
  }

  /** セーブから、残っていたユニットを戻す（最大ユニット数まで） */
  restoreAllies(list: readonly { kind: string; tier: number; boost: number }[]): void {
    for (const a of list) {
      if (this.allyCount >= this.maxUnits) break;
      if (!this.units.some((u) => u.id === a.kind)) continue;
      const f = this.spawnUnitNow(a.kind, a.tier);
      if (!f || a.boost === 1) continue;
      f.maxHp *= a.boost;
      f.atk *= a.boost;
      f.hp = f.maxHp;
      f.boost = a.boost;
    }
  }

  /** 格を変える。体力と攻撃は格の倍率に合わせ、体力は満タンにする */
  private setTier(f: Fighter, tier: number): void {
    const m = this.cfg.tierMultiplier;
    const ratio = (m[tier] ?? 1) / (m[f.tier] ?? 1);
    f.tier = tier;
    f.maxHp *= ratio;
    f.atk *= ratio;
    f.hp = f.maxHp;
  }

  startFloor(floor: number): void {
    this.floor = floor;
    this.state = 'starting';
    this.stateTimer = this.cfg.floor.startDelayMs;
    const bossType = this.bossCfg ? bossTypeForFloor(this.bossCfg, floor) : null;
    this.isBossFloorNow = bossType !== null;
    this.bossPending = bossType;
    this.reservedJams = 0;
    this.rallyMs = 0;
    const count = enemyCountForFloor(this.cfg, floor);
    this.toSpawn = bossType && this.bossCfg ? Math.round(count * this.bossCfg.minionRatio) : count;
    this.spawnTimer = 0;
    this.pending.push({ type: 'floorStart', floor });
    if (this.prepSpins > 0) this.enterPrep();
  }

  /** スロットの結果でユニットを出撃させる。満員なら null */
  spawnUnit(unitId: string, tier: number): Fighter | null {
    if (this.allyCount >= this.maxUnits) return null;
    if (this.state === 'defeated') return null;
    return this.spawnUnitNow(unitId, tier);
  }

  private spawnUnitNow(unitId: string, tier: number): Fighter | null {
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
      // 周回中は同じ階層をくり返す
      if (this.stateTimer <= 0) this.startFloor(this.farmingFlag ? this.floor : this.floor + 1);
    } else if (this.state === 'defeated') {
      this.stateTimer -= dtMs;
      if (this.stateTimer <= 0) {
        this.baseHp = this.maxBaseHp;
        if (this.isBossFloorNow && this.floor > 1) {
          // ボスに負けたら、1つ前の階層を周回して稼ぎ直す
          this.farmingFlag = true;
          this.startFloor(this.floor - 1);
          this.pending.push({ type: 'farming', floor: this.floor });
        } else {
          // ゲームでは PlayScene が転生（零時質店）へ移るので、ここには来ない。戦闘だけで動かすときは同じ階層をやり直す
          this.startFloor(this.floor);
        }
      }
      return events.concat(this.drainPending());
    }

    if (this.state === 'fighting') this.spawnEnemies(dtMs, events);
    if (this.rallyMs > 0) this.rallyMs = Math.max(0, this.rallyMs - dtMs);

    for (const f of this.fighters) {
      if (f.hp > 0) this.act(f, dtMs, events);
    }
    this.separate();
    this.keepBehindWall();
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
      this.bossPending = null;
      events.push({ type: 'defeat', floor: this.floor, bossFailed: this.isBossFloorNow });
    }
    return events.concat(this.drainPending());
  }

  private drainPending(): BattleEvent[] {
    const e = this.pending;
    this.pending = [];
    return e;
  }

  private spawnEnemies(dtMs: number, events: BattleEvent[]): void {
    if (this.toSpawn <= 0 && !this.bossPending) return;
    this.spawnTimer -= dtMs;
    if (this.spawnTimer > 0) return;
    this.spawnTimer = this.cfg.floor.spawnIntervalMs;
    if (this.bossPending) {
      this.spawnBoss(this.bossPending, events);
      this.bossPending = null;
      return;
    }
    // 深い階層ほど、まとまって押し寄せる
    const group = Math.min(this.toSpawn, groupSizeForFloor(this.cfg, this.floor));
    const s = floorScale(this.cfg, this.floor);
    for (let n = 0; n < group; n++) {
      this.toSpawn--;
      const def = pickEnemy(this.enemies, this.floor, this.rng);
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
  }

  private spawnBoss(type: BossType, events: BattleEvent[]): void {
    const def = this.bossCfg?.bosses.find((b) => b.type === type);
    if (!def) return;
    const s = floorScale(this.cfg, this.floor);
    const f = this.makeFighter('enemy', def.id, 1, def, {
      hp: def.hp * s.hp,
      atk: def.atk * s.atk,
      aggro: def.aggroRange,
      coins: Math.round(def.coins * s.coins),
      y: def.spawnY ?? this.cfg.field.enemySpawnY,
    });
    f.x = (this.cfg.field.laneLeft + this.cfg.field.laneRight) / 2;
    f.boss = { def, phase: 'wait', timer: def.reel.spinIntervalMs, symbols: [], jams: this.reservedJams };
    this.reservedJams = 0;
    this.fighters.push(f);
    events.push({ type: 'spawn', fighter: f });
    events.push({ type: 'bossSpawn', id: f.id, bossType: type, name: def.name });
  }

  /** ボスのリール：一定時間ごとに回し、回り終わったら結果を出す */
  private tickBossReel(f: Fighter, dtMs: number, events: BattleEvent[]): void {
    const b = f.boss;
    if (!b) return;
    b.timer -= dtMs;
    if (b.timer > 0) return;
    if (b.phase === 'wait') {
      // 回し始める時点で、止められた列（妨害）を決める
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
      this.baseHp -= baseDamage;
      events.push({ type: 'bossSpecial', id: f.id, x: f.x, y: f.y, allyDamage, baseDamage });
    }
    b.phase = 'wait';
    b.timer = b.def.reel.spinIntervalMs;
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
      if (o.side === f.side || o.hp <= 0 || o.wall) continue;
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
    if (f.wall) return;
    // 試作型は少しずつ傷が直る
    const p = this.cfg.proto;
    if (p && f.side === 'ally' && f.tier >= this.cfg.tierMultiplier.length - 1) {
      f.hp = Math.min(f.maxHp, f.hp + (f.maxHp * p.regenPerSec * dtMs) / 1000);
    }
    f.cooldown = Math.max(0, f.cooldown - dtMs);
    if (f.boss && this.state === 'fighting') this.tickBossReel(f, dtMs, events);
    const step = (f.speed * dtMs) / 1000;
    const field = this.cfg.field;
    const target = this.state === 'fighting' || this.state === 'starting' || this.state === 'cleared' || this.state === 'prep' ? this.nearestFoe(f) : null;

    // 敵は防壁を越えられない。防壁の向こうの相手しかいなければ、防壁をたたく
    const wall = f.side === 'enemy' ? this.wall : null;
    if (wall && f.y < wall.y && (!target || target.foe.y >= wall.y)) {
      const stopY = wall.y - Math.max(f.range, WALL_GAP);
      if (f.y < stopY) f.y = Math.min(stopY, f.y + step);
      else if (f.cooldown <= 0) this.attack(f, wall, events);
      return;
    }

    const style = f.side === 'ally' ? this.unitStyle(f.kind) : null;
    if (target) {
      if (target.dist <= f.range) {
        if (f.cooldown <= 0) this.attack(f, target.foe, events);
        // 射程の長いユニットは、敵に近づかれたら下がって間合いを取る
        if (style && style.keepAway > 0 && target.dist < f.range * style.keepAway) {
          f.y = Math.min(field.baseY, f.y + step);
        }
      } else {
        this.moveToward(f, target.foe.x, target.foe.y, Math.min(step, target.dist - f.range * 0.9));
      }
      if (style) this.keepFormation(f, style.line, step);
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
      // 味方は、戦闘中は前へ進み、それ以外は待機線で待つ。射程の長いユニットほど後ろに立つ
      const line = this.state === 'fighting' ? (field.advanceY ?? field.rallyY) : field.rallyY;
      const sb = this.cfg.standBack;
      const fm = this.cfg.formation;
      const back = fm && style ? fm[style.line] : sb ? Math.min(f.range * sb.rangeFactor, sb.max) : 0;
      this.moveToward(f, f.x, Math.min(field.baseY, line + back), step);
      if (style) this.keepFormation(f, style.line, step);
    }
  }

  /** ユニットの立ち位置と、下がる間合い */
  private unitStyle(kind: string): { line: UnitLine; keepAway: number } {
    const def = this.units.find((u) => u.id === kind);
    return { line: def?.line ?? 'front', keepAway: def?.keepAway ?? 0 };
  }

  /** いちばん前にいる前衛の位置（前衛がいなければ null） */
  private frontLineY(): number | null {
    let y: number | null = null;
    for (const o of this.fighters) {
      if (o.side !== 'ally' || o.wall || o.hp <= 0 || this.unitStyle(o.kind).line !== 'front') continue;
      if (y === null || o.y < y) y = o.y;
    }
    return y;
  }

  /** 中衛・後衛は、前衛より前に出ない（出ていたら少しずつ下がる） */
  private keepFormation(f: Fighter, line: UnitLine, step: number): void {
    const fm = this.cfg.formation;
    if (!fm || line === 'front') return;
    const front = this.frontLineY();
    if (front === null) return;
    const limit = Math.min(this.cfg.field.baseY, front + fm[line]);
    if (f.y < limit) f.y = Math.min(limit, f.y + step);
  }

  /** 試作型が戦場にいれば、味方の攻撃が上がる */
  private atkOf(f: Fighter): number {
    if (f.side !== 'ally') return f.atk;
    let atk = f.atk;
    const r = this.cfg.skills?.rally;
    if (r && this.rallyMs > 0) atk *= 1 + r.atkBonus;
    const p = this.cfg.proto;
    if (!p) return atk;
    const top = this.cfg.tierMultiplier.length - 1;
    const aura = this.fighters.some((o) => o.side === 'ally' && !o.wall && o.tier >= top && o.hp > 0);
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

  private moveToward(f: Fighter, tx: number, ty: number, dist: number): void {
    if (dist <= 0) return;
    const dx = tx - f.x;
    const dy = ty - f.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const d = Math.min(dist, len);
    const { laneLeft, laneRight, enemySpawnY, baseY } = this.cfg.field;
    // 敵は防壁より下へ行けない
    const wall = f.side === 'enemy' ? this.wall : null;
    const maxY = wall && f.y < wall.y ? wall.y - Math.max(f.range, WALL_GAP) : baseY;
    f.x = Math.min(laneRight, Math.max(laneLeft, f.x + (dx / len) * d));
    f.y = Math.min(maxY, Math.max(enemySpawnY, f.y + (dy / len) * d));
  }

  /** 押し合いで防壁の線に食いこんだ敵を、防壁の手前に戻す（防壁より先にいた敵はそのまま） */
  private keepBehindWall(): void {
    const wall = this.wall;
    if (!wall) return;
    const front = wall.y - WALL_GAP;
    for (const f of this.fighters) {
      if (f.side === 'enemy' && f.y > front && f.y <= wall.y + WALL_GAP) f.y = front;
    }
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
        if (a.side !== b.side || a.wall || b.wall) continue;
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
