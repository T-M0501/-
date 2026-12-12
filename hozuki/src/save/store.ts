import { emptySave, parseSave, type SaveData } from '../systems/save';

const KEY = 'hozuki-save';

/** 端末のブラウザに保存する（localStorage。容量が小さいデータなのでこれで足りる） */
export function loadSave(): SaveData {
  try {
    const s = localStorage.getItem(KEY);
    return s ? parseSave(JSON.parse(s)) : emptySave();
  } catch {
    return emptySave();
  }
}

export function writeSave(data: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // 保存できない環境（プライベートブラウズなど）でも遊べるようにする
  }
}
