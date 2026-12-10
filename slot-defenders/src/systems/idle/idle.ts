// 放置中の収入。Phaserに依存しない。
// 「最後にクリアした階層を、secondsPerFloor 秒ごとに周回した」ものとして、
// 敵が落とすコインの期待値から計算する（スロットの小役のぶんは入れない）。

import { enemyCountForFloor, floorScale, type BattleConfig, type EnemyDef } from '../battle/battle';

export interface IdleConfig {
  /** 1階層を周回するのにかかる秒数 */
  secondsPerFloor: number;
  /** 手で遊ぶのに比べた効率（0.5 = 半分） */
  efficiency: number;
  /** 放置の上限（時間）。永久強化で増える */
  maxHours: number;
  /** これより短い離席では、放置の収入を出さない */
  minAwaySeconds: number;
  /** 自動で保存する間隔 */
  autosaveMs: number;
  /** 起動したとき、階層の表示と重ならないよう、放置の収入の表示を遅らせる */
  startBannerDelayMs: number;
}

/** その階層を1回クリアしたときに、敵から得られるコインの期待値 */
export function expectedCoinsPerFloor(cfg: BattleConfig, enemies: readonly EnemyDef[], floor: number): number {
  const pool = enemies.filter((e) => e.fromFloor <= floor);
  const total = pool.reduce((s, e) => s + e.weight, 0);
  if (total <= 0) return 0;
  const scale = floorScale(cfg, floor).coins;
  // 敵ごとのコインは四捨五入されるので、それに合わせる
  const avg = pool.reduce((s, e) => s + e.weight * Math.round(e.coins * scale), 0) / total;
  return avg * enemyCountForFloor(cfg, floor);
}

/** 放置で周回したものとみなす階層。周回中ならその階層、そうでなければ1つ前（最後にクリアした階層） */
export function idleFloor(floor: number, farming: boolean): number {
  return Math.max(1, farming ? floor : floor - 1);
}

export interface IdleResult {
  coins: number;
  /** 収入の計算に使った秒数（上限で切ったあと） */
  seconds: number;
  /** 離れていた秒数 */
  awaySeconds: number;
  /** 上限に届いていた */
  capped: boolean;
}

/**
 * 離れていた時間から、放置の収入を計算する。
 * 時計が戻っていた（マイナス）ときや、短すぎる離席では0
 */
export function idleIncome(
  cfg: IdleConfig,
  coinsPerFloor: number,
  awayMs: number,
  extraHours = 0,
): IdleResult {
  const awaySeconds = Math.max(0, Math.floor(awayMs / 1000));
  if (awaySeconds < cfg.minAwaySeconds) return { coins: 0, seconds: 0, awaySeconds, capped: false };
  const capSeconds = (cfg.maxHours + extraHours) * 3600;
  const seconds = Math.min(awaySeconds, capSeconds);
  const coins = Math.floor((coinsPerFloor * cfg.efficiency * seconds) / cfg.secondsPerFloor);
  return { coins, seconds, awaySeconds, capped: awaySeconds > capSeconds };
}
