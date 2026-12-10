// 転生と蒸気結晶（ジェム）、結晶で買う永久強化。Phaserに依存しない。
// 保存は src/systems/save/（形）と src/save/（IndexedDB）

import { buy, levelOf, type Modifiers, type Priced, type UpgradeLevels } from '../upgrade/upgrades';

export type MetaKind = 'allUnits' | 'maxUnits' | 'baseHp' | 'carryRate' | 'startFloor' | 'spins' | 'idleHours' | 'maxRank';
/** ドロスの台詞の分けかた */
export type MetaCategory = 'unit' | 'count' | 'loop' | 'slot' | 'idle';

export interface MetaUpgradeDef extends Priced {
  kind: MetaKind;
  category: MetaCategory;
  name: string;
  /**
   * allUnits: 全ユニットの体力・攻撃の上乗せ（0.1 = +10%）
   * maxUnits: 最大ユニット数の増加
   * baseHp: 拠点の最大体力の増加
   * carryRate: 転生で残る金貨の割合の増加（0.05 = +5%）
   * startFloor: 開始階層を何階層ぶん進めるか
   * spins: 1階層で回せる回数を何回ふやすか
   * idleHours: 放置の上限を何時間のばすか
   * maxRank: 出せるユニットの最高ランクを、いくつ上げるか（★3 特注型、★4 試作型の開放）
   */
  valuePerLevel: number;
  icon?: string;
}

export interface MetaConfig {
  gems: { floorMult: number; floorExponent: number; perMidBoss: number; perBigBoss: number; /** 倒れて戻ったときの倍率（自分で帰還すると1） */ deathRate?: number };
  carry: { baseRate: number; maxRate: number };
  /** 自分で転生できる到達階層 */
  manualMinFloor: number;
  /** この階層以下で負けたら「早い」 */
  earlyLossFloor: number;
  /** 同じ階層で何回続けて負けたら声をかけるか */
  sameFloorStreak: number;
  /** 転生の回数の節目 */
  countMilestones: number[];
  /** 最高階層がここに届くたび、裏話を1つ出す */
  loreFloors: number[];
  /** この結晶以上の買い物は「高い買い物」 */
  expensiveCost: number;
  /** 1回の来店でこの数だけ買ったら声をかける */
  buySpree: number;
  upgrades: MetaUpgradeDef[];
}

/** 周をまたいで残るもの */
export interface MetaState {
  gems: number;
  levels: UpgradeLevels;
  /** これまでの最高到達階層 */
  bestFloor: number;
  rebirths: number;
  /** 直前の周で終わった階層と、同じ階層で続けて終わった回数 */
  lastFloor: number;
  sameFloorCount: number;
  midBossEver: boolean;
  bigBossEver: boolean;
  /** 話した裏話の数 */
  loreTold: number;
}

/** 1周の結果 */
export interface RunSummary {
  /** その周で到達した最高の階層 */
  maxFloor: number;
  midBosses: number;
  bigBosses: number;
  /** 転生したときに持っていた金貨 */
  coins: number;
  /** 自分から転生したか（拠点が壊れたのではなく） */
  manual: boolean;
  /** 行軍で届いた距離（m。表示用） */
  distanceM?: number;
}

export interface MetaModifiers {
  allUnitsMult: number;
  maxUnitsBonus: number;
  baseHpBonus: number;
  carryRate: number;
  startFloorBonus: number;
  spinsBonus: number;
  idleHoursBonus: number;
  maxRankBonus: number;
}

export function newMetaState(): MetaState {
  return {
    gems: 0,
    levels: {},
    bestFloor: 1,
    rebirths: 0,
    lastFloor: 0,
    sameFloorCount: 0,
    midBossEver: false,
    bigBossEver: false,
    loreTold: 0,
  };
}

/** 結晶の獲得量。到達階層の floorExponent 乗（階層1は0）＋倒したボスの数 */
export function gemsFor(cfg: MetaConfig, run: RunSummary): { floor: number; boss: number; total: number } {
  const g = cfg.gems;
  const floor = Math.floor(g.floorMult * Math.pow(Math.max(0, run.maxFloor - 1), g.floorExponent));
  const boss = run.midBosses * g.perMidBoss + run.bigBosses * g.perBigBoss;
  // 倒れて戻ったときは、自分で帰還したときより少ない
  const rate = !run.manual && g.deathRate !== undefined ? g.deathRate : 1;
  return { floor: Math.floor(floor * rate), boss: Math.floor(boss * rate), total: Math.floor(floor * rate) + Math.floor(boss * rate) };
}

export function metaModifiers(cfg: MetaConfig, levels: UpgradeLevels): MetaModifiers {
  const m: MetaModifiers = {
    allUnitsMult: 1,
    maxUnitsBonus: 0,
    baseHpBonus: 0,
    carryRate: cfg.carry.baseRate,
    startFloorBonus: 0,
    spinsBonus: 0,
    idleHoursBonus: 0,
    maxRankBonus: 0,
  };
  for (const def of cfg.upgrades) {
    const v = def.valuePerLevel * Math.min(levelOf(levels, def.id), def.maxLevel);
    switch (def.kind) {
      case 'allUnits':
        m.allUnitsMult += v;
        break;
      case 'maxUnits':
        m.maxUnitsBonus += v;
        break;
      case 'baseHp':
        m.baseHpBonus += v;
        break;
      case 'carryRate':
        m.carryRate += v;
        break;
      case 'startFloor':
        m.startFloorBonus += v;
        break;
      case 'spins':
        m.spinsBonus += v;
        break;
      case 'idleHours':
        m.idleHoursBonus += v;
        break;
      case 'maxRank':
        m.maxRankBonus += v;
        break;
    }
  }
  m.carryRate = Math.min(m.carryRate, cfg.carry.maxRate);
  return m;
}

/** その周の金貨の強化と、永久強化を合わせる（倍率は掛け算、数は足し算） */
export function combineModifiers(run: Modifiers, meta: MetaModifiers, unitIds: readonly string[]): Modifiers {
  const unitMult: Record<string, number> = {};
  for (const id of unitIds) unitMult[id] = (run.unitMult[id] ?? 1) * meta.allUnitsMult;
  return {
    unitMult,
    maxUnitsBonus: run.maxUnitsBonus + meta.maxUnitsBonus,
    baseHpBonus: run.baseHpBonus + meta.baseHpBonus,
    autoTimeMult: run.autoTimeMult,
    rankChance: run.rankChance,
    prepSpinsBonus: run.prepSpinsBonus,
    skillMult: run.skillMult,
  };
}

/** 朝に持ち越す金貨 */
export function carriedCoins(meta: MetaModifiers, coins: number): number {
  return Math.floor(Math.max(0, coins) * meta.carryRate);
}

/**
 * 次の周の開始階層。最高到達階層より先には行かず、ボスの階層から始まるときは1つ手前にする
 */
export function startFloorFor(state: MetaState, meta: MetaModifiers, isBossFloor: (floor: number) => boolean): number {
  let f = Math.min(1 + meta.startFloorBonus, Math.max(1, state.bestFloor));
  while (f > 1 && isBossFloor(f)) f--;
  return f;
}

/**
 * 自分から転生できるか。決まった階層に届いていて、その周で1階層以上登っていること
 * （開始階層を進める強化で始めてすぐ転生し、結晶だけ集めるのを防ぐ）
 * TODO(仕様未定): S8の調整で、開始階層の強化と結晶の量のつり合いを見直す
 */
export function canRebirthManually(cfg: MetaConfig, runMaxFloor: number, runStartFloor: number): boolean {
  return runMaxFloor >= cfg.manualMinFloor && runMaxFloor > runStartFloor;
}

/** 転生したときに起きたこと（ドロスの台詞を選ぶのに使う） */
export interface RebirthOutcome {
  state: MetaState;
  gained: { floor: number; boss: number; total: number };
  carried: number;
  firstVisit: boolean;
  secondVisit: boolean;
  newBest: boolean;
  firstMidBoss: boolean;
  firstBigBoss: boolean;
  /** 同じ階層で sameFloorStreak 回続けて終わった */
  sameFloorStreak: boolean;
  early: boolean;
  /** 節目の回数（なければ null） */
  milestone: number | null;
  /** 今回話す裏話の階層（なければ null） */
  lore: number | null;
}

export function applyRebirth(cfg: MetaConfig, prev: MetaState, run: RunSummary): RebirthOutcome {
  const gained = gemsFor(cfg, run);
  const mods = metaModifiers(cfg, prev.levels);
  const carried = carriedCoins(mods, run.coins);
  const rebirths = prev.rebirths + 1;
  const sameFloorCount = run.maxFloor === prev.lastFloor ? prev.sameFloorCount + 1 : 1;
  const bestFloor = Math.max(prev.bestFloor, run.maxFloor);
  const nextLoreFloor = cfg.loreFloors[prev.loreTold];
  const lore = nextLoreFloor !== undefined && bestFloor >= nextLoreFloor ? nextLoreFloor : null;
  const state: MetaState = {
    ...prev,
    gems: prev.gems + gained.total,
    bestFloor,
    rebirths,
    lastFloor: run.maxFloor,
    sameFloorCount,
    midBossEver: prev.midBossEver || run.midBosses > 0,
    bigBossEver: prev.bigBossEver || run.bigBosses > 0,
    loreTold: prev.loreTold + (lore === null ? 0 : 1),
  };
  return {
    state,
    gained,
    carried,
    firstVisit: rebirths === 1,
    secondVisit: rebirths === 2,
    newBest: rebirths > 1 && run.maxFloor > prev.bestFloor,
    firstMidBoss: !prev.midBossEver && run.midBosses > 0,
    firstBigBoss: !prev.bigBossEver && run.bigBosses > 0,
    sameFloorStreak: sameFloorCount === cfg.sameFloorStreak,
    early: !run.manual && run.maxFloor <= cfg.earlyLossFloor,
    milestone: cfg.countMilestones.includes(rebirths) ? rebirths : null,
    lore,
  };
}

/**
 * ドロスの来店の台詞のきっかけ。いちばん目立つ出来事を1つ選ぶ
 * （dialogue.json の trigger 名）
 */
export function greetingTrigger(o: RebirthOutcome, run: RunSummary): string {
  if (o.firstVisit) return 'dross_first';
  if (o.milestone !== null) return `dross_count_${o.milestone}`;
  if (o.firstBigBoss) return 'dross_firstBigBoss';
  if (o.firstMidBoss) return 'dross_firstMidBoss';
  if (o.sameFloorStreak) return 'dross_sameFloor';
  if (o.newBest) return 'dross_newBest';
  if (run.manual) return 'dross_manual';
  if (o.early) return 'dross_early';
  if (o.secondVisit) return 'dross_second';
  return 'dross_greet';
}

/** 結晶で永久強化を買う。買えなければ null */
export function buyMeta(def: MetaUpgradeDef, state: MetaState): MetaState | null {
  const r = buy(def, state.levels, state.gems);
  if (!r) return null;
  return { ...state, levels: r.levels, gems: r.coins };
}

/** 永久強化の効果を短い文で表す（画面の表示用） */
export function describeMeta(def: MetaUpgradeDef, level: number): string {
  const v = def.valuePerLevel * level;
  switch (def.kind) {
    case 'allUnits':
      return `全ユニット 体力・攻撃 +${Math.round(v * 100)}%`;
    case 'maxUnits':
      return `最大ユニット数 +${v}`;
    case 'baseHp':
      return `拠点の最大体力 +${v}`;
    case 'carryRate':
      return `朝に残る金貨 +${Math.round(v * 100)}%`;
    case 'startFloor':
      return `開始階層 +${v}（最高階層まで）`;
    case 'spins':
      return `1階層で回せる回数 +${v}`;
    case 'idleHours':
      return `放置の上限 +${v} 時間`;
    case 'maxRank':
      return `出せるユニットの最高ランク +${v}（★${2 + v} まで）`;
  }
}
