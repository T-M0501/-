// セーブデータの形と、読み込んだデータの確認。Phaserにも IndexedDB にも依存しない。
// 保存の仕方（どこに置くか）は src/save/ にある。

import { newMetaState, type MetaState } from '../meta/meta';
import type { UpgradeLevels } from '../upgrade/upgrades';

/**
 * 版の履歴
 * 1: S7 の最初の形
 * 2: 周の途中にスロットの内部状態（slot）、周の外に設定（settings）を追加
 * 3: スロットの内部状態をやめ、階層をまたいで残るユニット（allies）を追加（版1・2も読める。slot は捨てる）
 */
export const SAVE_VERSION = 3;

/** 転生しても消えない設定（音量は 0〜1） */
export interface Settings {
  sfx: number;
  bgm: number;
}

/** 読み込むときに使う、データ側の決まり */
export interface ParseOptions {
  defaultSettings: Settings;
  /** あり得るユニットのID（知らないユニットは捨てる） */
  units: readonly string[];
  /** ランクの上限 */
  maxTier: number;
}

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
  /** 階層をまたいで残るユニット（行軍では使わない） */
  allies: SavedAlly[];
  /** 行軍：届いた距離・中継の釜の位置・始めた位置（m）、排出の天井の数え */
  distanceM?: number;
  relayM?: number;
  runStartM?: number;
  sinceHigh?: number;
}

/** 残るユニット：種類・ランク・吸収で強くなった倍率 */
export interface SavedAlly {
  kind: string;
  tier: number;
  boost: number;
}

export interface SaveData {
  version: number;
  /** 保存した時刻（ミリ秒）。放置の収入の計算に使う */
  savedAt: number;
  meta: MetaState;
  /** 出した台詞のID（一度きりの台詞を二度出さないため） */
  seen: string[];
  /** 朝に持ち越す金貨（零時質店にいるあいだに閉じたとき用） */
  carry: number;
  /** 周の途中なら、その状態。零時質店にいるあいだは null */
  run: RunSave | null;
  settings: Settings;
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

function allies(v: unknown, opt: ParseOptions): SavedAlly[] {
  if (!Array.isArray(v)) return [];
  const out: SavedAlly[] = [];
  for (const a of v) {
    if (!isObj(a) || typeof a.kind !== 'string' || !opt.units.includes(a.kind)) continue;
    out.push({ kind: a.kind, tier: Math.min(opt.maxTier, int(a.tier, 1, 1)), boost: Math.max(1, num(a.boost, 1)) });
  }
  return out;
}

const vol = (v: unknown, def: number): number => Math.min(1, Math.max(0, num(v, def)));

function settings(v: unknown, def: Settings): Settings {
  if (!isObj(v)) return { ...def };
  return { sfx: vol(v.sfx, def.sfx), bgm: vol(v.bgm, def.bgm) };
}

function run(v: unknown, opt: ParseOptions): RunSave | null {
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
    allies: allies(v.allies, opt),
    ...(typeof v.distanceM === 'number' ? { distanceM: int(v.distanceM, 0) } : {}),
    ...(typeof v.relayM === 'number' ? { relayM: int(v.relayM, 0) } : {}),
    ...(typeof v.runStartM === 'number' ? { runStartM: int(v.runStartM, 0) } : {}),
    ...(typeof v.sinceHigh === 'number' ? { sinceHigh: int(v.sinceHigh, 0) } : {}),
  };
}

/**
 * 保存されていたものを確かめて、SaveData にする。
 * 形が壊れている項目は初期値にする。読めないとき（無い、知らない版）は null
 */
export function parseSave(raw: unknown, opt: ParseOptions): SaveData | null {
  if (!isObj(raw)) return null;
  const version = num(raw.version, 0);
  // 古い版は、足りない項目（settings、allies）を初期値で埋めて読む。版2のスロットの状態は捨てる
  if (version !== 1 && version !== 2 && version !== SAVE_VERSION) return null;
  return {
    version: SAVE_VERSION,
    savedAt: num(raw.savedAt, 0),
    meta: meta(raw.meta),
    seen: Array.isArray(raw.seen) ? raw.seen.filter((x): x is string => typeof x === 'string') : [],
    carry: int(raw.carry, 0),
    run: run(raw.run, opt),
    settings: settings(raw.settings, opt.defaultSettings),
  };
}

export function makeSave(p: Omit<SaveData, 'version'>): SaveData {
  return { version: SAVE_VERSION, ...p };
}
