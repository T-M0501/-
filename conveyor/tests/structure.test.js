// ファイル構成の確認（公開したときに読み込めないファイルや、書き忘れが無いか）
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGES, SOUNDS } from '../js/assets.js';
import { CONFIG } from '../js/config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const pngSize = (p) => {
  const b = readFileSync(join(ROOT, p));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

describe('index.html', () => {
  const html = read('index.html');
  it('読み込むファイルがすべてある（相対パスで書かれている）', () => {
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(3);
    for (const r of refs) {
      expect(r.startsWith('/')).toBe(false); // GitHub Pages のサブフォルダでも動くように
      expect(existsSync(join(ROOT, r)), r).toBe(true);
    }
  });
  it('拡大やはみ出しを防ぐ設定が入っている', () => {
    expect(html).toContain('user-scalable=no');
    expect(html).toContain('viewport-fit=cover');
  });
  it('スタート・ゲームオーバー（もう一度）・一時停止の画面がある', () => {
    for (const id of ['startOv', 'overOv', 'pauseOv', 'retryBtn', 'startBtn']) expect(html).toContain(`id="${id}"`);
  });
});

describe('PWA', () => {
  const man = JSON.parse(read('manifest.webmanifest'));
  it('manifest のアイコンが指定どおりの大きさである', () => {
    expect(man.display).toBe('standalone');
    expect(man.orientation).toBe('portrait');
    for (const ic of man.icons) {
      const [w, h] = ic.sizes.split('x').map(Number);
      expect(pngSize(ic.src)).toEqual({ w, h });
    }
    expect(man.icons.some((i) => i.sizes === '512x512')).toBe(true);
    expect(man.icons.some((i) => i.sizes === '192x192')).toBe(true);
  });
  it('サービスワーカーが保存するファイルがすべてあり、js と css をもれなく含む', () => {
    const sw = read('sw.js');
    const list = JSON.parse(sw.match(/const CORE = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
    for (const f of list) if (f !== './') expect(existsSync(join(ROOT, f)), f).toBe(true);
    const code = [
      ...readdirSync(join(ROOT, 'js')).map((f) => 'js/' + f),
      ...readdirSync(join(ROOT, 'css')).map((f) => 'css/' + f),
    ];
    for (const f of code) expect(list, f + ' を sw.js の CORE に足す').toContain(f);
  });
});

describe('絵と音', () => {
  const doc = read('IMAGES.md');
  it('IMAGES.md にすべての絵のファイル名と大きさが書いてある', () => {
    for (const im of IMAGES) {
      expect(doc, im.file).toContain(im.file);
      expect(doc, im.file).toContain(`${im.w}×${im.h}`);
    }
  });
  it('IMAGES.md にすべての音のファイル名が書いてある', () => {
    for (const s of SOUNDS) expect(doc).toContain(s + '.mp3');
  });
  it('絵のファイル名に重なりが無い', () => {
    expect(new Set(IMAGES.map((i) => i.file)).size).toBe(IMAGES.length);
  });
  it('置いてある絵は IMAGES.md の大きさと縦横の比が同じ', () => {
    for (const im of IMAGES) {
      const p = 'assets/images/' + im.file;
      if (!existsSync(join(ROOT, p))) continue;
      const s = pngSize(p);
      expect(Math.abs(s.w / s.h - im.w / im.h), im.file).toBeLessThan(0.02);
    }
  });
});

describe('設定', () => {
  it('すべての品物に名前・値段・回復量がある', () => {
    for (const [k, it] of Object.entries(CONFIG.items)) {
      expect(it.name, k).toBeTruthy();
      expect(it.value, k).toBeGreaterThan(0);
      expect(it.gauge, k).toBeGreaterThan(0);
    }
  });
  it('加工するほど高く売れる', () => {
    const v = (k) => CONFIG.items[k].value;
    expect(v('plate')).toBeGreaterThan(v('ore_i'));
    expect(v('chip')).toBeGreaterThan(v('plate') + v('wire'));
  });
});
