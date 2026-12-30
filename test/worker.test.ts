import { describe, expect, it } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { defaultSettings } from '../app/utils/develop'
import { issuerOf, verifyAccessJwt } from '../worker/access'
import { AskError, askClaude, parseAskRequest, userMessage } from '../worker/ask'
import worker, { type Env } from '../worker/index'

const body = (extra: Record<string, unknown> = {}) => ({
  instruction: '  少し明るく  ',
  current: defaultSettings(),
  initial: { ...defaultSettings(), exposure: 0.3 },
  histogram: { luma: { mean: 0.4, p5: 0.05, p50: 0.4, p95: 0.9 }, channelMean: { r: 0.4, g: 0.4, b: 0.4 }, clippedShadows: 0, clippedHighlights: 0.01 },
  ...extra,
})

describe('/api/ask の入力', () => {
  it('決めた項目だけを残し、画素などの余計な値は捨てる', () => {
    const request = parseAskRequest(body({ pixels: [1, 2, 3], fileName: 'IMGP0001.PEF' }))
    expect(request.instruction).toBe('少し明るく')
    expect(Object.keys(request).sort()).toEqual(['current', 'histogram', 'initial', 'instruction', 'ranges'])
    expect(userMessage(request)).not.toContain('IMGP0001')
  })

  it('スライダーの値が欠けていれば断る', () => {
    expect(() => parseAskRequest(body({ current: { exposure: 0 } }))).toThrow(AskError)
    expect(() => parseAskRequest(body({ instruction: '' }))).toThrow(AskError)
  })

  it('ヒストグラムが壊れていれば無しとして扱う', () => {
    expect(parseAskRequest(body({ histogram: { luma: 'x' } })).histogram).toBeNull()
  })
})

describe('Claudeの返答', () => {
  const fakeClient = (response: Partial<{ stop_reason: string, parsed_output: unknown }>) =>
    ({ messages: { parse: async () => response } }) as unknown as Anthropic

  it('範囲外の値は収め、欠けた値は今の値のままにする', async () => {
    const request = parseAskRequest(body())
    const result = await askClaude(fakeClient({
      stop_reason: 'end_turn',
      parsed_output: { settings: { exposure: 9, saturation: -250, contrast: 12.4 }, reasons: ['明るく', 3] },
    }), 'claude-haiku-5-5', request)
    expect(result.settings.exposure).toBe(5)
    expect(result.settings.saturation).toBe(-100)
    expect(result.settings.contrast).toBe(12)
    expect(result.settings.shadows).toBe(0)
    expect(result.reasons).toEqual(['明るく'])
  })

  it('断られた・途中で切れたときはエラーにする', async () => {
    const request = parseAskRequest(body())
    await expect(askClaude(fakeClient({ stop_reason: 'refusal' }), 'm', request)).rejects.toMatchObject({ status: 422 })
    await expect(askClaude(fakeClient({ stop_reason: 'max_tokens', parsed_output: null }), 'm', request)).rejects.toMatchObject({ status: 502 })
  })
})

describe('Workerの入口', () => {
  const assets = { fetch: async () => new Response('asset') } as unknown as Fetcher
  const post = (url = 'https://rawlab.example.workers.dev/api/ask') =>
    new Request(url, { method: 'POST', body: JSON.stringify(body()), headers: { 'Content-Type': 'application/json' } })

  it('Accessの設定がなければ、キーがあってもAPIを使わせない', async () => {
    const env: Env = { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test' }
    const response = await worker.fetch(post(), env)
    expect(response.status).toBe(503)
  })

  it('Accessのトークンがなければ断る', async () => {
    const env: Env = { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test', ACCESS_TEAM_DOMAIN: 'myteam', ACCESS_AUD: 'aud' }
    const response = await worker.fetch(post(), env)
    expect(response.status).toBe(401)
  })

  it('ローカル用の省略は localhost でだけ効く', async () => {
    const env: Env = { ASSETS: assets, ASK_ALLOW_UNAUTHENTICATED: 'true' }
    expect((await worker.fetch(post(), env)).status).toBe(503)
    // localhost ではAccessを省き、キーがないことで止まる
    const local = await worker.fetch(post('http://localhost:8787/api/ask'), env)
    expect(local.status).toBe(503)
    expect(await local.json()).toEqual({ error: '言葉での調整のAPIが設定されていません' })
  })

  it('/api 以外は静的アセットを返す', async () => {
    const response = await worker.fetch(new Request('https://rawlab.example.workers.dev/'), { ASSETS: assets })
    expect(await response.text()).toBe('asset')
  })
})

describe('Cloudflare AccessのJWT', () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

  const setup = async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['sign', 'verify'],
    )
    const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' }
    const sign = async (payload: Record<string, unknown>, kid = 'k1') => {
      const head = `${encode({ alg: 'RS256', kid })}.${encode(payload)}`
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head))
      return `${head}.${Buffer.from(signature).toString('base64url')}`
    }
    return { sign, fetchKeys: async () => [jwk] }
  }

  const now = 1_800_000_000_000
  const valid = { iss: 'https://myteam.cloudflareaccess.com', aud: ['aud-1'], exp: now / 1000 + 600, email: 'me@example.com' }

  it('正しい署名・発行元・AUD・期限なら通す', async () => {
    const { sign, fetchKeys } = await setup()
    expect(await verifyAccessJwt(await sign(valid), { teamDomain: 'myteam', audience: 'aud-1', now, fetchKeys })).toBe(true)
  })

  it('AUD・発行元・期限・署名のどれかが違えば断る', async () => {
    const { sign, fetchKeys } = await setup()
    const options = { teamDomain: 'myteam', audience: 'aud-1', now, fetchKeys }
    expect(await verifyAccessJwt(await sign({ ...valid, aud: ['other'] }), options)).toBe(false)
    expect(await verifyAccessJwt(await sign({ ...valid, iss: 'https://evil.cloudflareaccess.com' }), options)).toBe(false)
    expect(await verifyAccessJwt(await sign({ ...valid, exp: now / 1000 - 1 }), options)).toBe(false)
    expect(await verifyAccessJwt(await sign(valid, 'unknown'), options)).toBe(false)
    const token = await sign(valid)
    const tampered = `${token.split('.')[0]}.${encode({ ...valid, aud: ['aud-1', 'x'] })}.${token.split('.')[2]}`
    expect(await verifyAccessJwt(tampered, options)).toBe(false)
    expect(await verifyAccessJwt('not-a-jwt', options)).toBe(false)
  })

  it('チーム名はどちらの書き方でも同じ発行元になる', () => {
    expect(issuerOf('myteam')).toBe('https://myteam.cloudflareaccess.com')
    expect(issuerOf('https://myteam.cloudflareaccess.com/')).toBe('https://myteam.cloudflareaccess.com')
  })
})
