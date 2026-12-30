# rawlab

ブラウザだけで動くRAW現像アプリ。写真は端末の外に送信されない。

「言葉で調整」だけは、指示文とスライダーの値、ヒストグラムの数値をWorker経由でClaudeに送る（写真は送らない）。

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

## 「言葉で調整」をClaudeで動かす設定

設定しなくてもアプリは動き、言葉での調整は端末内の決まった言い回しで解釈する。

1. **自分だけが開けるようにする（Cloudflare Access）**
   ダッシュボードの Workers & Pages → rawlab → Settings → Domains & Routes で、workers.dev（とPreview URLs）の Cloudflare Access を有効にする。作られたAccessのアプリケーションのポリシーで、許可するメールを自分のアドレスだけにする。アプリ全体がログイン後にだけ開けるようになる。
2. **値を控える**
   Zero Trust の Settings にあるチーム名（Team domain `xxxx.cloudflareaccess.com` の `xxxx`）と、Accessのアプリケーションの Application Audience (AUD) Tag。
3. **シークレットを入れる**（どちらか）
   - コマンド: リポジトリで次を実行し、聞かれた値を貼る
     ```sh
     pnpm wrangler secret put ANTHROPIC_API_KEY
     pnpm wrangler secret put ACCESS_TEAM_DOMAIN
     pnpm wrangler secret put ACCESS_AUD
     ```
   - ダッシュボード: rawlab → Settings → Variables and Secrets → Add。Type は Secret にする（Text にすると次のデプロイで消える）

APIキーは Claude Console（platform.claude.com）の API Keys で作る。Consoleで月の利用上限を決めておくと安心。モデルは `wrangler.jsonc` の `ASK_MODEL`（初期値 `claude-haiku-5-5`）。

`ACCESS_TEAM_DOMAIN` と `ACCESS_AUD` がないと、APIキーがあっても `/api/ask` は動かない（Access抜きでキーを使わせないため）。ローカルの `wrangler dev` で試すときだけ、`.dev.vars` に `ASK_ALLOW_UNAUTHENTICATED=true` と `ANTHROPIC_API_KEY=...` を書く。

## コードの場所

- `app/utils/decodeRaw.ts` RAWの読み込み
- `app/utils/develop.ts` 調整の計算
- `app/utils/renderer.ts` WebGL2での描画
- `app/utils/exportJpeg.ts` JPEGの書き出し
- `app/utils/exif.ts` 書き出しJPEGへのEXIF書き込み
- `app/utils/metadata.ts` 撮影情報の読み取りと整形
- `app/utils/askAdjust.ts` 言葉での調整（送る値の形、Claudeへの問い合わせ、端末内のルール）
- `worker/` `/api/ask` のWorker（入力の作り直し、Accessの確認、Claude API）
- `app/utils/adjustments.ts` 各調整の名前・範囲と、変更点の計算
- `app/utils/history.ts` 取り消し・やり直し
- `app/utils/geometry.ts` 回転・傾き補正・切り抜き、カメラ推奨の切り抜き範囲
- `app/utils/library.ts` 写真ごとの調整の保存形式とプリセット
- `app/utils/storage.ts` 端末内（IndexedDB）への保存
- `app/utils/batch.ts` 一括書き出し
- `app/composables/useLibrary.ts` 複数枚の一覧・自動保存・コピーと貼り付け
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
| Z、写真をダブルクリック | 等倍表示（ドラッグか矢印キーで動かす、Escで戻る） |
| J | 白飛びを赤、黒つぶれを青で示す |
| Alt + ← / → | 前・次の写真へ |
