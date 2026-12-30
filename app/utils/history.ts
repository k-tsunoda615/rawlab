import type { DevelopSettings } from './develop'
import { sameSettings } from './adjustments'

const LIMIT = 100

/** 調整の取り消し・やり直し。同じ状態は続けて積まない */
export const createHistory = (first: DevelopSettings) => {
  let entries: DevelopSettings[] = [{ ...first }]
  let index = 0

  const current = () => ({ ...entries[index]! })

  const commit = (settings: DevelopSettings) => {
    if (sameSettings(entries[index]!, settings)) return false
    entries = [...entries.slice(0, index + 1), { ...settings }].slice(-LIMIT)
    index = entries.length - 1
    return true
  }

  const undo = () => {
    if (index > 0) index--
    return current()
  }
  const redo = () => {
    if (index < entries.length - 1) index++
    return current()
  }

  const reset = (settings: DevelopSettings) => {
    entries = [{ ...settings }]
    index = 0
  }

  return {
    commit, undo, redo, reset, current,
    canUndo: () => index > 0,
    canRedo: () => index < entries.length - 1,
  }
}

export type History = ReturnType<typeof createHistory>
