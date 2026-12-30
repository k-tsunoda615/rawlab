/**
 * Cloudflare Access が付ける JWT (Cf-Access-Jwt-Assertion) を確かめる。
 * Accessを通っていないリクエストでAPIキーを使わせないため、設定がなければ拒否する。
 */

interface Jwk extends JsonWebKey { kid?: string }

const decoder = new TextDecoder()

const base64url = (text: string) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0))
}

/** "myteam" でも "myteam.cloudflareaccess.com" でも、発行元のURLにそろえる */
export const issuerOf = (teamDomain: string) => {
  const host = teamDomain.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return `https://${host.includes('.') ? host : `${host}.cloudflareaccess.com`}`
}

export type FetchKeys = (issuer: string) => Promise<Jwk[]>

const KEY_CACHE_MS = 60 * 60 * 1000
let cache: { issuer: string, keys: Jwk[], at: number } | null = null

export const fetchAccessKeys: FetchKeys = async issuer => {
  if (cache && cache.issuer === issuer && Date.now() - cache.at < KEY_CACHE_MS) return cache.keys
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`)
  if (!response.ok) throw new Error(`Accessの公開鍵を取得できません (${response.status})`)
  const { keys } = await response.json() as { keys: Jwk[] }
  cache = { issuer, keys, at: Date.now() }
  return keys
}

export const verifyAccessJwt = async (
  token: string,
  { teamDomain, audience, now = Date.now(), fetchKeys = fetchAccessKeys }:
  { teamDomain: string, audience: string, now?: number, fetchKeys?: FetchKeys },
) => {
  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string]
  let header: { alg?: string, kid?: string }
  let payload: { aud?: string | string[], exp?: number, nbf?: number, iss?: string, email?: string }
  try {
    header = JSON.parse(decoder.decode(base64url(headerPart)))
    payload = JSON.parse(decoder.decode(base64url(payloadPart)))
  }
  catch {
    return false
  }
  if (header.alg !== 'RS256') return false

  const issuer = issuerOf(teamDomain)
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  const seconds = now / 1000
  if (payload.iss !== issuer || !audiences.includes(audience)) return false
  if (typeof payload.exp !== 'number' || payload.exp < seconds) return false
  if (typeof payload.nbf === 'number' && payload.nbf > seconds + 60) return false

  const keys = await fetchKeys(issuer)
  const jwk = keys.find(k => k.kid === header.kid)
  if (!jwk) return false
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64url(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  )
}
