import { sameSettings } from '~/utils/adjustments'
import { exportFile, pickSaveTarget } from '~/utils/batch'
import { exportName, type ExportOptions } from '~/utils/exportFormat'
import { decodeThumbnail } from '~/utils/decodeRaw'
import type { DevelopSettings } from '~/utils/develop'
import { isIdentity } from '~/utils/geometry'
import {
  applyPreset as presetApplied, makePreset, normalizePreset, normalizeState, photoKey, type PhotoState, type Preset,
} from '~/utils/library'
import { STORES, loadAll, loadItem, removeItem, saveItem } from '~/utils/storage'

const AUTOSAVE_DELAY = 800

export interface LibraryEntry {
  id: string
  key: string
  file: File
  name: string
  /** 一覧に出す小さな画像(object URL)。まだ作っていなければ null、作れなければ空文字 */
  thumb: string | null
  /** 保存してある調整。まだ開いていない写真は null のことがある */
  state: PhotoState | null
  /** 開いたときに当てる、貼り付けた調整 */
  pending: DevelopSettings | null
  edited: boolean
  /** 前回の調整を端末から読み戻した */
  restored: boolean
  /** 開けなかった理由。開けたら空にする */
  error: string
}

type Develop = ReturnType<typeof useDevelop>

const isEdited = (state: PhotoState) => !sameSettings(state.settings, state.initial) || !isIdentity(state.geometry)

/** 複数の写真の一覧・調整の自動保存・コピーとプリセット・一括書き出し */
export const useLibrary = (develop: Develop) => {
  const entries = ref<LibraryEntry[]>([])
  const activeId = ref<string | null>(null)
  const clipboard = shallowRef<DevelopSettings | null>(null)
  const presets = ref<Preset[]>([])
  const batch = reactive({ running: false, done: 0, total: 0, failed: [] as string[] })
  const switching = ref(false)

  const active = computed(() => entries.value.find(e => e.id === activeId.value) ?? null)
  /** 一括書き出しの対象。開けなかった写真は除く */
  const exportable = computed(() => entries.value.filter(e => !e.error))
  let timer: ReturnType<typeof setTimeout> | undefined
  const find = (id: string) => entries.value.find(e => e.id === id)

  const setThumb = (entry: LibraryEntry, blob: Blob | null) => {
    if (!blob) return
    if (entry.thumb) URL.revokeObjectURL(entry.thumb)
    entry.thumb = URL.createObjectURL(blob)
  }

  /** 今の写真の調整を、一覧と端末に保存する */
  const persistActive = async () => {
    const entry = active.value
    if (!entry || !develop.photo.value) return
    const state = develop.snapshot()
    entry.state = state
    entry.edited = isEdited(state)
    await saveItem(STORES.photos, entry.key, state)
  }

  // 一覧の小さな画像は、写真を開いていない間に1枚ずつ作る
  let thumbing = false
  const makeThumbnails = async () => {
    if (thumbing) return
    thumbing = true
    try {
      for (;;) {
        const next = entries.value.find(e => e.thumb === null)
        if (!next) break
        while (develop.status.value !== 'idle' || batch.running || switching.value) {
          await new Promise(resolve => setTimeout(resolve, 300))
        }
        const blob = await decodeThumbnail(next.file)
        if (!next.thumb) {
          if (blob) setThumb(next, blob)
          else next.thumb = ''
        }
      }
    }
    finally {
      thumbing = false
    }
  }

  const select = async (id: string) => {
    const entry = find(id)
    if (!entry || id === activeId.value || switching.value || develop.status.value !== 'idle') return
    switching.value = true
    clearTimeout(timer)
    try {
      const leaving = active.value
      if (leaving && develop.photo.value) {
        await persistActive()
        setThumb(leaving, await develop.captureThumbnail())
      }
      const stored = entry.state ?? normalizeState(await loadItem(STORES.photos, entry.key))
      if (!entry.state && stored) entry.restored = true
      activeId.value = id
      await develop.open(entry.file, { restore: stored, paste: entry.pending })
      if (!develop.photo.value) {
        // 理由は写真ごとに持ち、一覧とプレビューの場所に出す
        entry.error = develop.error.value
        develop.error.value = ''
        return
      }
      entry.error = ''
      entry.pending = null
      await persistActive()
    }
    finally {
      switching.value = false
    }
  }

  /** 写真を一覧に足す。同じファイルは足さない。何も開いていなければ最初の1枚を開く */
  const addFiles = async (files: File[]) => {
    const known = new Set(entries.value.map(e => e.key))
    const added: LibraryEntry[] = []
    for (const file of files) {
      const key = photoKey(file)
      if (known.has(key)) continue
      known.add(key)
      const stored = normalizeState(await loadItem(STORES.photos, key))
      const entry: LibraryEntry = {
        id: `${key}#${Math.random().toString(36).slice(2, 8)}`,
        key, file, name: file.name, thumb: null, state: stored, pending: null,
        edited: !!stored && isEdited(stored), restored: !!stored, error: '',
      }
      entries.value.push(entry)
      added.push(entry)
    }
    // 1枚だけ選んだとき・何も開いていないときは、その写真を開く。まとめて足したときは今の写真のまま
    const chosen = [...files]
    const targets = added.length
      ? (added.length === 1 || !develop.photo.value ? added : [])
      : chosen.length === 1 ? entries.value.filter(e => e.key === photoKey(chosen[0]!)) : []
    void makeThumbnails()
    // 開けない写真が混ざっていたら、開ける写真が見つかるまで次へ進む
    for (const target of targets) {
      await select(target.id)
      if (develop.photo.value) break
    }
  }

  /** 一覧から外す。端末に保存した調整は残すので、同じファイルを開き直せば戻る */
  const removeEntry = async (id: string) => {
    const entry = find(id)
    if (!entry || (id === activeId.value && !entry.error) || switching.value) return
    if (entry.thumb) URL.revokeObjectURL(entry.thumb)
    entries.value = entries.value.filter(e => e.id !== id)
    if (id !== activeId.value) return
    // 開けなかった写真を外したら、残りの写真を開く
    activeId.value = null
    const next = entries.value.find(e => !e.error) ?? entries.value[0]
    if (next) await select(next.id)
  }

  /** この写真の保存した調整を消す(端末からも) */
  const forget = async (id: string) => {
    const entry = find(id)
    if (!entry) return
    entry.state = null
    entry.edited = false
    entry.restored = false
    await removeItem(STORES.photos, entry.key)
  }

  // 調整を変えたら、少し待ってから保存する
  watch(
    () => [develop.settings, develop.geometry, develop.meta.title, develop.meta.artist, develop.meta.copyright, develop.meta.takenAt],
    () => {
      if (!develop.photo.value || switching.value) return
      clearTimeout(timer)
      timer = setTimeout(() => void persistActive(), AUTOSAVE_DELAY)
    },
    { deep: true },
  )
  onBeforeUnmount(() => {
    clearTimeout(timer)
    for (const e of entries.value) if (e.thumb) URL.revokeObjectURL(e.thumb)
  })

  // 調整のコピーと貼り付け。向きと切り抜きは写真ごとに違うので含めない
  const copy = () => {
    clipboard.value = { ...develop.settings }
  }
  const pasteHere = () => {
    if (clipboard.value) develop.apply({ ...clipboard.value })
  }
  /** 今の写真以外のすべてに貼り付ける。開いていない写真には、開いたときと書き出すときに当てる */
  const pasteAll = async () => {
    const value = clipboard.value
    if (!value) return
    for (const entry of entries.value) {
      if (entry.id === activeId.value) continue
      if (entry.state) {
        entry.state = { ...entry.state, settings: { ...value }, savedAt: Date.now() }
        entry.edited = isEdited(entry.state)
        await saveItem(STORES.photos, entry.key, entry.state)
      }
      else {
        entry.pending = { ...value }
        entry.edited = true
      }
    }
    pasteHere()
  }

  const loadPresets = async () => {
    presets.value = (await loadAll(STORES.presets)).map(normalizePreset).filter((p): p is Preset => !!p)
      .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
  }
  const savePreset = async (name: string) => {
    const preset = makePreset(name, { ...develop.settings })
    if (!preset.name) return
    await saveItem(STORES.presets, preset.name, preset)
    await loadPresets()
  }
  const applyPreset = (preset: Preset) => develop.apply(presetApplied({ ...develop.settings }, preset))
  const deletePreset = async (name: string) => {
    await removeItem(STORES.presets, name)
    await loadPresets()
  }
  onMounted(() => void loadPresets())

  /** 一覧のすべてを、それぞれの調整で同じ形式・長辺・画質にする */
  const exportAll = async (options: ExportOptions) => {
    if (batch.running || develop.status.value !== 'idle' || !exportable.value.length) return
    await persistActive()
    const target = await pickSaveTarget()
    if (!target) return
    Object.assign(batch, { running: true, done: 0, total: exportable.value.length, failed: [] })
    try {
      for (const entry of [...exportable.value]) {
        try {
          const state = entry.state ?? normalizeState(await loadItem(STORES.photos, entry.key))
          const blob = await exportFile(entry.file, {
            state,
            paste: entry.pending,
            options,
            metaOptions: { ...develop.metaOptions },
            shared: { artist: develop.meta.artist, copyright: develop.meta.copyright },
          })
          await target.save(blob, exportName(entry.name, options.format))
        }
        catch (cause) {
          console.error(cause)
          batch.failed.push(entry.name)
        }
        batch.done++
      }
    }
    finally {
      batch.running = false
    }
  }

  return {
    entries, activeId, active, exportable, clipboard, presets, batch, switching,
    addFiles, select, removeEntry, forget, copy, pasteHere, pasteAll, savePreset, applyPreset, deletePreset, exportAll,
  }
}
