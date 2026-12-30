# rawlab

ブラウザだけで動くRAW現像アプリ。写真は端末の外に送信されない。

計画と設計の理由は [docs/PLAN.md](docs/PLAN.md) を参照。

## 開発

Node.js 22以上とpnpmを使う。

```sh
pnpm install
pnpm dev
```

| コマンド | 内容 |
|---|---|
| `pnpm test` | 計算部分の単体テスト |
| `pnpm typecheck` | 型チェック |
| `pnpm preview` | ビルドして、Cloudflareと同じ配信環境で起動 |
| `pnpm e2e <RAWファイル>` | ビルド後に実行。Chromeで読み込みから書き出しまで確認し、画像を `.output/e2e` に保存 |
| `pnpm deploy:cf` | Cloudflareにデプロイ（初回は `pnpm wrangler login`） |

## コードの場所

- `app/utils/decodeRaw.ts` RAWの読み込み
- `app/utils/develop.ts` 調整の計算
- `app/utils/renderer.ts` WebGL2での描画
- `app/utils/exportJpeg.ts` JPEGの書き出し
- `app/utils/exif.ts` 書き出しJPEGへのEXIF書き込み
- `app/utils/metadata.ts` 撮影情報の読み取りと整形
- `app/utils/askAdjust.ts` 言葉での調整（端末内のルールと、送る値の形）
- `app/utils/adjustments.ts` 各調整の名前・範囲と、変更点の計算
- `app/utils/history.ts` 取り消し・やり直し
- `app/utils/histogram.ts` ヒストグラム
- `app/composables/useDevelop.ts` 状態管理
- `app/components/PhotoStage.vue` プレビューと前後比較（分割・並べる）

## 操作

| 操作 | 内容 |
|---|---|
| ⌘Z / Ctrl+Z | 取り消す |
| ⇧⌘Z / Ctrl+Y | やり直す |
| `\`（JISは `¥`）を押している間 | 調整前を表示 |
| スライダーをダブルクリック、値をクリック | その項目を元に戻す |
