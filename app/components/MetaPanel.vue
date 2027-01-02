<script setup lang="ts">
import type { MetaExportOptions, PhotoMeta } from '~/utils/metadata'

const props = defineProps<{
  meta: PhotoMeta
  options: MetaExportOptions
  size: { width: number, height: number } | null
  /** カメラ推奨の範囲で切り抜く前の大きさ */
  uncropped?: { width: number, height: number } | null
  disabled?: boolean
}>()

const rows = computed(() => {
  const m = props.meta
  return [
    ['カメラ', cameraName(m)],
    ['レンズ', m.lens],
    ['焦点距離', m.focalLength > 0 && `${Math.round(m.focalLength)}mm${m.focalLength35mm > 0 ? `（35mm換算 ${Math.round(m.focalLength35mm)}mm）` : ''}`],
    ['絞り', m.aperture > 0 && `f/${Number(m.aperture.toFixed(1))}`],
    ['シャッター速度', m.shutter > 0 && formatShutter(m.shutter)],
    ['ISO感度', m.iso > 0 && String(Math.round(m.iso))],
    ['元の画素数', props.size && `${props.size.width}×${props.size.height}${props.uncropped ? `（カメラ推奨の範囲。端を除く前は ${props.uncropped.width}×${props.uncropped.height}）` : ''}`],
  ].filter((row): row is [string, string] => !!row[1])
})

const id = useId()
</script>

<template>
  <div class="space-y-6">
    <section class="space-y-2" :aria-labelledby="`${id}-shot`">
      <h2 :id="`${id}-shot`" class="font-semibold">撮影情報</h2>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <template v-for="[label, value] in rows" :key="label">
          <dt class="text-dim">{{ label }}</dt>
          <dd class="min-w-0 break-words">{{ value }}</dd>
        </template>
      </dl>
      <p v-if="!rows.length" class="text-sm text-dim">RAWに撮影情報が見つかりませんでした。</p>
    </section>

    <section class="space-y-3 border-t border-line pt-5" :aria-labelledby="`${id}-edit`">
      <h2 :id="`${id}-edit`" class="font-semibold">書き出す画像の情報</h2>
      <label class="block text-sm">
        <span class="text-dim">撮影日時</span>
        <input v-model="meta.takenAt" type="datetime-local" step="1" class="field" :disabled="disabled || !options.include">
      </label>
      <label class="block text-sm">
        <span class="text-dim">タイトル・説明</span>
        <input v-model.trim="meta.title" type="text" class="field" maxlength="300" :disabled="disabled || !options.include">
      </label>
      <label class="block text-sm">
        <span class="text-dim">作成者</span>
        <input v-model.trim="meta.artist" type="text" class="field" maxlength="100" autocomplete="name" :disabled="disabled || !options.include">
      </label>
      <label class="block text-sm">
        <span class="text-dim">著作権</span>
        <input v-model.trim="meta.copyright" type="text" class="field" maxlength="200" placeholder="例: © 2026 名前" :disabled="disabled || !options.include">
      </label>

      <div class="space-y-2 pt-1 text-sm">
        <label class="flex items-start gap-2">
          <input v-model="options.include" type="checkbox" class="mt-1 accent-accent" :disabled="disabled">
          <span>撮影情報と上の項目を書き出しに残す</span>
        </label>
        <label v-if="meta.gps" class="flex items-start gap-2">
          <input v-model="options.includeGps" type="checkbox" class="mt-1 accent-accent" :disabled="disabled || !options.include">
          <span>
            位置情報を残す
            <span class="block text-xs text-dim">{{ formatGps(meta.gps) }}</span>
          </span>
        </label>
        <p v-else class="text-xs text-dim">このRAWには位置情報がありません。</p>
      </div>
      <p class="text-xs text-dim">
        作成者と著作権は、次に開く写真にも引き継ぎます（ページを閉じると消えます）。
      </p>
    </section>
  </div>
</template>

<style scoped>
.field {
  margin-top: 4px;
  display: block;
  width: 100%;
  border-radius: 6px;
  border: 1px solid var(--color-line);
  background: var(--color-stage);
  padding: 6px 8px;
  color-scheme: dark;
}
.field:disabled { opacity: 0.5; }
/*
  iPhone・iPadのSafariは、日時の入力欄の幅を独自に決め直し(content-box と最小幅)、余白と枠の分だけ欄からはみ出させる。
  標準の見た目を外すと、ほかの入力欄と同じ幅の決め方に戻る。押すと出る日時の選択はそのまま使える
*/
.field[type="datetime-local"] {
  -webkit-appearance: none;
  appearance: none;
  box-sizing: border-box;
  min-width: 0;
  text-align: left;
}
</style>
