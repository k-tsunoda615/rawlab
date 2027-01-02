<script setup lang="ts" generic="T extends 'adjust' | 'crop' | 'info' | 'export'">
/** スマホの切り替えボタン。縦向きは画面の下に浮かせたカプセル、横向きは右端の列 */
defineProps<{
  tabs: readonly { value: T, label: string }[]
  /** 開いている欄。閉じていれば null */
  current: T | null
  /** 開け閉めする欄の id */
  controls: string
  disabled?: boolean
}>()
const emit = defineEmits<{ press: [value: T] }>()

/** 24×24の線画 */
const ICONS: Record<'adjust' | 'crop' | 'info' | 'export', string> = {
  adjust: 'M4 7h8.5M17.5 7H20M12.5 7a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M4 17h2.5M11.5 17H20M6.5 17a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  crop: 'M7 3v14h14M3 7h14v14',
  info: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M12 11.5v4.5M12 8v.01',
  export: 'M12 15V3.5M8 7.5l4-4 4 4M7.5 11H5.5v9.5h13V11h-2',
}
</script>

<template>
  <nav class="dock" :class="current && 'dock-over-sheet'" aria-label="調整と書き出し">
    <button
      v-for="t in tabs"
      :key="t.value"
      type="button"
      class="dock-button"
      :aria-expanded="current === t.value"
      :aria-controls="controls"
      :disabled="disabled"
      @click="emit('press', t.value)"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="ICONS[t.value]" /></svg>
      <span>{{ t.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
/* 置き場所と高さは main.css の --dock-* で決める(シートや一覧も、同じ値で下を空ける) */
.dock {
  position: absolute;
  z-index: 15;
  inset-inline: 1rem;
  bottom: var(--dock-bottom);
  display: flex;
  height: var(--dock-height);
  max-width: 26rem;
  margin-inline: auto;
  padding: 3px;
  border: 1px solid rgb(255 255 255 / 0.14);
  border-radius: 999px;
  background: var(--color-panel);
  box-shadow: 0 6px 24px rgb(0 0 0 / 0.45);
}
/*
  すりガラス。後ろの写真は色を抜いて暗くする。色が透けると、写真の色を判断しにくくなるため。
  濃さは、文字のコントラストが4.5:1を下回らない範囲で、できるだけ透けるところに決めた。
  - 写真の上: 後ろが真っ白でも、白い文字が5:1を超える
  - シートの上: 選択中の黄色い文字が乗るので少し濃くする。黄色いボタンの上でも4.5:1を保つ
*/
@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)) {
  .dock {
    background: rgb(60 60 60 / 0.45);
    -webkit-backdrop-filter: blur(12px) grayscale(1) brightness(0.5);
    backdrop-filter: blur(12px) grayscale(1) brightness(0.5);
  }
  .dock-over-sheet {
    background: rgb(44 44 44 / 0.6);
    -webkit-backdrop-filter: blur(12px) grayscale(1) brightness(0.4);
    backdrop-filter: blur(12px) grayscale(1) brightness(0.4);
  }
}
@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  .dock {
    border-color: rgb(255 255 255 / 0.4);
    background: var(--color-panel);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}

.dock-button {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 999px;
  font-size: 0.6875rem;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 0.15s;
}
.dock-button svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dock-button[aria-expanded="true"] {
  background: rgb(255 255 255 / 0.07);
  color: var(--color-accent);
  font-weight: 600;
}
.dock-button[aria-expanded="true"] svg { stroke-width: 2.1; }
.dock-button:disabled { opacity: 0.4; }
.dock-button:focus-visible { outline-offset: -3px; }

/* 色を置き換える表示(ハイコントラスト)では背景が消えるので、枠で示す */
@media (forced-colors: active) {
  .dock-button[aria-expanded="true"] { outline: 2px solid Highlight; outline-offset: -3px; }
}

/* 横向きのスマホ。main.css の land と揃える */
@media (orientation: landscape) and (height < 32rem) {
  .dock {
    position: static;
    flex-direction: column;
    flex-shrink: 0;
    width: 4.5rem;
    height: auto;
    margin: 0;
    border-width: 0 0 0 1px;
    border-color: var(--color-line);
    border-radius: 0;
    background: var(--color-panel);
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
  .dock-button { border-radius: 12px; }
}
</style>
