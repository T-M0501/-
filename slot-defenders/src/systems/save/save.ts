// セーブデータの形と、読み込んだデータの確認。Phaserにも IndexedDB にも依存しない。
// 保存の仕方（どこに置くか）は src/save/ にある。

import { newMetaState, type MetaState } from '../meta/meta';
import { MODES, type MachineState } from '../slot/machine';
import type { BonusType } from '../slot/slot';
import type { UpgradeLevels } from '../upgrade/upgrades';

/**
 * 版の履歴
 * 1: S7 の最初の形
 * 2: 周の途中にスロットの内部状態（slot）、周の外に設定（settings）を追加
 */
export const SAVE_VERSION = 2;

/** 転生しても消えない設定（音量は 0〜1） */
export interface Settings {
  sfx: number;
  bgm: number;
}

/** 読み込むときに使う、データ側の決まり */
export interface ParseOptions {
  defaultSettings: Settings;
  /** あり得るステージのID（知らないステージなら、スロットの状態は捨てる） */
  stages: readonly string[];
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
  /** スロットの内部状態（無ければ初期状態から） */
  slot: MachineState | null;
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

const BONUS: readonly BonusType[] = ['big', 'reg'];
const bonusType = (v: unknown): BonusType | null => (BONUS.includes(v as BonusType) ? (v as BonusType) : null);

function slot(v: unknown, stages: readonly string[]): MachineState | null {
  if (!isObj(v)) return null;
  const mode = MODES.find((m) => m === v.mode);
  if (!mode || typeof v.stage !== 'string' || !stages.includes(v.stage)) return null;
  let bonusGame: MachineState['bonusGame'] = null;
  if (isObj(v.bonusGame)) {
    const type = bonusType(v.bonusGame.type);
    const left = int(v.bonusGame.spinsLeft, 0);
    if (type && left > 0) bonusGame = { type, spinsLeft: left };
  }
  return {
    mode,
    stage: v.stage,
    carried: bonusType(v.carried),
    noticed: v.noticed === true,
    preludeLeft: int(v.preludeLeft, 0),
    preludeReal: v.preludeReal === true,
    pendingNotice: v.pendingNotice === true,
    gamesSinceBonus: int(v.gamesSinceBonus, 0),
    bonusGame,
    // 古いセーブには無い。無ければ読み込んだあとに、そのモードの決まった回転数から数え直す
    ...(typeof v.modeLeft === 'number' ? { modeLeft: int(v.modeLeft, 0) } : {}),
  };
}

const vol = (v: unknown, def: number): number => Math.min(1, Math.max(0, num(v, def)));

function settings(v: unknown, def: Settings): Settings {
  if (!isObj(v)) return { ...def };
  return { sfx: vol(v.sfx, def.sfx), bgm: vol(v.bgm, def.bgm) };
}

function run(v: unknown, stages: readonly string[]): RunSave | null {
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
    slot: slot(v.slot, stages),
  };
}

/**
 * 保存されていたものを確かめて、SaveData にする。
 * 形が壊れている項目は初期値にする。読めないとき（無い、知らない版）は null
 */
export function parseSave(raw: unknown, opt: ParseOptions): SaveData | null {
  if (!isObj(raw)) return null;
  const version = num(raw.version, 0);
  // 版1は、足りない項目（slot、settings）を初期値で埋めて読む
  if (version !== 1 && version !== SAVE_VERSION) return null;
  return {
    version: SAVE_VERSION,
    savedAt: num(raw.savedAt, 0),
    meta: meta(raw.meta),
    seen: Array.isArray(raw.seen) ? raw.seen.filter((x): x is string => typeof x === 'string') : [],
    carry: int(raw.carry, 0),
    run: run(raw.run, opt.stages),
    settings: settings(raw.settings, opt.defaultSettings),
  };
}

export function makeSave(p: Omit<SaveData, 'version'>): SaveData {
  return { version: SAVE_VERSION, ...p };
}
