# genzo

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

## 公開先

https://genzo.uniorigo.com （ログインなしで誰でも使える）。`main` へのpushでWorkers Buildsが公開する。

`wrangler.jsonc` の `routes` でカスタムドメインにしている。uniorigo.com が同じCloudflareアカウントにあれば、デプロイ時にDNSレコードと証明書が作られる。同じ名前のDNSレコードが先にあると失敗するので、そのときは消してからデプロイし直す。`workers_dev: true` で workers.dev のURLも残している。

### 旧名 rawlab が残っている所

アプリの名前は genzo。次の3つは、変えると困ることがあるので旧名のままにしている。

| 場所 | 変えるとどうなるか |
|---|---|
| Workerの名前（`wrangler.jsonc` の `name`） | 別のWorkerが新しくでき、シークレット・カスタムドメイン・回数の記録・Workers Buildsのつながりが引き継がれない |
| 端末内の保存場所（`storage.ts` の `DB_NAME`） | これまでに保存した調整とプリセットが読めなくなる |
| GitHubのリポジトリ名 | アプリの動きには関係しない |

## 「言葉で調整」をClaudeで動かす設定

設定しなくてもアプリは動き、言葉での調整は端末内の決まった言い回しで解釈する。

シークレット `ANTHROPIC_API_KEY` を入れると、Claudeで解釈する（どちらか）。

- コマンド: リポジトリで `pnpm wrangler secret put ANTHROPIC_API_KEY` を実行し、キーを貼る
- ダッシュボード: Worker `rawlab` → Settings → Variables and Secrets → Add。Type は Secret にする（Text にすると次のデプロイで消える）

APIキーは Claude Console（platform.claude.com）の API Keys で作る。誰でも使えるので、Consoleで月の利用上限を必ず決めておく。モデルは `wrangler.jsonc` の `ASK_MODEL`（初期値 `claude-haiku-5-5`）。

### 回数制限

ログインなしで誰でも使えるため、Claudeに聞く回数に上限を付けている（`worker/limit.ts`）。上限を超えたら、Claudeに聞かずに端末内で解釈する。値は `wrangler.jsonc` の `vars` で変える。

| 変数 | 初期値 | 内容 |
|---|---|---|
| `ASK_LIMIT_PER_MINUTE` | 5 | 1人（接続元IP）あたり1分の回数 |
| `ASK_LIMIT_PER_DAY` | 30 | 1人あたり1日（日本時間）の回数 |
| `ASK_LIMIT_TOTAL_PER_DAY` | 500 | 全体で1日の回数。`0` にするとClaudeを使わない |

回数はDurable Object 1つで数える。IPはそのまま残さず、日付と合わせたハッシュにし、日付が変わったら消す。ほかのサイトのページからの呼び出し（Originが違うもの）は断る。

ローカルの `wrangler dev` で試すときは、`.dev.vars` に `ANTHROPIC_API_KEY=...` を書く。

## コードの場所

- `app/utils/decodeRaw.ts` RAWの読み込み
- `app/utils/develop.ts` 調整の計算
- `app/utils/renderer.ts` WebGL2での描画
- `app/utils/exportImage.ts` JPEG・WebPの書き出し
- `app/utils/exportFormat.ts` 書き出しの形式と長辺の決め方
- `app/utils/exif.ts` 書き出し画像(JPEG・WebP)へのEXIF書き込み
- `app/utils/metadata.ts` 撮影情報の読み取りと整形
- `app/utils/askAdjust.ts` 言葉での調整（送る値の形、Claudeへの問い合わせ、端末内のルール）
- `worker/` `/api/ask` のWorker（入力の作り直し、回数制限、Claude API）
- `app/utils/adjustments.ts` 各調整の名前・範囲と、変更点の計算
- `app/utils/history.ts` 取り消し・やり直し
- `app/utils/geometry.ts` 回転・傾き補正・切り抜き、カメラ推奨の切り抜き範囲
- `app/utils/library.ts` 写真ごとの調整の保存形式とプリセット
- `app/utils/storage.ts` 端末内（IndexedDB）への保存
- `app/utils/batch.ts` 一括書き出し
- `app/composables/useLibrary.ts` 複数枚の一覧・自動保存・コピーと貼り付け
- `app/utils/histogram.ts` ヒストグラム
- `app/composables/useDevelop.ts` 状態管理
- `app/composables/useSheet.ts` スマホの下のシート（開閉と高さ）
- `app/components/DockTabs.vue` スマホの切り替えボタン（縦向きは下に浮かせたカプセル）
- `app/utils/layout.ts` 画面の形の境目、シートの高さ、写真の縦の位置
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
