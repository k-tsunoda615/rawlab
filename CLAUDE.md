# 開発ルール

- 計画と設計の理由は docs/PLAN.md。段階が進んだらチェックを更新する
- 関数はアロー関数で書く
- 写真データを外部に送る処理を加えない
- プレビューと書き出しは必ず同じ `renderer.ts` を通す
- `public/libraw` はインストール時に生成される。直接編集しない
- 変更後は `pnpm test && pnpm typecheck`。描画や読み込みを変えたら `pnpm build && pnpm e2e <RAWファイル>`
