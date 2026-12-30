import { decodeRaw } from './decodeRaw'
import { defaultSettings, estimateExposure, type DevelopSettings } from './develop'
import { exportJpeg } from './exportJpeg'
import { applyGeometry, defaultGeometry } from './geometry'
import type { PhotoState } from './library'
import type { MetaExportOptions } from './metadata'
import { measureMaps } from './natural'
import { downscale } from './resample'

/** プレビューと同じ大きさ。地図(空・明るさ)はこの大きさで測ったものを書き出しに使う */
const MAP_LONG_EDGE = 2048

export const jpegName = (rawName: string) => `${rawName.replace(/\.[^.]+$/, '')}.jpg`

/**
 * 開いていない写真を、保存していた調整で現像してJPEGにする。
 * 調整がなければ、開いたときと同じ自動露出だけをかける。paste があれば調整はその値にする。
 */
export const exportFile = async (
  file: File,
  { state, paste, options, metaOptions, shared }: {
    state: PhotoState | null
    paste: DevelopSettings | null
    options: { longEdge: number, quality: number }
    metaOptions: MetaExportOptions
    /** 写真をまたいで引き継ぐ作成者と著作権 */
    shared: { artist: string, copyright: string }
  },
) => {
  const decoded = await decodeRaw(file)
  const base = downscale(decoded.image, MAP_LONG_EDGE)
  const geometry = state?.geometry ?? defaultGeometry()
  const settings = paste ?? state?.settings ?? { ...defaultSettings(), exposure: estimateExposure(base) }
  const maps = measureMaps(applyGeometry(base, geometry))
  const meta = {
    ...decoded.meta,
    artist: decoded.meta.artist || shared.artist,
    copyright: decoded.meta.copyright || shared.copyright,
    ...(state?.meta ?? {}),
  }
  return exportJpeg(decoded.image, settings, options, maps, { values: meta, options: metaOptions }, geometry)
}

/** フォルダを選んで保存できるブラウザ(Chromeなど)では、まとめて1つのフォルダに書く */
export interface SaveTarget {
  save: (blob: Blob, name: string) => Promise<void>
}

interface DirectoryHandle {
  getFileHandle: (name: string, options: { create: boolean }) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>, close: () => Promise<void> }> }>
}

export const downloadBlob = (blob: Blob, name: string) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export const pickSaveTarget = async (): Promise<SaveTarget | null> => {
  const picker = (globalThis as { showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<DirectoryHandle> }).showDirectoryPicker
  if (picker) {
    try {
      const dir = await picker({ mode: 'readwrite' })
      return {
        save: async (blob, name) => {
          const writable = await (await dir.getFileHandle(name, { create: true })).createWritable()
          await writable.write(blob)
          await writable.close()
        },
      }
    }
    catch (cause) {
      // 選ぶのをやめたときは書き出さない
      if (cause instanceof DOMException && cause.name === 'AbortError') return null
    }
  }
  // フォルダを選べないブラウザでは1枚ずつダウンロードする
  return {
    save: async (blob, name) => {
      downloadBlob(blob, name)
      await new Promise(resolve => setTimeout(resolve, 400))
    },
  }
}
