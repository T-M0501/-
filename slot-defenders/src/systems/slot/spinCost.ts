/**
 * 1回まわすごとに払うコイン。
 * 同じ階層の中で回すほど値段が上がり、次の階層で元に戻る（深い階層ほど高い）。
 */
export interface SpinCostConfig {
  /** 階層1の、最初の1回の値段 */
  base: number;
  /** 同じ階層で1回まわすごとに、最初の値段の何倍ずつ上がるか */
  perSpin: number;
  /** 階層が1つ深くなるごとに、値段が何倍ずつ上がるか（0.06 なら 6%） */
  floorGrowth: number;
  /** 再始動（リプレイ）がそろった次の回は無料 */
  freeReplay: boolean;
  /** ボーナス中は無料 */
  freeInBonus: boolean;
  /** コインが足りず、戦場に味方が1体もいないときは無料で回せる（詰まないように） */
  rescueWhenNoUnits: boolean;
  /** コインが足りず、準備中（敵が来ないのでコインが入らない）のときは無料で回せる */
  rescueInPrep: boolean;
}

/** その階層で paidSpins 回払ったあとの、次の1回の値段 */
export function spinPrice(cfg: SpinCostConfig, floor: number, paidSpins: number): number {
  const f = Math.pow(1 + cfg.floorGrowth, Math.max(0, floor - 1));
  return Math.max(1, Math.round(cfg.base * f * (1 + cfg.perSpin * Math.max(0, paidSpins))));
}

export interface SpinChargeInput {
  floor: number;
  paidSpins: number;
  coins: number;
  /** 前の回で再始動がそろった */
  replay: boolean;
  inBonus: boolean;
  /** 戦場にいる味方の数 */
  allies: number;
  /** 準備中か */
  inPrep: boolean;
}

export interface SpinCharge {
  /** 回せるか */
  ok: boolean;
  /** 払うコイン（無料なら0） */
  cost: number;
  /** ふつうの値段（無料のときも表示に使う） */
  price: number;
  /** 値段を上げる回として数えるか（無料の回は数えない） */
  counts: boolean;
  /** 無料になった理由 */
  free: 'replay' | 'bonus' | 'rescue' | null;
}

/** 次の1回に払うものを決める */
export function spinCharge(cfg: SpinCostConfig, s: SpinChargeInput): SpinCharge {
  const price = spinPrice(cfg, s.floor, s.paidSpins);
  const free = (reason: SpinCharge['free']): SpinCharge => ({ ok: true, cost: 0, price, counts: false, free: reason });
  if (cfg.freeReplay && s.replay) return free('replay');
  if (cfg.freeInBonus && s.inBonus) return free('bonus');
  if (s.coins >= price) return { ok: true, cost: price, price, counts: true, free: null };
  if (cfg.rescueWhenNoUnits && s.allies <= 0) return free('rescue');
  if (cfg.rescueInPrep && s.inPrep) return free('rescue');
  return { ok: false, cost: price, price, counts: false, free: null };
}
