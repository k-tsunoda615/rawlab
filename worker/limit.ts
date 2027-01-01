/**
 * 「言葉で調整」の回数制限。ログインなしで誰でも使えるため、Claude APIの費用に上限を付ける。
 *
 * - 1人（接続元IP）あたり: 1分と1日の回数
 * - 全体: 1日の回数
 *
 * 数え方を1か所にそろえるため、Durable Object 1つ（名前 "global"）で数える。
 * IPはそのまま残さず、日付と合わせたハッシュにする。日付（日本時間）が変わったら全部消す。
 */

export interface AskLimits {
  perMinute: number
  perDay: number
  totalPerDay: number
}

export type LimitResult =
  | { ok: true }
  | { ok: false, reason: 'minute' | 'day' | 'total' }

/** 上限に達したときに画面へ出す文。画面側で「。端末内で解釈しました」が続く */
export const LIMIT_MESSAGES: Record<Exclude<LimitResult, { ok: true }>['reason'], string> = {
  minute: '短い間に続けて使われたため、少し待ってからClaudeに聞きます',
  day: '今日Claudeに聞ける回数を使い切りました',
  total: '今日のClaudeの利用が全体の上限に達しました',
}

/** 上限の設定を読む。数でない値は既定値にする。全体の上限を0にするとClaudeを使わない */
export const readLimits = (env: { ASK_LIMIT_PER_MINUTE?: string, ASK_LIMIT_PER_DAY?: string, ASK_LIMIT_TOTAL_PER_DAY?: string }): AskLimits => {
  const num = (value: string | undefined, fallback: number) => {
    const n = Number(value)
    return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
  }
  return {
    perMinute: num(env.ASK_LIMIT_PER_MINUTE, 5),
    perDay: num(env.ASK_LIMIT_PER_DAY, 30),
    totalPerDay: num(env.ASK_LIMIT_TOTAL_PER_DAY, 500),
  }
}

/** 日本時間の日付 (YYYY-MM-DD) */
export const jstDay = (now: number) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)

/** 接続元を、その日だけ使える短い識別子にする（IPそのものは残さない） */
export const clientKey = async (ip: string, day: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}`))
  return [...new Uint8Array(digest).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Durable Object のストレージのうち、使う部分だけ */
export interface LimitStorage {
  get: <T>(key: string) => Promise<T | undefined>
  put: <T>(key: string, value: T) => Promise<void>
  deleteAll: () => Promise<void>
}

/** 上限内なら1回分を数えて ok を返す。上限を超えたら数えない */
export const takeOne = async (
  storage: LimitStorage, client: string, limits: AskLimits, now: number,
): Promise<LimitResult> => {
  const day = jstDay(now)
  if (await storage.get<string>('day') !== day) {
    await storage.deleteAll()
    await storage.put('day', day)
  }
  const total = await storage.get<number>('total') ?? 0
  if (total >= limits.totalPerDay) return { ok: false, reason: 'total' }
  const perDay = await storage.get<number>(`d:${client}`) ?? 0
  if (perDay >= limits.perDay) return { ok: false, reason: 'day' }
  const minute = Math.floor(now / 60_000)
  const recent = await storage.get<{ minute: number, count: number }>(`m:${client}`)
  const inMinute = recent?.minute === minute ? recent.count : 0
  if (inMinute >= limits.perMinute) return { ok: false, reason: 'minute' }

  await storage.put('total', total + 1)
  await storage.put(`d:${client}`, perDay + 1)
  await storage.put(`m:${client}`, { minute, count: inMinute + 1 })
  return { ok: true }
}

/**
 * 回数を数える Durable Object。Workerから { client, limits } を POST で受け、LimitResult を返す。
 * 同じオブジェクトへのリクエストは順に処理されるので、同時に来ても数え間違えない。
 */
export class AskLimiter {
  constructor(private readonly state: { storage: LimitStorage }) {}

  // 実行環境がクラスのメソッドとして呼ぶ入口なので、ここだけアロー関数にしない
  async fetch(request: Request) {
    const { client, limits } = await request.json() as { client: string, limits: AskLimits }
    return Response.json(await takeOne(this.state.storage, client, limits, Date.now()))
  }
}
