// ハイスコアの保存（端末の localStorage）。保存できない環境でも止まらないようにする
export function loadBest(storage, key) {
  try {
    const v = parseInt(storage.getItem(key) || '0', 10);
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch (e) {
    return 0;
  }
}

// 新記録なら保存する。戻り値：{ best, isNew }
export function saveBest(storage, key, score) {
  const prev = loadBest(storage, key);
  if (score > prev) {
    try { storage.setItem(key, String(score)); } catch (e) { /* 保存できなくても続ける */ }
    return { best: score, isNew: true };
  }
  return { best: prev, isNew: false };
}

export function getStorage() {
  try {
    const k = '__test__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return window.localStorage;
  } catch (e) {
    const mem = {};
    return { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  }
}
