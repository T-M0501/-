// シーンをまたいで残すもの（転生しても消えないもの）。Phaserの registry に置く。
// TODO(仕様未定): S7のセーブで、ここに置いたもの（結晶・永久強化・出した台詞）を IndexedDB に保存する
import type Phaser from 'phaser';
import dialogueData from '../../data/dialogue.json';
import { DialogueBook, type DialogueLine } from '../systems/dialogue/dialogue';
import { newMetaState, type MetaState } from '../systems/meta/meta';

const META = 'meta';
const BOOK = 'book';
const CARRY = 'carryCoins';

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
