// 演出の抽選。出目の良さ（揃った線・大当たり）で、起きやすさと種類が変わる。
import { weightedPick, type Rng } from '../rng';
import type { SpinResult } from './slot';

/** 演出を選ぶときの、この回転の状況 */
export type Situation = 'hazure' | 'small' | 'rare' | 'bonus';
export const SITUATIONS: readonly Situation[] = ['hazure', 'small', 'rare', 'bonus'];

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
  effects: EffectDef[];
}

/** この回の状況を決める。大当たり・7の線が一番強い。2本以上揃うと珍しい回 */
export function situationOf(result: Pick<SpinResult, 'lineWins' | 'wildLines' | 'jackpot'>): Situation {
  if (result.jackpot || result.wildLines > 0) return 'bonus';
  if (result.lineWins.length >= 2) return 'rare';
  if (result.lineWins.length === 1) return 'small';
  return 'hazure';
}

/** 演出を1つ選ぶ（起きなければ null） */
export function pickEffect(cfg: PresentationConfig, situation: Situation, rng: Rng): EffectDef | null {
  if (!rng.chance(Math.min(1, cfg.fireChance[situation]))) return null;
  const weights: Record<string, number> = {};
  for (const e of cfg.effects) weights[e.id] = e.weights[situation] ?? 0;
  if (Object.values(weights).every((w) => w <= 0)) return null;
  const id = weightedPick(rng, weights);
  return cfg.effects.find((e) => e.id === id) ?? null;
}
