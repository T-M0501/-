// セーブデータを IndexedDB に置く（ラッパーは idb）。
// プライベートモードなどで使えないときは、保存せずに遊べるようにする（エラーで止めない）。
import { openDB, type IDBPDatabase } from 'idb';
import audioData from '../../data/audio.json';
import unitData from '../../data/units.json';
import rarityData from '../../data/rarity.json';
import { parseSave, type SaveData } from '../systems/save/save';

const DB_NAME = 'seventh-hour';
const STORE = 'save';
const KEY = 'main';

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB(DB_NAME, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
    },
  });
  return dbPromise;
}

export async function loadSave(): Promise<SaveData | null> {
  try {
    return parseSave(await (await db()).get(STORE, KEY), {
      defaultSettings: audioData.defaults,
      units: unitData.units.map((u) => u.id),
      maxTier: rarityData.names.length - 1,
    });
  } catch (e) {
    console.warn('セーブを読めなかった', e);
    return null;
  }
}

/** 書き込みが重ならないよう、前の書き込みが終わってから次を書く */
let chain: Promise<void> = Promise.resolve();

export function writeSave(data: SaveData): Promise<void> {
  chain = chain
    .then(async () => {
      await (await db()).put(STORE, data, KEY);
    })
    .catch((e) => console.warn('セーブできなかった', e));
  return chain;
}

export async function clearSave(): Promise<void> {
  try {
    await (await db()).delete(STORE, KEY);
  } catch (e) {
    console.warn('セーブを消せなかった', e);
  }
}
