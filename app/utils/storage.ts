/**
 * 端末内(IndexedDB)への保存。調整内容とプリセットだけを入れ、RAW本体や画像は入れない。
 * 使えないブラウザ(プライベートモードなど)では保存せずに動く。
 */
// 旧名のまま。変えると、これまでに保存した調整とプリセットが読めなくなる
const DB_NAME = 'rawlab'
const VERSION = 1
export const STORES = { photos: 'photos', presets: 'presets' } as const
type Store = typeof STORES[keyof typeof STORES]

let opening: Promise<IDBDatabase | null> | null = null

const openDb = () => {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    const request = indexedDB.open(DB_NAME, VERSION)
    request.onupgradeneeded = () => {
      for (const name of Object.values(STORES)) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
  return opening
}

const run = async <T>(store: Store, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDb()
  if (!db) return undefined
  return new Promise<T | undefined>((resolve) => {
    try {
      const request = action(db.transaction(store, mode).objectStore(store))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(undefined)
    }
    catch {
      resolve(undefined)
    }
  })
}

export const loadItem = (store: Store, key: string) => run<unknown>(store, 'readonly', s => s.get(key))
export const saveItem = (store: Store, key: string, value: unknown) => run(store, 'readwrite', s => s.put(value, key))
export const removeItem = (store: Store, key: string) => run(store, 'readwrite', s => s.delete(key))
export const loadAll = async (store: Store) => (await run<unknown[]>(store, 'readonly', s => s.getAll())) ?? []
