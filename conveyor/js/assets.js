// 絵と音のファイル一覧。assets/images/ や assets/sounds/ に同じ名前のファイルを入れると差し替わる。
// ファイルが無いあいだは、仮の図形や合成した音を使う。
// ※ここを変えたら IMAGES.md も合わせて直す（テストで一致を確認している）

export const IMAGE_DIR = 'assets/images/';
export const SOUND_DIR = 'assets/sounds/';

// where: board＝盤面に描く / screen＝画面（スタート・ゲームオーバー）に表示
export const IMAGES = [
  { key: 'ground',      file: 'ground.png',      w: 256,  h: 256,  transparent: false, where: 'board',  desc: '地面の1マス' },
  { key: 'tile_iron',   file: 'tile_iron.png',   w: 256,  h: 256,  transparent: false, where: 'board',  desc: '鉄の鉱床の1マス' },
  { key: 'tile_copper', file: 'tile_copper.png', w: 256,  h: 256,  transparent: false, where: 'board',  desc: '銅の鉱床の1マス' },
  { key: 'belt',        file: 'belt.png',        w: 256,  h: 256,  transparent: true,  where: 'board',  desc: 'コンベア（上向きに流れる向きで描く）' },
  { key: 'drill',       file: 'drill.png',       w: 256,  h: 256,  transparent: true,  where: 'board',  desc: '採掘機' },
  { key: 'furnace',     file: 'furnace.png',     w: 256,  h: 256,  transparent: true,  where: 'board',  desc: '精錬炉' },
  { key: 'asm',         file: 'asm.png',         w: 256,  h: 256,  transparent: true,  where: 'board',  desc: '組立機' },
  { key: 'hub',         file: 'hub.png',         w: 512,  h: 512,  transparent: true,  where: 'board',  desc: '出荷所（2×2マス分）' },
  { key: 'ore_i',       file: 'ore_i.png',       w: 128,  h: 128,  transparent: true,  where: 'board',  desc: '鉄鉱石' },
  { key: 'ore_c',       file: 'ore_c.png',       w: 128,  h: 128,  transparent: true,  where: 'board',  desc: '銅鉱石' },
  { key: 'plate',       file: 'plate.png',       w: 128,  h: 128,  transparent: true,  where: 'board',  desc: '鉄板' },
  { key: 'wire',        file: 'wire.png',        w: 128,  h: 128,  transparent: true,  where: 'board',  desc: '銅線' },
  { key: 'chip',        file: 'chip.png',        w: 128,  h: 128,  transparent: true,  where: 'board',  desc: '回路' },
  { key: 'title_bg',    file: 'title_bg.png',    w: 1080, h: 1920, transparent: false, where: 'screen', desc: 'スタート画面の背景' },
  { key: 'title_logo',  file: 'title_logo.png',  w: 1024, h: 512,  transparent: true,  where: 'screen', desc: 'タイトルロゴ' },
  { key: 'mascot',      file: 'mascot.png',      w: 512,  h: 512,  transparent: true,  where: 'screen', desc: '団長（案内役のキャラクター）' },
];

export const SOUNDS = [
  'place', 'belt', 'rotate', 'remove', 'error', 'deliver', 'deliver_big', 'order', 'warn', 'start', 'gameover', 'bgm',
];

// 盤面用の画像を読み込む。読み込めた物だけ sprites に入る
export function loadBoardImages(sprites, onChange) {
  for (const im of IMAGES) {
    if (im.where !== 'board') continue;
    const img = new Image();
    img.onload = () => { sprites[im.key] = img; if (onChange) onChange(im.key); };
    img.src = IMAGE_DIR + im.file;
  }
}

// 画面用の画像（<img data-img="key">）。読み込めなければ隠して、仮の表示（data-fallback="key"）を出す
export function bindScreenImages(root) {
  root.querySelectorAll('img[data-img]').forEach((el) => {
    const def = IMAGES.find((i) => i.key === el.dataset.img);
    if (!def) return;
    const fallbacks = root.querySelectorAll(`[data-fallback="${def.key}"]`);
    el.hidden = true;
    el.onload = () => { el.hidden = false; fallbacks.forEach((f) => { f.hidden = true; }); };
    el.onerror = () => { el.hidden = true; };
    el.src = IMAGE_DIR + def.file;
  });
}
