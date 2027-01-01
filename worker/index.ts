import Anthropic from '@anthropic-ai/sdk'
import { AskError, DEFAULT_MODEL, MAX_BODY_BYTES, askClaude, parseAskRequest } from './ask'
import { LIMIT_MESSAGES, clientKey, jstDay, readLimits, type LimitResult } from './limit'

export { AskLimiter } from './limit'

/**
 * 画面と写真の処理はすべてブラウザ内(静的アセット)。
 * このWorkerは「言葉で調整」の /api/ask だけを受け持つ。写真のデータは受け取らない。
 */
export interface Env {
  ASSETS: Fetcher
  /** シークレット。Claude APIのキー */
  ANTHROPIC_API_KEY?: string
  ASK_MODEL?: string
  /** 回数を数える Durable Object。ないときはClaudeを使わない */
  ASK_LIMITER?: DurableObjectNamespace
  /** 1人(接続元IP)あたり1分の回数 */
  ASK_LIMIT_PER_MINUTE?: string
  /** 1人あたり1日(日本時間)の回数 */
  ASK_LIMIT_PER_DAY?: string
  /** 全体で1日の回数。0にするとClaudeを使わない */
  ASK_LIMIT_TOTAL_PER_DAY?: string
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  },
})

const NOT_CONFIGURED = '言葉での調整のAPIが設定されていません'

/** ほかのサイトのページから呼ばせない（ブラウザが付ける Origin で見分ける） */
const checkOrigin = (request: Request) => {
  const origin = request.headers.get('Origin')
  if (!origin) return
  let host = ''
  try {
    host = new URL(origin).host
  }
  catch {
    // 読めない Origin は下で断る
  }
  if (host !== new URL(request.url).host) throw new AskError('このページからは使えません', 403)
}

/** 回数の上限を確かめ、使えるなら1回分を数える */
const takeQuota = async (request: Request, env: Env, limiter: DurableObjectNamespace) => {
  const limits = readLimits(env)
  const now = Date.now()
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  const client = await clientKey(ip, jstDay(now))
  const stub = limiter.get(limiter.idFromName('global'))
  const response = await stub.fetch('https://limiter/take', {
    method: 'POST',
    body: JSON.stringify({ client, limits }),
  })
  const result = await response.json() as LimitResult
  if (!result.ok) throw new AskError(LIMIT_MESSAGES[result.reason], 429)
}

const handleAsk = async (request: Request, env: Env) => {
  if (request.method !== 'POST') return json({ error: 'POSTで送ってください' }, 405)
  try {
    const limiter = env.ASK_LIMITER
    if (!env.ANTHROPIC_API_KEY || !limiter || readLimits(env).totalPerDay === 0) throw new AskError(NOT_CONFIGURED, 503)
    checkOrigin(request)
    const text = await request.text()
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new AskError('送られた内容が大きすぎます', 413)
    let body: unknown
    try {
      body = JSON.parse(text)
    }
    catch {
      throw new AskError('送られた内容が読めません', 400)
    }
    const ask = parseAskRequest(body)
    // 読めない内容で回数を減らさないよう、中身を確かめてから数える
    await takeQuota(request, env, limiter)
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 15_000 })
    return json(await askClaude(client, env.ASK_MODEL || DEFAULT_MODEL, ask))
  }
  catch (error) {
    if (error instanceof AskError) return json({ error: error.message }, error.status)
    if (error instanceof Anthropic.RateLimitError) return json({ error: 'Claude APIの利用上限に達しました' }, 429)
    if (error instanceof Anthropic.AuthenticationError) return json({ error: 'Claude APIのキーが正しくありません' }, 502)
    if (error instanceof Anthropic.APIError) return json({ error: 'Claude APIでエラーが起きました' }, 502)
    console.error(error)
    return json({ error: '解釈に失敗しました' }, 500)
  }
}

export default {
  fetch: async (request, env) => {
    const url = new URL(request.url)
    if (url.pathname === '/api/ask') return handleAsk(request, env)
    return env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Env>
