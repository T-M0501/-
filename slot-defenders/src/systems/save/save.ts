// セーブデータの形と、読み込んだデータの確認。Phaserにも IndexedDB にも依存しない。
// 保存の仕方（どこに置くか）は src/save/ にある。

import { newMetaState, type MetaState } from '../meta/meta';
import type { UpgradeLevels } from '../upgrade/upgrades';

export const SAVE_VERSION = 1;

/** 周の途中の状態（階層の途中の戦場は保存せず、階層の始めからやり直す） */
export interface RunSave {
  floor: number;
  farming: boolean;
  coins: number;
  levels: UpgradeLevels;
  runMaxFloor: number;
  runStartFloor: number;
  midKills: number;
  bigKills: number;
}

export interface SaveData {
  version: number;
  /** 保存した時刻（ミリ秒）。放置の収入の計算に使う */
  savedAt: number;
  meta: MetaState;
  /** 出した台詞のID（一度きりの台詞を二度出さないため） */
  seen: string[];
  /** 朝に持ち越すコイン（零時質店にいるあいだに閉じたとき用） */
  carry: number;
  /** 周の途中なら、その状態。零時質店にいるあいだは null */
  run: RunSave | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def);
const int = (v: unknown, def: number, min = 0): number => Math.max(min, Math.floor(num(v, def)));

function levels(v: unknown): UpgradeLevels {
  const out: UpgradeLevels = {};
  if (!isObj(v)) return out;
  for (const [k, lv] of Object.entries(v)) {
    const n = int(lv, 0);
    if (n > 0) out[k] = n;
  }
  return out;
}

function meta(v: unknown): MetaState {
  const d = newMetaState();
  if (!isObj(v)) return d;
  return {
    gems: int(v.gems, d.gems),
    levels: levels(v.levels),
    bestFloor: int(v.bestFloor, d.bestFloor, 1),
    rebirths: int(v.rebirths, d.rebirths),
    lastFloor: int(v.lastFloor, d.lastFloor),
    sameFloorCount: int(v.sameFloorCount, d.sameFloorCount),
    midBossEver: v.midBossEver === true,
    bigBossEver: v.bigBossEver === true,
    loreTold: int(v.loreTold, d.loreTold),
  };
}

function run(v: unknown): RunSave | null {
  if (!isObj(v)) return null;
  const floor = int(v.floor, 1, 1);
  return {
    floor,
    farming: v.farming === true,
    coins: int(v.coins, 0),
    levels: levels(v.levels),
    runMaxFloor: Math.max(floor, int(v.runMaxFloor, floor, 1)),
    runStartFloor: int(v.runStartFloor, 1, 1),
    midKills: int(v.midKills, 0),
    bigKills: int(v.bigKills, 0),
  };
}

/**
 * 保存されていたものを確かめて、SaveData にする。
 * 形が壊れている項目は初期値にする。読めないとき（無い、知らない版）は null
 */
export function parseSave(raw: unknown): SaveData | null {
  if (!isObj(raw)) return null;
  const version = num(raw.version, 0);
  // TODO(仕様未定): 版が上がったら、ここで古い形から変換する
  if (version !== SAVE_VERSION) return null;
  return {
    version: SAVE_VERSION,
    savedAt: num(raw.savedAt, 0),
    meta: meta(raw.meta),
    seen: Array.isArray(raw.seen) ? raw.seen.filter((x): x is string => typeof x === 'string') : [],
    carry: int(raw.carry, 0),
    run: run(raw.run),
  };
}

export function makeSave(p: Omit<SaveData, 'version'>): SaveData {
  return { version: SAVE_VERSION, ...p };
}
