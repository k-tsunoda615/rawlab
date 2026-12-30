import Anthropic from '@anthropic-ai/sdk'
import { verifyAccessJwt } from './access'
import { AskError, DEFAULT_MODEL, MAX_BODY_BYTES, askClaude, parseAskRequest } from './ask'

/**
 * 画面と写真の処理はすべてブラウザ内(静的アセット)。
 * このWorkerは「言葉で調整」の /api/ask だけを受け持つ。写真のデータは受け取らない。
 */
export interface Env {
  ASSETS: Fetcher
  /** シークレット。Claude APIのキー */
  ANTHROPIC_API_KEY?: string
  /** シークレット。Cloudflare Zero Trust のチーム名(例: myteam または myteam.cloudflareaccess.com) */
  ACCESS_TEAM_DOMAIN?: string
  /** シークレット。Accessのアプリケーションの Audience (AUD) タグ */
  ACCESS_AUD?: string
  ASK_MODEL?: string
  /** ローカルの wrangler dev 専用。.dev.vars に "true" と書いたときだけAccessの確認を省く */
  ASK_ALLOW_UNAUTHENTICATED?: string
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  },
})

const authorize = async (request: Request, env: Env) => {
  if (env.ASK_ALLOW_UNAUTHENTICATED === 'true' && new URL(request.url).hostname === 'localhost') return
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    throw new AskError('言葉での調整のAPIが設定されていません', 503)
  }
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  const ok = token && await verifyAccessJwt(token, { teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD })
  if (!ok) throw new AskError('ログインが確認できません', 401)
}

const handleAsk = async (request: Request, env: Env) => {
  if (request.method !== 'POST') return json({ error: 'POSTで送ってください' }, 405)
  try {
    await authorize(request, env)
    if (!env.ANTHROPIC_API_KEY) throw new AskError('言葉での調整のAPIが設定されていません', 503)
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
