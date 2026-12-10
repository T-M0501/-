// 演出の抽選。実機と同じく、出目ではなく「内部抽選の結果」から選ぶ。
// だから図柄を取りこぼしても演出は出るし、演出の種類でボーナスの期待度が変わる。
import type { Rng } from '../rng';
import { weightedPick, type MachineEvent, type SpinPlan } from './machine';

/** 演出を選ぶときの、この回転の状況 */
export type Situation = 'hazure' | 'small' | 'rare' | 'bonus' | 'bonusGame';
export const SITUATIONS: readonly Situation[] = ['hazure', 'small', 'rare', 'bonus', 'bonusGame'];

export type EffectEvent =
  | { type: 'strike'; fraction: number; bossFraction: number }
  | { type: 'reinforcement'; unit: string; tier: number }
  | { type: 'enemyReinforce'; count: number }
  | { type: 'heal'; allyFraction: number; baseFraction: number }
  | { type: 'none' };

export interface EffectDef {
  id: string;
  name: string;
  banner: string;
  color: string;
  /** カットインの絵（なければ文字だけ） */
  image?: string;
  weights: Record<Situation, number>;
  event: EffectEvent;
}

export interface PresentationConfig {
  /** 状況ごとの、演出が起きる確率 */
  fireChance: Record<Situation, number>;
  /** 手で回したときの、起きる確率の倍率（釜が張りきる） */
  manualChanceMult: number;
  effects: EffectDef[];
}

/** この回転の状況を決める。ボーナスが当たった回が一番強い */
export function situationOf(plan: SpinPlan, inBonusGame: boolean, rareRoles: ReadonlySet<string>): Situation {
  if (inBonusGame) return 'bonusGame';
  if (plan.events.some((e: MachineEvent) => e.type === 'flag')) return 'bonus';
  if (plan.small && rareRoles.has(plan.small)) return 'rare';
  if (plan.small) return 'small';
  return 'hazure';
}

/** 演出を1つ選ぶ（起きなければ null） */
export function pickEffect(cfg: PresentationConfig, situation: Situation, manual: boolean, rng: Rng): EffectDef | null {
  const chance = Math.min(1, cfg.fireChance[situation] * (manual ? cfg.manualChanceMult : 1));
  if (!rng.chance(chance)) return null;
  const weights: Record<string, number> = {};
  for (const e of cfg.effects) weights[e.id] = e.weights[situation] ?? 0;
  if (Object.values(weights).every((w) => w <= 0)) return null;
  const id = weightedPick(rng, weights);
  return cfg.effects.find((e) => e.id === id) ?? null;
}
