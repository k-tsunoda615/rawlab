import { SHEET_SIZES, WIDE_QUERY, snapSheet, type SheetSize } from '~/utils/layout'

/** スマホの画面かどうかと、下のシートの開き具合 */
export const useSheet = () => {
  const media = window.matchMedia(WIDE_QUERY)
  const compact = ref(!media.matches)
  const onChange = () => (compact.value = !media.matches)
  onMounted(() => media.addEventListener('change', onChange))
  onBeforeUnmount(() => media.removeEventListener('change', onChange))

  const open = ref(false)
  const size = ref<SheetSize>('half')
  /** つまみをドラッグしている間の高さ(画面に対する割合) */
  const dragged = ref<number | null>(null)
  const height = computed(() => `${((dragged.value ?? SHEET_SIZES[size.value]) * 100).toFixed(1)}dvh`)

  const show = () => {
    if (!open.value) size.value = 'half'
    open.value = true
  }
  const close = () => (open.value = false)

  let from: { y: number, ratio: number } | null = null
  const onDown = (event: PointerEvent) => {
    from = { y: event.clientY, ratio: SHEET_SIZES[size.value] }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const onMove = (event: PointerEvent) => {
    if (!from) return
    const moved = from.y - event.clientY
    // 指の小さなぶれはタップとして扱う
    if (dragged.value === null && Math.abs(moved) < 6) return
    dragged.value = Math.min(SHEET_SIZES.tall, Math.max(0.08, from.ratio + moved / window.innerHeight))
  }
  let justDragged = false
  const onUp = () => {
    if (dragged.value !== null) {
      const next = snapSheet(dragged.value)
      if (next === 'closed') close()
      else size.value = next
      justDragged = true
      // スマホでは、指を離してから少し遅れてclickが届くことがある
      setTimeout(() => (justDragged = false), 300)
    }
    from = null
    dragged.value = null
  }
  /** タップ(とEnterキー)では閉じる。ドラッグの終わりに届くclickは数えない */
  const onClick = () => {
    if (!justDragged) close()
  }

  return { compact, open, height, show, close, handle: { pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: onUp, click: onClick } }
}
