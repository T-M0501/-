/**
 * 1回まわすごとに払う金貨と、1階層で回せる回数。
 * 階層の始め（準備）に決まった回数だけ回せる。値段は1回ごとに上がり、次の階層で元に戻る（深い階層ほど高い）。
 * 使わなかった回数は、戦闘が始まると消える。
 */
export interface SpinCostConfig {
  /** 階層1の、最初の1回の値段 */
  base: number;
  /** 同じ階層で1回まわすごとに、最初の値段の何倍ずつ上がるか（0.5 なら 10→15→20…） */
  perSpin: number;
  /** 階層が1つ深くなるごとに、値段が何倍ずつ上がるか（0.06 なら 6%） */
  floorGrowth: number;
  /** 金貨が足りず、戦場に味方が1体もいないときは無料で回せる（詰まないように） */
  rescueWhenNoUnits: boolean;
  /** 戦闘中の回転（技が出る）：1回の値段（階層の倍率を掛ける。回しても上がらない、回数の制限なし） */
  battle: { base: number; autoReserve: number };
}

/** 階層による倍率。値段だけでなく、スロットや敵で入る金貨にも掛ける */
export function floorCoinScale(cfg: SpinCostConfig, floor: number): number {
  return Math.pow(1 + cfg.floorGrowth, Math.max(0, floor - 1));
}

/** その階層で used 回まわしたあとの、次の1回の値段 */
export function spinPrice(cfg: SpinCostConfig, floor: number, used: number): number {
  const f = floorCoinScale(cfg, floor);
  return Math.max(1, Math.round(cfg.base * f * (1 + cfg.perSpin * Math.max(0, used))));
}

export interface SpinChargeInput {
  floor: number;
  /** この階層で回した回数 */
  used: number;
  /** この階層で、あと何回まわせるか */
  left: number;
  coins: number;
  /** 戦場にいる味方の数 */
  allies: number;
  /** 戦闘中か（戦闘中は技の回転：値段は一定、回数の制限なし） */
  battle?: boolean;
}

export interface SpinCharge {
  /** 回せるか */
  ok: boolean;
  /** 払う金貨（無料なら0） */
  cost: number;
  /** ふつうの値段（無料のときも表示に使う） */
  price: number;
  /** 回せない理由 */
  reason: 'noSpins' | 'noCoins' | null;
  /** 無料になった（味方がいなくて金貨も足りない） */
  rescue: boolean;
}

/** 次の1回に払うものを決める */
export function spinCharge(cfg: SpinCostConfig, s: SpinChargeInput): SpinCharge {
  if (s.battle) {
    const price = battleSpinPrice(cfg, s.floor);
    const ok = s.coins >= price;
    return { ok, cost: price, price, reason: ok ? null : 'noCoins', rescue: false };
  }
  const price = spinPrice(cfg, s.floor, s.used);
  if (s.left <= 0) return { ok: false, cost: price, price, reason: 'noSpins', rescue: false };
  if (s.coins >= price) return { ok: true, cost: price, price, reason: null, rescue: false };
  if (cfg.rescueWhenNoUnits && s.allies <= 0) return { ok: true, cost: 0, price, reason: null, rescue: true };
  return { ok: false, cost: price, price, reason: 'noCoins', rescue: false };
}

/** 戦闘中の1回の値段 */
export function battleSpinPrice(cfg: SpinCostConfig, floor: number): number {
  return Math.max(1, Math.round(cfg.battle.base * floorCoinScale(cfg, floor)));
}

/**
 * オートが戦闘中に回してよいか：払ったあとも、次の階層の準備の最初の autoReserve 回分の金貨が残るときだけ
 * （技で使い切って、準備で回せなくならないように）
 */
export function autoMayBattleSpin(cfg: SpinCostConfig, floor: number, coins: number): boolean {
  let keep = 0;
  for (let i = 0; i < cfg.battle.autoReserve; i++) keep += spinPrice(cfg, floor + 1, i);
  return coins - battleSpinPrice(cfg, floor) >= keep;
}
