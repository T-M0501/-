// 金貨で買う強化（その周の中だけ有効）。Phaserに依存しない。
// 転生すると、レベルは0に戻る（金貨の一部だけが朝に残る。src/systems/meta/）

export type UpgradeKind = 'unitLevel' | 'maxUnits' | 'baseHp' | 'autoSpeed' | 'rankChance' | 'prepSpins' | 'skillPower';

/** 値段の決まり（金貨の強化と、結晶の永久強化で共通） */
export interface Priced {
  id: string;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
}

export interface UpgradeDef extends Priced {
  kind: UpgradeKind;
  name: string;
  /** kind が unitLevel のとき、対象のユニット */
  unit?: string;
  /**
   * unitLevel: 1レベルごとの体力・攻撃の上乗せ（0.15 = +15%）
   * maxUnits: 1レベルごとの最大ユニット数の増加
   * baseHp: 1レベルごとの拠点の最大体力の増加
   * autoSpeed: 1レベルごとにオートの待ち時間に掛ける倍率（0.9 = 10%短く）
   * rankChance: 1レベルごとの、ユニットのランクがもう1つ上がる確率（0.04 = +4%）
   * prepSpins: 1レベルごとの、毎階層の準備で回せる回数の増加
   * skillPower: 1レベルごとの、戦闘中の回転で出る技の威力の上乗せ（0.2 = +20%）
   */
  valuePerLevel: number;
}

/** 強化ID → レベル */
export type UpgradeLevels = Record<string, number>;

export interface Modifiers {
  /** ユニットID → 体力・攻撃の倍率 */
  unitMult: Record<string, number>;
  maxUnitsBonus: number;
  baseHpBonus: number;
  /** オートの待ち時間に掛ける倍率 */
  autoTimeMult: number;
  /** ユニットのランクがもう1つ上がる確率 */
  rankChance: number;
  /** 毎階層の準備で回せる回数の増加 */
  prepSpinsBonus: number;
  /** 戦闘中の回転で出る技の威力の倍率 */
  skillMult: number;
}

export function levelOf(levels: UpgradeLevels, id: string): number {
  return levels[id] ?? 0;
}

/** 今のレベルから1つ上げるのに必要な金貨 */
export function costFor(def: Priced, level: number): number {
  return Math.round(def.baseCost * Math.pow(def.costGrowth, level));
}

export function isMaxed(def: Priced, levels: UpgradeLevels): boolean {
  return levelOf(levels, def.id) >= def.maxLevel;
}

export function canBuy(def: Priced, levels: UpgradeLevels, coins: number): boolean {
  return !isMaxed(def, levels) && coins >= costFor(def, levelOf(levels, def.id));
}

/** 買えれば、新しいレベルと残りの金貨を返す。買えなければ null */
export function buy(
  def: Priced,
  levels: UpgradeLevels,
  coins: number,
): { levels: UpgradeLevels; coins: number } | null {
  if (!canBuy(def, levels, coins)) return null;
  const lv = levelOf(levels, def.id);
  return { levels: { ...levels, [def.id]: lv + 1 }, coins: coins - costFor(def, lv) };
}

export function computeModifiers(defs: readonly UpgradeDef[], levels: UpgradeLevels): Modifiers {
  const m: Modifiers = { unitMult: {}, maxUnitsBonus: 0, baseHpBonus: 0, autoTimeMult: 1, rankChance: 0, prepSpinsBonus: 0, skillMult: 1 };
  for (const def of defs) {
    // 古いセーブで上限を超えたレベルがあっても、今の上限までとして扱う
    const lv = Math.min(levelOf(levels, def.id), def.maxLevel);
    switch (def.kind) {
      case 'unitLevel':
        if (def.unit) m.unitMult[def.unit] = (m.unitMult[def.unit] ?? 1) + def.valuePerLevel * lv;
        break;
      case 'maxUnits':
        m.maxUnitsBonus += def.valuePerLevel * lv;
        break;
      case 'baseHp':
        m.baseHpBonus += def.valuePerLevel * lv;
        break;
      case 'autoSpeed':
        m.autoTimeMult *= Math.pow(def.valuePerLevel, lv);
        break;
      case 'rankChance':
        m.rankChance += def.valuePerLevel * lv;
        break;
      case 'prepSpins':
        m.prepSpinsBonus += def.valuePerLevel * lv;
        break;
      case 'skillPower':
        m.skillMult += def.valuePerLevel * lv;
        break;
    }
  }
  return m;
}

/** 強化の効果を短い文で表す（画面の表示用） */
export function describeEffect(def: UpgradeDef, level: number): string {
  switch (def.kind) {
    case 'unitLevel':
      return `体力・攻撃 +${Math.round(def.valuePerLevel * level * 100)}%`;
    case 'maxUnits':
      return `+${def.valuePerLevel * level} 体`;
    case 'baseHp':
      return `最大体力 +${def.valuePerLevel * level}`;
    case 'autoSpeed':
      return `待ち時間 -${Math.round((1 - Math.pow(def.valuePerLevel, level)) * 100)}%`;
    case 'rankChance':
      return `ランクが上がる確率 +${Math.round(def.valuePerLevel * level * 100)}%`;
    case 'prepSpins':
      return `準備の回数 +${def.valuePerLevel * level}`;
    case 'skillPower':
      return `技の威力 +${Math.round(def.valuePerLevel * level * 100)}%`;
  }
}
