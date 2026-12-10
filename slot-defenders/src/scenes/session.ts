// シーンをまたいで残すもの（転生しても消えないもの）。Phaserの registry に置く。
// ここに置いたもの（結晶・永久強化・出した台詞・持ち越すコイン）と周の途中の状態を、IndexedDB に保存する。
import type Phaser from 'phaser';
import dialogueData from '../../data/dialogue.json';
import { DialogueBook, type DialogueLine } from '../systems/dialogue/dialogue';
import { newMetaState, type MetaState } from '../systems/meta/meta';
import audioData from '../../data/audio.json';
import { makeSave, type RunSave, type SaveData, type Settings } from '../systems/save/save';
import { writeSave } from '../save/store';

const META = 'meta';
const BOOK = 'book';
const CARRY = 'carryCoins';
const LOADED_RUN = 'loadedRun';
const SETTINGS = 'settings';

export function getMeta(reg: Phaser.Data.DataManager): MetaState {
  return (reg.get(META) as MetaState | undefined) ?? newMetaState();
}

export function setMeta(reg: Phaser.Data.DataManager, s: MetaState): void {
  reg.set(META, s);
}

/** 台詞帳（一度きりの台詞を、転生しても二度出さないため） */
export function getBook(reg: Phaser.Data.DataManager): DialogueBook {
  let b = reg.get(BOOK) as DialogueBook | undefined;
  if (!b) {
    b = new DialogueBook(dialogueData.lines as DialogueLine[]);
    reg.set(BOOK, b);
  }
  return b;
}

export function setCarry(reg: Phaser.Data.DataManager, coins: number): void {
  reg.set(CARRY, coins);
}

/** 朝に持ち越したコインを受け取る（受け取ると0に戻る） */
export function takeCarry(reg: Phaser.Data.DataManager): number {
  const c = (reg.get(CARRY) as number | undefined) ?? 0;
  reg.set(CARRY, 0);
  return c;
}

/** 起動したときに読んだセーブを registry に置く */
export function applyLoaded(reg: Phaser.Data.DataManager, save: SaveData): void {
  setMeta(reg, save.meta);
  getBook(reg).restoreSeen(save.seen);
  setCarry(reg, save.carry);
  setSettings(reg, save.settings);
  if (save.run) reg.set(LOADED_RUN, { run: save.run, savedAt: save.savedAt });
}

/** 起動時に読んだ周の途中の状態を受け取る（受け取ると消える）。保存した時刻つき */
export function takeLoadedRun(reg: Phaser.Data.DataManager): { run: RunSave; savedAt: number } | null {
  const r = (reg.get(LOADED_RUN) as { run: RunSave; savedAt: number } | undefined) ?? null;
  reg.set(LOADED_RUN, null);
  return r;
}

/** 今の状態を保存する。run は周の途中なら渡し、零時質店では null */
export function persist(reg: Phaser.Data.DataManager, run: RunSave | null): Promise<void> {
  return writeSave(
    makeSave({
      savedAt: Date.now(),
      meta: getMeta(reg),
      seen: getBook(reg).seenIds,
      carry: (reg.get(CARRY) as number | undefined) ?? 0,
      run,
      settings: getSettings(reg),
    }),
  );
}

/** 音量などの設定（転生しても消えない） */
export function getSettings(reg: Phaser.Data.DataManager): Settings {
  return (reg.get(SETTINGS) as Settings | undefined) ?? { ...audioData.defaults };
}

export function setSettings(reg: Phaser.Data.DataManager, s: Settings): void {
  reg.set(SETTINGS, s);
}
