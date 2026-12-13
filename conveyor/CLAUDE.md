# CLAUDE.md — 工業系の自動化ゲーム「コンベア開拓団」

このフォルダ（`conveyor/`）は、ROOTFALL などとは**別の企画**です。リポジトリ直下の `CLAUDE.md` のゲーム仕様は使いません。
作業を始める前に `PROGRESS.md`（進み具合）を読み、終わったら更新してください。

## 概要
- 工業シムの「掘る → 運ぶ → 加工する」をスマホで手軽に。8×12マスの盤面に採掘機・コンベア・精錬炉・組立機を置き、中央の出荷所へ届ける
- 「街への供給ゲージ」が時間とともに減り、減る速さも上がっていく。0でゲームオーバー。スコア＝稼いだお金の合計
- **スマホのブラウザ、縦持ち**。操作はタップとなぞり（スワイプ）だけ
- 公開URL：https://t-m0501.github.io/-/conveyor/

## 方針（必ず守る）
1. **ビルドしない。** 素の HTML / CSS / JavaScript（ES モジュール）だけで書く。npm のパッケージをゲーム本体で使わない
2. **数値は `js/config.js` に置く。** コードに直接書かない
3. **ロジックと画面を分ける。** `js/logic.js`・`js/rng.js`・`js/storage.js` は DOM や画面を触らない純粋な処理にし、`tests/` でテストする
4. **乱数はシード付き**（`js/rng.js`）
5. **絵と音はファイル名で差し替え。** 一覧は `js/assets.js` と `IMAGES.md`（両方を合わせて直す。テストで一致を確認）
6. **js / css を足したら `sw.js` の `CORE` に足し、`VERSION` を1つ上げる**（オフライン用。テストで確認）
7. パスは相対パスで書く（GitHub Pages はサブフォルダ `/-/conveyor/` で配信される）
8. ボタンは44px以上。ホバーや長押しに頼る操作は作らない
9. 変更したら `npm test`（リポジトリ直下で実行）が通ることを確かめる

## 構成
```
conveyor/
├─ index.html            # 画面（スタート・遊ぶ・一時停止・ゲームオーバー）
├─ manifest.webmanifest  # ホーム画面に追加したときの設定
├─ sw.js                 # オフライン対応
├─ css/style.css
├─ js/
│   ├─ config.js   # 数値
│   ├─ logic.js    # ゲームの中身（建設・物流・ゲージ・注文）
│   ├─ rng.js      # シード付き乱数
│   ├─ storage.js  # ハイスコア（localStorage）
│   ├─ assets.js   # 絵と音のファイル一覧・読み込み
│   ├─ render.js   # 盤面の描画（画像が無ければ仮の図形）
│   ├─ input.js    # 指の操作・ブラウザの拡大などを止める
│   ├─ audio.js    # 音（最初のタップで準備。ファイルが無ければ合成音）
│   └─ main.js     # 画面の流れとつなぎこみ
├─ assets/images/  # Geminiで作った絵（IMAGES.md のファイル名で入れる）
├─ assets/sounds/  # 音（任意）
├─ assets/icons/   # アプリのアイコン
└─ tests/          # npm test で実行（Vitest）
```

## 公開のしくみ
- `main` に取り込まれると `.github/workflows/deploy.yml` が `conveyor/` をそのまま `dist/conveyor/` にコピーして公開する
- プルリクエストのたびに `.github/workflows/test.yml` でテストが走る
- 手元で確認するとき：`cd conveyor && python3 -m http.server 8000` → http://localhost:8000/
