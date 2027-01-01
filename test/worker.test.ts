import { describe, expect, it } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { defaultSettings } from '../app/utils/develop'
import { AskLimiter, clientKey, jstDay, readLimits, takeOne, type LimitStorage } from '../worker/limit'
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

  const memoryStorage = (): LimitStorage & { data: Map<string, unknown> } => {
    const data = new Map<string, unknown>()
    return {
      data,
      get: async <T>(key: string) => data.get(key) as T | undefined,
      put: async <T>(key: string, value: T) => { data.set(key, value) },
      deleteAll: async () => { data.clear() },
    }
  }
  const limiterNamespace = (storage = memoryStorage()) => {
    const object = new AskLimiter({ storage })
    return {
      idFromName: () => ({}),
      get: () => ({ fetch: (url: string, init: RequestInit) => object.fetch(new Request(url, init)) }),
    } as unknown as DurableObjectNamespace
  }

  it('キーがなければClaudeを使わない', async () => {
    const response = await worker.fetch(post(), { ASSETS: assets, ASK_LIMITER: limiterNamespace() })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: '言葉での調整のAPIが設定されていません' })
  })

  it('回数を数える仕組みがない、または全体の上限が0なら、キーがあってもClaudeを使わない', async () => {
    expect((await worker.fetch(post(), { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test' })).status).toBe(503)
    const off: Env = { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test', ASK_LIMITER: limiterNamespace(), ASK_LIMIT_TOTAL_PER_DAY: '0' }
    expect((await worker.fetch(post(), off)).status).toBe(503)
  })

  it('ほかのサイトのページからは使わせない', async () => {
    const request = new Request('https://genzo.uniorigo.com/api/ask', {
      method: 'POST', body: JSON.stringify(body()), headers: { 'Content-Type': 'application/json', 'Origin': 'https://evil.example' },
    })
    const env: Env = { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test', ASK_LIMITER: limiterNamespace() }
    expect((await worker.fetch(request, env)).status).toBe(403)
  })

  it('上限に達したらClaudeに聞かずに断り、読めない内容では回数を減らさない', async () => {
    const storage = memoryStorage()
    const env: Env = { ASSETS: assets, ANTHROPIC_API_KEY: 'sk-test', ASK_LIMITER: limiterNamespace(storage), ASK_LIMIT_PER_DAY: '0' }
    const response = await worker.fetch(post(), env)
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: '今日Claudeに聞ける回数を使い切りました' })
    const broken = new Request('https://rawlab.example.workers.dev/api/ask', { method: 'POST', body: '{' })
    expect((await worker.fetch(broken, { ...env, ASK_LIMIT_PER_DAY: '5' })).status).toBe(400)
    expect(storage.data.get('total')).toBeUndefined()
  })

  it('/api 以外は静的アセットを返す', async () => {
    const response = await worker.fetch(new Request('https://rawlab.example.workers.dev/'), { ASSETS: assets })
    expect(await response.text()).toBe('asset')
  })
})

describe('回数制限', () => {
  const storage = (): LimitStorage => {
    const data = new Map<string, unknown>()
    return {
      get: async <T>(key: string) => data.get(key) as T | undefined,
      put: async <T>(key: string, value: T) => { data.set(key, value) },
      deleteAll: async () => { data.clear() },
    }
  }
  const limits = { perMinute: 2, perDay: 3, totalPerDay: 4 }
  const t0 = Date.UTC(2027, 0, 1, 3, 0, 0)

  it('1人あたり1分・1日、全体の1日の順に上限を見る', async () => {
    const s = storage()
    expect(await takeOne(s, 'a', limits, t0)).toEqual({ ok: true })
    expect(await takeOne(s, 'a', limits, t0 + 1000)).toEqual({ ok: true })
    expect(await takeOne(s, 'a', limits, t0 + 2000)).toEqual({ ok: false, reason: 'minute' })
    expect(await takeOne(s, 'a', limits, t0 + 61_000)).toEqual({ ok: true })
    expect(await takeOne(s, 'a', limits, t0 + 122_000)).toEqual({ ok: false, reason: 'day' })
    expect(await takeOne(s, 'b', limits, t0 + 122_000)).toEqual({ ok: true })
    expect(await takeOne(s, 'c', limits, t0 + 122_000)).toEqual({ ok: false, reason: 'total' })
  })

  it('日本時間で日付が変わると数え直す', async () => {
    const s = storage()
    const full = { perMinute: 9, perDay: 1, totalPerDay: 9 }
    const beforeMidnight = Date.UTC(2027, 0, 1, 14, 59, 0) // 日本時間 23:59
    expect(await takeOne(s, 'a', full, beforeMidnight)).toEqual({ ok: true })
    expect(await takeOne(s, 'a', full, beforeMidnight + 30_000)).toEqual({ ok: false, reason: 'day' })
    expect(await takeOne(s, 'a', full, beforeMidnight + 60_000)).toEqual({ ok: true })
    expect(jstDay(beforeMidnight + 60_000)).toBe('2027-01-02')
  })

  it('上限の設定は数でなければ既定値にする', () => {
    expect(readLimits({})).toEqual({ perMinute: 5, perDay: 30, totalPerDay: 500 })
    expect(readLimits({ ASK_LIMIT_PER_DAY: '10', ASK_LIMIT_PER_MINUTE: 'x', ASK_LIMIT_TOTAL_PER_DAY: '0' }))
      .toEqual({ perMinute: 5, perDay: 10, totalPerDay: 0 })
  })

  it('IPはそのまま残さず、日ごとに変わる識別子にする', async () => {
    const a = await clientKey('203.0.113.5', '2027-01-01')
    expect(a).not.toContain('203')
    expect(a).toHaveLength(24)
    expect(await clientKey('203.0.113.5', '2027-01-02')).not.toBe(a)
  })
})
