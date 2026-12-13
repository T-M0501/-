import type { Levels } from './types';

export const SAVE_VERSION = 1;

/** 倒れても残るもの */
export interface SaveData {
  version: number;
  gems: number;
  potLv: Levels;
  bestDistance: number;
  runs: number;
}

export function emptySave(): SaveData {
  return { version: SAVE_VERSION, gems: 0, potLv: {}, bestDistance: 0, runs: 0 };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/** 読み込んだデータを確かめて、壊れた所は初期値にする */
export function parseSave(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object') return emptySave();
  const r = raw as Record<string, unknown>;
  const potLv: Levels = {};
  if (r.potLv && typeof r.potLv === 'object') {
    for (const [k, v] of Object.entries(r.potLv as Record<string, unknown>)) potLv[k] = Math.floor(num(v));
  }
  // TODO(仕様未定): version が上がったら、ここで古い形から変換する
  return {
    version: SAVE_VERSION,
    gems: Math.floor(num(r.gems)),
    potLv,
    bestDistance: num(r.bestDistance),
    runs: Math.floor(num(r.runs)),
  };
}
