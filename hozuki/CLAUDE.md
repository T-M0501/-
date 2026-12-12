# CLAUDE.md — 和風放置RPG（仮題：鬼灯道中（ほおずきどうちゅう））

このフォルダ（`hozuki/`）は、ROOTFALL・セブンス・アワーとは**別の企画**です。
リポジトリ直下の `CLAUDE.md` のゲーム仕様（横持ち、レイドなど）は使いません。
開発ルール（数値はJSON、ロジックとPhaserを分ける、乱数はシード付き、1回の依頼で1機能）は同じ考え方で守ります。
企画の詳細は `docs/design.md`。仕様が曖昧な点は最小限にして `TODO(仕様未定)` を残す。

## 概要
- 侍が自動で道を進み、妖怪と斬り合う放置RPG。**倒れるまで続き、倒れたら 0m から**
- 道の途中の**鳥居の門**で、2つの強化から1つを選ぶ
- 進んだ距離に応じて**魂玉（ジェム）**を得て、**潜在**（永久強化）に使う
- **スマホのブラウザ、縦持ち（720×1280）**。PCでも動く
- 公開URL：https://t-m0501.github.io/-/hozuki/

## 構成
```
hozuki/
├─ index.html
├─ docs/design.md
├─ data/            # 数値はすべてここ
│   ├─ hero.json        # 主人公の基本能力
│   ├─ enemies.json     # 妖怪・大妖（ボス）、距離による強さ、出る間隔
│   ├─ upgrades.json    # 道中の強化（小判。倒れたら0に戻る）
│   ├─ potentials.json  # 潜在（魂玉。永久）と魂玉の計算
│   ├─ gates.json       # 鳥居の門（道の途中で2つから1つを選ぶ強化）
│   └─ layout.json      # 画面の大きさ・位置
├─ src/
│   ├─ systems/     # 純粋なロジック（Phaserに依存しない）：run（道中）, stats, meta（魂玉・潜在）, save, rng
│   ├─ save/store.ts # localStorage への保存
│   └─ scenes/PlayScene.ts
└─ tests/           # npm test で実行される
```
