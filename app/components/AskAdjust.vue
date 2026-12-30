<script setup lang="ts">
import type { SettingChange } from '~/utils/adjustments'
import { buildAskRequest, isCurveRequest, isNaturalRequest, isResetRequest, remoteProvider, withoutSky, type AskProvider, type AskRequest } from '~/utils/askAdjust'
import type { DevelopSettings } from '~/utils/develop'
import { summarizeHistogram, type Histogram } from '~/utils/histogram'

const props = withDefaults(defineProps<{
  settings: DevelopSettings
  initial: DevelopSettings
  histogram: Histogram | null
  hasSky?: boolean
  /** 「目で見た感じに」とだけ頼まれたときの設定。写真を測って決めるので、Claudeには聞かない */
  natural?: () => DevelopSettings
  /** 「カーブを自動で」と頼まれたときの設定 */
  curved?: () => DevelopSettings
  disabled?: boolean
  provider?: AskProvider
}>(), { provider: remoteProvider() })

const emit = defineEmits<{ apply: [settings: DevelopSettings] }>()

const EXAMPLES = ['少し明るく', '空の白飛びを抑えて', '夕焼けっぽく', '透明感を出して', 'フィルム風に', '彩度を-20']

const text = ref('')
const busy = ref(false)
const last = shallowRef<{
  instruction: string
  before: DevelopSettings
  changes: SettingChange[]
  reasons: string[]
  source: 'claude' | 'local'
  notice?: string
  /** Claudeに送った内容。送っていなければ null */
  request: AskRequest | null
} | null>(null)
const showRequest = ref(false)

/** 写真を測れば決まる指示は、Claudeに聞かずに端末内で答える */
const measure = (instruction: string) => {
  if (props.natural && isNaturalRequest(instruction)) {
    return { settings: props.natural(), reasons: ['写真の明暗差・かすみ・ノイズを測り、目で見た印象に近づける'] }
  }
  if (props.curved && isCurveRequest(instruction)) {
    return { settings: props.curved(), reasons: ['RGBのヒストグラムから、明暗の幅と色かぶりを整える'] }
  }
  if (isResetRequest(instruction)) return { settings: { ...props.initial }, reasons: ['開いた直後の状態に戻す'] }
  return null
}

const ask = async (instruction = text.value) => {
  if (!instruction.trim() || busy.value || props.disabled) return
  busy.value = true
  try {
    const request = buildAskRequest(
      instruction,
      props.settings,
      props.initial,
      props.histogram ? summarizeHistogram(props.histogram) : null,
    )
    const before = { ...props.settings }
    const measured = measure(request.instruction)
    const answer = measured ? { ...measured, source: 'local' as const } : await props.provider(request)
    const proposal = props.hasSky ? answer : { ...answer, ...withoutSky(answer, before) }
    const changes = diffSettings(before, proposal.settings)
    last.value = {
      instruction: request.instruction, before, changes, request: measured ? null : request,
      reasons: proposal.reasons, source: proposal.source, notice: proposal.notice,
    }
    if (changes.length) emit('apply', proposal.settings)
    text.value = ''
  }
  finally {
    busy.value = false
  }
}

const undoLast = () => {
  if (!last.value) return
  emit('apply', last.value.before)
  last.value = null
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="ask">
    <h2 id="ask" class="font-semibold">言葉で調整</h2>
    <form class="flex gap-2" @submit.prevent="ask()">
      <input
        v-model="text"
        type="text"
        class="min-w-0 flex-1 rounded-md border border-line bg-stage px-3 py-1.5 text-sm placeholder:text-dim/70"
        placeholder="例: 少し明るく、空を残して"
        aria-label="調整の指示"
        enterkeyhint="send"
        maxlength="500"
        :disabled="disabled"
      >
      <button
        type="submit"
        class="shrink-0 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-line disabled:opacity-40"
        :disabled="disabled || busy || !text.trim()"
      >
        {{ busy ? '解釈中…' : '反映' }}
      </button>
    </form>
    <div v-if="!last" class="flex flex-wrap gap-1.5">
      <button
        v-for="example in EXAMPLES"
        :key="example"
        type="button"
        class="rounded-full border border-line px-2.5 py-0.5 text-xs text-dim hover:text-ink disabled:opacity-40"
        :disabled="disabled || busy"
        @click="ask(example)"
      >
        {{ example }}
      </button>
    </div>

    <div v-if="last" class="space-y-2 rounded-md border border-line bg-stage p-3" aria-live="polite">
      <p class="text-sm">「{{ last.instruction }}」</p>
      <p v-if="last.notice" class="text-xs text-accent">{{ last.notice }}</p>
      <template v-if="last.changes.length">
        <p class="text-xs text-dim">
          {{ last.reasons.join('、') }}
          <span class="whitespace-nowrap">（{{ last.source === 'claude' ? 'Claudeが解釈' : '端末内で解釈' }}）</span>
        </p>
        <ChangeList :changes="last.changes" />
        <div class="flex items-center justify-between pt-1">
          <span v-if="!last.request" class="text-xs whitespace-nowrap text-dim">送信なし</span>
          <button v-else type="button" class="text-xs text-dim underline-offset-2 hover:text-ink hover:underline" @click="showRequest = !showRequest">
            {{ showRequest ? '送った内容を閉じる' : '送った内容を見る' }}
          </button>
          <div class="flex gap-2">
            <button type="button" class="rounded-md px-2 py-1 text-sm text-dim hover:text-ink" @click="last = null">閉じる</button>
            <button type="button" class="rounded-md border border-line px-2 py-1 text-sm hover:bg-line" :disabled="disabled" @click="undoLast">取り消す</button>
          </div>
        </div>
        <pre v-if="showRequest && last.request" class="max-h-48 overflow-auto rounded bg-panel p-2 text-[11px] leading-snug text-dim">{{ JSON.stringify(last.request, null, 1) }}</pre>
      </template>
      <template v-else>
        <p class="text-sm text-dim">
          {{ last.reasons.length ? last.reasons.join('、') : '指示から調整を読み取れませんでした。「明るく」「暖かく」「彩度を+20」のように書いてみてください。' }}
        </p>
        <div class="flex justify-end">
          <button type="button" class="rounded-md px-2 py-1 text-sm text-dim hover:text-ink" @click="last = null">閉じる</button>
        </div>
      </template>
    </div>
    <p class="text-xs text-dim">指示文・スライダーの値・ヒストグラムの数値だけをClaudeに送ります。写真は送りません。</p>
  </section>
</template>
