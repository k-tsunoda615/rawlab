import { ADJUSTMENTS, clampSetting, diffSettings, type SettingKey } from './adjustments'
import type { DevelopSettings } from './develop'
import type { HistogramSummary } from './histogram'

/**
 * 言葉での調整に渡す内容。写真の画素やファイル名は含めず、数値の要約だけにする。
 * 外部のAIに解釈させる場合も、送るのはこの形だけにする(docs/PLAN.md 参照)。
 */
export interface AskRequest {
  instruction: string
  current: DevelopSettings
  /** 開いた直後(自動露出を適用した状態)の値 */
  initial: DevelopSettings
  ranges: Record<SettingKey, { min: number, max: number }>
  histogram: HistogramSummary | null
}

export interface AskProposal {
  /** 適用後の設定 */
  settings: DevelopSettings
  /** 何をどう解釈したか。画面に出す */
  reasons: string[]
}

/** 言葉を受け取り、新しいスライダー値を返す */
export type AskProvider = (request: AskRequest) => Promise<AskProposal & { source: 'claude' | 'local', notice?: string }>

export const buildAskRequest = (
  instruction: string,
  current: DevelopSettings,
  initial: DevelopSettings,
  histogram: HistogramSummary | null,
): AskRequest => ({
  instruction: instruction.trim().slice(0, 500),
  current: { ...current },
  initial: { ...initial },
  ranges: Object.fromEntries(ADJUSTMENTS.map(a => [a.key, { min: a.min, max: a.max }])) as AskRequest['ranges'],
  histogram,
})

type Deltas = Partial<Record<SettingKey, number>>

interface Rule {
  pattern: RegExp
  /** この言い回しがあるときは使わない(色を名指しした指示を、全体の調整にしない) */
  unless?: RegExp
  reason: string
  deltas: Deltas
}

const NATURAL = /(目|肉眼)で見た|見た目(に|の|どお|通)|見たまま|自然な感じ/

/** 「目で見た感じにして」だけの指示か。ほかの要望が混ざっていれば false */
export const isNaturalRequest = (instruction: string) =>
  /^(もっと)?((目|肉眼)で見た|見た目どおり|見た目通り|見たまま)(の|に|みたいな|ような)?(感じ|印象|雰囲気|とおり|通り|まま|色)?(に近く|に近づけ|に寄せ|で|に|っぽく)?(して|してください|て|てください|お願いします)?[。！!]?$/.test(instruction.trim())

/** カーブやヒストグラムでの自動補正だけの指示か */
export const isCurveRequest = (instruction: string) =>
  /^(トーン)?(カーブ|ヒストグラム)(を|で|から|に合わせて|を使って)?(自動で?|自動的に)?(整え|補正|調整|直)?(して|てください|してください|て)?[。！!]?$|^自動(で)?(補正|調整)(して|してください)?[。！!]?$/.test(instruction.trim())

/** 全部を元に戻すだけの指示か。カーブはClaudeに任せていないので、端末内で戻す */
export const isResetRequest = (instruction: string) =>
  /^(全部|すべて|全て)?(を)?(元に戻して?|リセット(して)?)(ください)?[。！!]?$/.test(instruction.trim())

const SKY_PART = /空(を|が|の|は|だけ)[^、。]*(青|濃|鮮やか|あざやか|色)|青空/
const BLUE_PART = /(海|水面|青)(を|が|の|は)[^、。]*(青|濃|鮮やか|あざやか|色)/
const SKY_OR_BLUE = new RegExp(`${SKY_PART.source}|${BLUE_PART.source}`)
const GREEN_PART = /(緑|葉|草|木|森|芝)(を|が|の|は)[^、。]*(緑|濃|鮮やか|あざやか|色)/

// 1回の指示で動かす標準の量。「少し」で半分、「かなり」で1.6倍
const RULES: Rule[] = [
  { pattern: /暗すぎ|もっと明る|明るく|明るめ|明るい感じ|露出を上げ/, reason: '明るく', deltas: { exposure: 0.4 } },
  { pattern: /明るすぎ|もっと暗|暗く|暗め|露出を下げ/, unless: /空(を|が|の|は|だけ)[^、。]*暗/, reason: '暗く', deltas: { exposure: -0.4 } },
  { pattern: /白飛び|飛んで|ハイライト(を|が)?(抑え|下げ|落と|戻)|空を(出|残|戻)|明るい(部分|所|ところ)を(抑え|暗く)/, reason: 'ハイライトを抑える', deltas: { highlights: -30 } },
  { pattern: /ハイライト(を|が)?(上げ|明るく|強く)/, reason: 'ハイライトを上げる', deltas: { highlights: 25 } },
  { pattern: /黒つぶれ|つぶれて|潰れて|影を(明るく|持ち上げ|起こ)|暗い(部分|所|ところ)を(明るく|持ち上げ|起こ)|シャドウ(を|が)?(上げ|持ち上げ|明るく|起こ)|暗部を(明るく|持ち上げ|起こ)/, reason: '暗い部分を持ち上げる', deltas: { shadows: 30 } },
  { pattern: /影を(締め|暗く|落と)|黒を締め|シャドウ(を|が)?(下げ|締め|暗く|落と)|引き締め/, reason: '暗い部分を締める', deltas: { shadows: -20 } },
  { pattern: /メリハリ|くっきり|はっきり|コントラスト(を|が)?(上げ|強|高)|硬く/, reason: 'コントラストを上げる', deltas: { contrast: 20 } },
  { pattern: /柔らか|やわらか|ふんわり|フラット|眠く|コントラスト(を|が)?(下げ|弱|低)/, reason: 'コントラストを下げる', deltas: { contrast: -20 } },
  { pattern: /暖か|温か|あたたか|暖色|黄色く|オレンジ|赤みを(足|加|増)|青(っぽさ|っぽいの|み)を(取|消|減)|青(かぶり|被り)/, unless: SKY_OR_BLUE, reason: '暖かい色に', deltas: { temperature: 15 } },
  { pattern: /冷た|涼し|寒色|クール|青く|青みを(足|加|増)|黄色(っぽさ|っぽいの|み)を(取|消|減)|黄(かぶり|被り)|オレンジ(っぽさ|っぽいの|み)を(取|消|減)/, unless: SKY_OR_BLUE, reason: '涼しい色に', deltas: { temperature: -15 } },
  { pattern: /緑(っぽさ|っぽいの|み)を(取|消|減)|緑(かぶり|被り)|マゼンタ(寄り|を足)/, reason: '緑かぶりを取る', deltas: { tint: 12 } },
  { pattern: /(赤紫|マゼンタ|ピンク)(っぽさ|っぽいの|み)を(取|消|減)|(マゼンタ|ピンク)(かぶり|被り)|緑(寄り|を足)/, reason: '赤紫かぶりを取る', deltas: { tint: -12 } },
  { pattern: SKY_PART, reason: '空を青く', deltas: { skyBlue: 45, skyLuminance: -20 } },
  { pattern: /空(を|が|の|は|だけ)[^、。]*(暗|落と)/, reason: '空を暗く', deltas: { skyLuminance: -25 } },
  { pattern: BLUE_PART, unless: SKY_PART, reason: '海などの青を濃く', deltas: { blueSaturation: 40, blueLuminance: -20 } },
  { pattern: GREEN_PART, reason: '草木の緑を濃く', deltas: { greenSaturation: 35, greenLuminance: -10 } },
  { pattern: NATURAL, reason: '見た目に近く(場所ごとの明暗差を縮め、メリハリと色を補う)', deltas: { balance: 40, contrast: 10, saturation: 8 } },
  { pattern: /(かすみ|霞|霞み|もや|モヤ|靄)[^、。]*(取|消|除|減|なく|抜)|かすみ除去/, reason: 'かすみを取る', deltas: { dehaze: 40 } },
  { pattern: /(ノイズ|ざらつき|ザラつき|ざらざら)[^、。]*(取|消|除|減|なく|抑)|ノイズ除去/, reason: 'ノイズを取る', deltas: { denoise: 50 } },
  { pattern: /鮮やか|あざやか|カラフル|彩度(を|が)?(上げ|強|高)|色を(濃く|強く|出)|色が薄/, unless: new RegExp(`${SKY_PART.source}|${BLUE_PART.source}|${GREEN_PART.source}`), reason: '色を鮮やかに', deltas: { saturation: 20 } },
  { pattern: /落ち着|渋く|淡く|くすみ|彩度(を|が)?(下げ|弱|低)|色を(薄く|弱く|抑え)|派手すぎ|色が濃すぎ/, reason: '色を控えめに', deltas: { saturation: -20 } },
  { pattern: /夕焼け|夕日|ゴールデン/, reason: '夕焼けらしく(暖かく、少し鮮やかに)', deltas: { temperature: 25, saturation: 10, highlights: -10 } },
  { pattern: /透明感|爽やか|さわやか/, reason: '透明感(明るく、軽く、少し涼しく)', deltas: { exposure: 0.25, contrast: -10, highlights: -15, shadows: 15, temperature: -8 } },
  { pattern: /フィルム(風|っぽ|調)|レトロ|ノスタルジ/, reason: 'フィルム風(柔らかく、色を控えめに、少し暖かく)', deltas: { contrast: -15, saturation: -15, shadows: 10, temperature: 6 } },
  { pattern: /ドラマチック|劇的|重厚/, reason: 'ドラマチック(メリハリと空の階調)', deltas: { contrast: 25, highlights: -40, shadows: 20, saturation: 10 } },
  { pattern: /hdr|HDR|階調を(出|残)|全体の階調/, reason: '明暗差を縮める', deltas: { balance: 60 } },
]

const NAMES: [RegExp, SettingKey][] = [
  [/露出|(?<!(?:空|青|緑|オレンジ)の)明るさ/, 'exposure'],
  [/空の青さ/, 'skyBlue'],
  [/空の明るさ/, 'skyLuminance'],
  [/青の鮮やかさ/, 'blueSaturation'],
  [/青の明るさ/, 'blueLuminance'],
  [/緑の鮮やかさ/, 'greenSaturation'],
  [/緑の明るさ/, 'greenLuminance'],
  [/オレンジの鮮やかさ/, 'orangeSaturation'],
  [/オレンジの明るさ/, 'orangeLuminance'],
  [/明暗(の)?バランス/, 'balance'],
  [/かすみ(除去)?/, 'dehaze'],
  [/ノイズ(除去)?/, 'denoise'],
  [/ハイライト/, 'highlights'],
  [/シャドウ|シャドー/, 'shadows'],
  [/コントラスト/, 'contrast'],
  [/色温度/, 'temperature'],
  [/色かぶり|色被り|ティント/, 'tint'],
  [/彩度/, 'saturation'],
]

const STRONG = /かなり|もっと|すごく|大きく|強く|思い切り|しっかり|だいぶ|ぐっと/
const WEAK = /少し|すこし|ちょっと|やや|わずか|ほんのり|軽く|気持ち|若干/

/** 全角の数字と記号を半角にする */
const normalize = (text: string) =>
  text
    .replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[＋]/g, '+')
    .replace(/[－−ー‐]/g, (c, offset: number, whole: string) => (/[\d.]/.test(whole[offset + 1] ?? '') ? '-' : c))

/** 「露出を+0.5」「彩度30に」「コントラスト-10」のような数値の指示 */
const numericChanges = (text: string, current: DevelopSettings) => {
  const result: { key: SettingKey, value: number, reason: string }[] = []
  for (const [pattern, key] of NAMES) {
    const match = new RegExp(`(?:${pattern.source})\\s*(?:を|は|が)?\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*(に|へ|まで)?`).exec(text)
    if (!match) continue
    const value = Number(match[1])
    const absolute = !!match[2] || !/^[+-]/.test(match[1]!)
    const label = ADJUSTMENTS.find(a => a.key === key)!.label
    result.push(absolute
      ? { key, value, reason: `${label}を${value}に` }
      : { key, value: current[key] + value, reason: `${label}を${value > 0 ? '+' : ''}${value}` })
  }
  return result
}

/** 端末内で動く、決まった言い回しを解釈する方式。外部には何も送らない */
export const interpretLocally = (request: AskRequest): AskProposal => {
  const text = normalize(request.instruction)
  const next = { ...request.current }
  const reasons: string[] = []

  if (/元に戻|リセット|最初の状態|撮影時の状態/.test(text)) {
    return { settings: { ...request.initial }, reasons: ['開いた直後の状態に戻す'] }
  }
  if (/モノクロ|白黒|モノトーン/.test(text)) {
    next.saturation = -100
    reasons.push('モノクロ(彩度を-100)')
  }

  const numeric = numericChanges(text, request.current)
  const fixed = new Set(numeric.map(n => n.key))
  for (const { key, value, reason } of numeric) {
    next[key] = value
    reasons.push(reason)
  }

  const scale = STRONG.test(text) ? 1.6 : WEAK.test(text) ? 0.5 : 1
  for (const rule of RULES) {
    if (!rule.pattern.test(text) || rule.unless?.test(text)) continue
    let applied = false
    for (const [key, delta] of Object.entries(rule.deltas) as [SettingKey, number][]) {
      if (fixed.has(key)) continue
      next[key] += delta * scale
      applied = true
    }
    if (applied) reasons.push(rule.reason)
  }

  // 明るさの要望で、もともと白飛びが多い写真はハイライトも少し抑える
  const clipped = request.histogram?.clippedHighlights ?? 0
  if (next.exposure > request.current.exposure && clipped > 0.02 && !fixed.has('highlights')) {
    next.highlights -= 15
    reasons.push('白飛びが多いのでハイライトも少し抑える')
  }

  for (const { key } of ADJUSTMENTS) next[key] = clampSetting(key, next[key])
  return { settings: next, reasons }
}

export const localProvider: AskProvider = async request => ({ ...interpretLocally(request), source: 'local' })

/** 受け取った設定を範囲に収める。欠けた項目は今の値のまま */
export const sanitizeSettings = (value: unknown, current: DevelopSettings): DevelopSettings => {
  const source = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const next = { ...current }
  for (const { key } of ADJUSTMENTS) {
    const v = source[key]
    if (typeof v === 'number' && Number.isFinite(v)) next[key] = clampSetting(key, v)
  }
  return next
}

const ASK_TIMEOUT = 20_000

/**
 * 同じ配信元の /api/ask (Cloudflare Worker) 経由でClaudeに解釈させる。
 * 使えないとき(未設定・未ログイン・通信できない)は端末内のルールで解釈する。
 */
export const remoteProvider = (endpoint = '/api/ask'): AskProvider => async request => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT)
  let notice = 'Claudeに接続できなかったため、端末内で解釈しました'
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })
    const body = await response.json().catch(() => null) as { settings?: unknown, reasons?: unknown, error?: string } | null
    if (response.ok && body?.settings) {
      const reasons = Array.isArray(body.reasons) ? body.reasons.filter((r): r is string => typeof r === 'string').slice(0, 8) : []
      return { settings: sanitizeSettings(body.settings, request.current), reasons, source: 'claude' }
    }
    if (body?.error) notice = `${body.error}。端末内で解釈しました`
  }
  catch {
    // 通信できないときは下の端末内の解釈に任せる
  }
  finally {
    clearTimeout(timer)
  }
  return { ...interpretLocally(request), source: 'local', notice }
}

/** 空が見つからない写真では、空への調整を青い部分への調整に置き換える */
export const withoutSky = ({ settings, reasons }: AskProposal, current: DevelopSettings): AskProposal => {
  const blue = settings.skyBlue - current.skyBlue
  const luminance = settings.skyLuminance - current.skyLuminance
  if (!blue && !luminance) return { settings, reasons }
  return {
    settings: {
      ...settings,
      skyBlue: current.skyBlue,
      skyLuminance: current.skyLuminance,
      blueSaturation: clampSetting('blueSaturation', settings.blueSaturation + blue),
      blueLuminance: clampSetting('blueLuminance', settings.blueLuminance + luminance),
    },
    reasons: [...reasons, '空を見つけられなかったので、青い部分全体を調整'],
  }
}

/** 提案が今の状態から何を変えるか */
export const proposalChanges = (current: DevelopSettings, proposal: AskProposal) => diffSettings(current, proposal.settings)
