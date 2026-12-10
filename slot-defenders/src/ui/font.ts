import layout from '../../data/layout.json';

/**
 * 画面の文字の書体。
 * 端末の書体に任せると、Android では中国語の字形（「強」「闘」など）になることがあるので、
 * 日本語の書体（使う文字だけに切り出したもの）を同梱して使う。
 * 本文は Noto Sans JP（ゴシック）、見出し・数字・ボタンは しっぽり明朝 B1 の極太。
 */
const f = layout.font;
export const FONT = `"${f.family}", ${f.fallback}`;
/** 見出し・数字・ボタンの書体 */
export const FONT_DISPLAY = `"${f.displayFamily}", ${f.displayFallback}`;

async function load(family: string, url: string): Promise<void> {
  const face = await new FontFace(family, `url(${url})`).load();
  document.fonts.add(face);
}

/** 書体を読み込む。読めない・遅いときは、そのまま端末の書体で始める */
export async function loadFont(): Promise<void> {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  const all = Promise.all([load(f.family, f.url), load(f.displayFamily, f.displayUrl)]).catch(() => {
    // 読めなくても遊べるようにする
  });
  await Promise.race([all, new Promise((r) => setTimeout(r, f.loadTimeoutMs))]);
}
