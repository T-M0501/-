"""ゲームで使う文字だけを集めて、日本語の書体を小さく切り出す。

文章（data/*.json、src の文字）に新しい漢字を足したら、リポジトリ直下で実行する：
    pip install fonttools brotli
    python3 slot-defenders/tools/subset-font.py
（足していないと tests/fontChars.test.ts が落ちる）
元の書体は devDependencies の @fontsource/noto-sans-jp（SIL Open Font License 1.1）。
"""
import glob
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GAME = os.path.join(ROOT, 'slot-defenders')
OUT = os.path.join(ROOT, 'public', 'assets', 'slot-defenders', 'fonts')
SRC = os.path.join(ROOT, 'node_modules', '@fontsource', 'noto-sans-jp', 'files', 'noto-sans-jp-japanese-500-normal.woff2')

# いつも入れておく文字（数字や記号。後で文章に出てきてもよいように）
EXTRA = '、。，．・ー～〜…‥「」『』【】（）［］｛｝〈〉《》！？：；＋－×÷＝％＃＆＊＠￥＄←→↑↓▲▼△▽◀▶○●◎□■◇◆☆★♪※　０１２３４５６７８９'


def collect() -> str:
    chars = set(chr(c) for c in range(0x20, 0x7F)) | set(EXTRA)
    for pat in ['data/*.json', 'src/**/*.ts', 'index.html']:
        for f in glob.glob(os.path.join(GAME, pat), recursive=True):
            with open(f, encoding='utf-8') as fh:
                chars |= set(fh.read())
    return ''.join(sorted(c for c in chars if ord(c) >= 0x20))


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    text = collect()
    chars_path = os.path.join(OUT, 'chars.txt')
    with open(chars_path, 'w', encoding='utf-8') as fh:
        fh.write(text)
    subprocess.run(
        ['pyftsubset', SRC, f'--text-file={chars_path}', '--flavor=woff2', '--layout-features=*',
         f'--output-file={os.path.join(OUT, "game-gothic.woff2")}'],
        check=True,
    )
    print(f'{len(text)} 文字')


if __name__ == '__main__':
    main()
