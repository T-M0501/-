import type { Rng } from '../rng';
import { weightedPick, type SpinPlan } from './machine';

/**
 * レバーを叩いた時点の予告（台のランプ・リール窓の光の色と、汽笛の回数）。
 * 役はレバーの時点で決まっているので、その結果から色を選ぶ。色が強いほど期待できる。
 * 背景の色はステージ（モードの示唆）に使っているので、予告には使わない。
 */
export type PreviewColor = 'blue' | 'green' | 'red' | 'gold';

/** 予告の場面。gold は即告知の回と天井だけ */
export type PreviewCase = 'none' | 'weakRare' | 'strongRare' | 'bonus' | 'gold';

export interface PreviewConfig {
  /** 弱いレア役・強いレア役の役ID */
  weakRare: string[];
  strongRare: string[];
  /** 場面ごとの色の重み（"none" は予告なし） */
  weights: Record<PreviewCase, Partial<Record<PreviewColor | 'none', number>>>;
}

export interface PreviewInput {
  plan: SpinPlan;
  inBonusGame: boolean;
  /** この回の終わりに即告知する（当たってすぐ知らせる回） */
  noticeNow: boolean;
}

/** その回の場面 */
export function previewCase(cfg: PreviewConfig, s: PreviewInput): PreviewCase | null {
  if (s.inBonusGame) return null;
  const ev = s.plan.events;
  if (ev.some((e) => e.type === 'notice' && e.ceiling)) return 'gold';
  if (ev.some((e) => e.type === 'flag')) return s.noticeNow ? 'gold' : 'bonus';
  const small = s.plan.small;
  if (small && cfg.strongRare.includes(small)) return 'strongRare';
  if (small && cfg.weakRare.includes(small)) return 'weakRare';
  return 'none';
}

/** 予告の色を選ぶ（出さないときは null） */
export function pickPreview(cfg: PreviewConfig, s: PreviewInput, rng: Rng): PreviewColor | null {
  const c = previewCase(cfg, s);
  if (!c) return null;
  const w = cfg.weights[c];
  if (!w || Object.values(w).every((v) => !v || v <= 0)) return null;
  const pick = weightedPick(rng, w as Record<string, number>);
  return pick === 'none' ? null : (pick as PreviewColor);
}
