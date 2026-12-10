import layout from '../../data/layout.json';

/**
 * 画面の文字の書体。
 * 端末の書体に任せると、Android では中国語の字形（「強」「闘」など）になることがあるので、
 * 日本語の書体（Noto Sans JP を使う文字だけに切り出したもの）を同梱して使う。
 */
const f = layout.font;
export const FONT = `"${f.family}", ${f.fallback}`;

/** 書体を読み込む。読めない・遅いときは、そのまま端末の書体で始める */
export async function loadFont(): Promise<void> {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  try {
    const face = new FontFace(f.family, `url(${f.url})`);
    const loaded = face.load().then((ff) => {
      document.fonts.add(ff);
    });
    await Promise.race([loaded, new Promise((r) => setTimeout(r, f.loadTimeoutMs))]);
  } catch {
    // 読めなくても遊べるようにする
  }
}
