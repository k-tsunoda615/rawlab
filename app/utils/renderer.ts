import { CURVE_LUT_SIZE, buildCurveLut, hasCurve } from './curve'
import {
  COLOR_BANDS, LUT_MAX_EV, LUT_MIN_EV, LUT_SIZE, MIDDLE_GRAY, bandAmounts, buildToneLut, channelGains,
  type DevelopSettings, type LinearImage,
} from './develop'
import type { PhotoMaps } from './natural'

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const glslVec3 = (values: readonly number[]) => `vec3(${values.map(v => v.toFixed(1)).join(', ')})`

// ノイズ除去とシャープが見る範囲(画素)。書き出しのタイルはこの分だけ広く読み、継ぎ目を出さない
const DENOISE_REACH = 4
const SHARPEN_REACH = 5
const REACH = DENOISE_REACH + SHARPEN_REACH
/** シャープの半径(画素)の上限。見る範囲(SHARPEN_REACH)に収まるようにする */
export const SHARPEN_SIGMA_LIMIT = SHARPEN_REACH / 2

/**
 * シャープの量・半径・マスクをシェーダーに渡す値にする。
 * 半径は元の大きさの画素で決め、縮小した画像ではその分だけ小さくする。
 * 縮小した画像では半径が1画素に満たず、シャープはほとんど見えない(等倍表示で確かめる)
 */
export const sharpenParams = (settings: Pick<DevelopSettings, 'sharpenAmount' | 'sharpenRadius' | 'sharpenMasking'>, scale: number) => {
  const sigma = Math.min(SHARPEN_SIGMA_LIMIT, settings.sharpenRadius * Math.min(1, scale))
  return {
    amount: sigma >= 0.25 ? (settings.sharpenAmount / 100) * 1.4 : 0,
    sigma: Math.max(sigma, 0.25),
    mask: settings.sharpenMasking / 100,
  }
}

/**
 * ノイズ除去。まわり7×7画素のうち、模様の似た画素だけを平均する(non-local means の小さな版)。
 * 明るさの平方根で比べ、ノイズの大きさを暗部と明部で揃える。
 */
const DENOISE = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;

uniform usampler2D uImage;
uniform ivec2 uSize;
uniform float uNoise;
uniform float uAmount;
out uvec4 outColor;

// x: 明るさ、yz: 色の偏り
vec3 read(ivec2 p) {
  vec3 c = sqrt(vec3(texelFetch(uImage, clamp(p, ivec2(0), uSize - 1), 0).rgb) / 65535.0);
  return vec3(dot(c, vec3(0.25, 0.5, 0.25)), c.r - c.g, c.b - c.g);
}

const ivec2 PATCH[5] = ivec2[5](ivec2(0), ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 here[5];
  for (int k = 0; k < 5; k++) here[k] = read(at + PATCH[k]);
  float variance = uNoise * uNoise;
  float sumY = 0.0;
  float weightY = 0.0;
  vec2 sumC = vec2(0.0);
  float weightC = 0.0;
  for (int y = -3; y <= 3; y++) {
    for (int x = -3; x <= 3; x++) {
      ivec2 p = at + ivec2(x, y);
      vec3 there = read(p);
      float d = 0.0;
      for (int k = 0; k < 5; k++) {
        float gap = here[k].x - (k == 0 ? there.x : read(p + PATCH[k]).x);
        d += gap * gap;
      }
      // ノイズだけで生じる差(分散の2倍)を引き、残りを模様の違いとみなす
      float excess = max(d / 5.0 - 2.0 * variance, 0.0) / variance;
      vec2 tint = there.yz - here[0].yz;
      float wy = exp(-excess / 1.5);
      float wc = exp(-excess / 6.0 - dot(tint, tint) / (60.0 * variance));
      sumY += there.x * wy;
      weightY += wy;
      sumC += there.yz * wc;
      weightC += wc;
    }
  }
  // 明るさのざらつきは少し残し、のっぺりさせない。色のざらつきは残さない
  float luma = mix(here[0].x, sumY / weightY, uAmount * 0.85);
  vec2 chroma = mix(here[0].yz, sumC / weightC, min(uAmount * 1.5, 1.0));
  float g = luma - 0.25 * (chroma.x + chroma.y);
  vec3 c = max(vec3(g + chroma.x, g, g + chroma.y), 0.0);
  outColor = uvec4(min(c * c, 1.0) * 65535.0 + 0.5, 65535u);
}`

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2D;

uniform usampler2D uImage;
uniform sampler2D uTone;
uniform int uHeight;
uniform vec3 uGain;
uniform float uSaturation;
uniform vec3 uBandSaturation;
uniform vec3 uBandLuminance;
uniform sampler2D uSky;
uniform vec2 uSkyAmount;
uniform ivec2 uOffset;
uniform vec2 uImageSize;
uniform ivec2 uInner;
uniform sampler2D uLocal;
uniform float uBalance;
uniform float uBaseEv;
uniform float uDehaze;
uniform vec3 uAir;
uniform sampler2D uCurve;
uniform bool uHasCurve;
uniform bool uClipWarning;
uniform ivec2 uLoaded;
uniform float uSharpAmount;
uniform float uSharpSigma;
uniform float uSharpMask;
out vec4 outColor;

const vec3 LUMA = vec3(0.2627, 0.6780, 0.0593);
const mat3 REC2020_TO_SRGB = mat3(
  1.6605, -0.1246, -0.0182,
  -0.5876, 1.1329, -0.1006,
  -0.0728, -0.0083, 1.1187
);

vec2 tone(float v) {
  float ev = log2(max(v, 1e-6));
  float p = clamp((ev - (${LUT_MIN_EV.toFixed(1)})) / ${(LUT_MAX_EV - LUT_MIN_EV).toFixed(1)}, 0.0, 1.0) * ${(LUT_SIZE - 1).toFixed(1)};
  int i = min(int(p), ${LUT_SIZE - 2});
  return mix(texelFetch(uTone, ivec2(i, 0), 0).rg, texelFetch(uTone, ivec2(i + 1, 0), 0).rg, p - float(i));
}

vec3 curve(vec3 v) {
  vec3 p = clamp(v, 0.0, 1.0) * ${(CURVE_LUT_SIZE - 1).toFixed(1)};
  ivec3 i = min(ivec3(p), ${CURVE_LUT_SIZE - 2});
  vec3 low = vec3(texelFetch(uCurve, ivec2(i.r, 0), 0).r, texelFetch(uCurve, ivec2(i.g, 0), 0).g, texelFetch(uCurve, ivec2(i.b, 0), 0).b);
  vec3 high = vec3(texelFetch(uCurve, ivec2(i.r + 1, 0), 0).r, texelFetch(uCurve, ivec2(i.g + 1, 0), 0).g, texelFetch(uCurve, ivec2(i.b + 1, 0), 0).b);
  return mix(low, high, p - vec3(i));
}

// 画素の色相が各色域(青・緑・オレンジ)にどれだけ入るか。灰色に近い画素には効かせない
vec3 bandWeights(vec3 c) {
  c = max(c, 0.0);
  float high = max(c.r, max(c.g, c.b));
  float range = high - min(c.r, min(c.g, c.b));
  if (range <= 1e-6) return vec3(0.0);
  float hue = high == c.r ? (c.g - c.b) / range : high == c.g ? 2.0 + (c.b - c.r) / range : 4.0 + (c.r - c.g) / range;
  vec3 away = abs(mod(hue * 60.0 - ${glslVec3(COLOR_BANDS.map(b => b.hue))} + 180.0, 360.0) - 180.0);
  vec3 inside = 1.0 - smoothstep(${glslVec3(COLOR_BANDS.map(b => b.full))}, ${glslVec3(COLOR_BANDS.map(b => b.zero))}, away);
  return inside * smoothstep(0.08, 0.3, range / high);
}

// 画素がどれだけ空か。sky は近くの空の [log2輝度, log2(R/G), log2(B/G), 範囲]
float skyWeight(vec3 c, vec4 sky) {
  c = max(c, 1e-5);
  float ev = log2(dot(c, LUMA)) - sky.x;
  // 空より赤い・緑っぽい画素は手前の物。雲は青みが薄いが空より明るいので、明るい分だけ許す
  float off = max(log2(c.r / c.g) - sky.y, sky.z - log2(c.b / c.g)) - clamp(ev, 0.0, 0.6);
  return smoothstep(0.1, 0.7, sky.w) * smoothstep(-0.6, -0.25, ev) * (1.0 - smoothstep(0.3, 0.7, off));
}

// 明るさの平方根。暗部と明部でシャープの効き方を揃える
float lumaAt(ivec2 p) {
  vec3 v = vec3(texelFetch(uImage, clamp(p, ivec2(0), uLoaded - 1), 0).rgb) / 65535.0;
  return sqrt(max(dot(v, LUMA), 0.0));
}

/**
 * アンシャープマスク。明るさだけを、まわりをぼかした値との差の分だけ強め、色は変えない。
 * マスクは明るさの傾きが小さい(平らな)所でかけないようにする。
 */
vec3 sharpen(vec3 c, ivec2 p) {
  float center = sqrt(max(dot(c, LUMA), 0.0));
  int reach = min(${SHARPEN_REACH}, int(ceil(uSharpSigma * 2.0)));
  float sum = 0.0;
  float total = 0.0;
  for (int y = -${SHARPEN_REACH}; y <= ${SHARPEN_REACH}; y++) {
    for (int x = -${SHARPEN_REACH}; x <= ${SHARPEN_REACH}; x++) {
      if (abs(x) > reach || abs(y) > reach) continue;
      float w = exp(-float(x * x + y * y) / (2.0 * uSharpSigma * uSharpSigma));
      sum += lumaAt(p + ivec2(x, y)) * w;
      total += w;
    }
  }
  // 縁取り(白い縁)が出すぎないよう、強める量に上限を置く
  float detail = clamp(center - sum / total, -0.08, 0.08);
  float gx = lumaAt(p + ivec2(1, 0)) - lumaAt(p - ivec2(1, 0));
  float gy = lumaAt(p + ivec2(0, 1)) - lumaAt(p - ivec2(0, 1));
  float edge = length(vec2(gx, gy));
  float mask = uSharpMask > 0.0 ? smoothstep(uSharpMask * 0.03, uSharpMask * 0.08, edge) : 1.0;
  float sharpened = max(center + uSharpAmount * detail * mask, 0.0);
  return center > 1e-4 ? c * (sharpened * sharpened) / (center * center) : c;
}

void main() {
  ivec2 at = ivec2(int(gl_FragCoord.x), uHeight - 1 - int(gl_FragCoord.y));
  vec2 place = (vec2(at + uOffset) + 0.5) / uImageSize;
  vec3 c = vec3(texelFetch(uImage, at + uInner, 0).rgb) / 65535.0;
  if (uSharpAmount > 0.0) c = sharpen(c, at + uInner);
  vec4 sky = vec4(0.0);
  float inSky = 0.0;
  if (uSkyAmount != vec2(0.0)) {
    sky = textureLod(uSky, place, 0.0);
    inSky = skyWeight(c, sky);
  }
  if (uBalance > 0.0 || uDehaze > 0.0) {
    vec4 local = textureLod(uLocal, place, 0.0);
    float ev = log2(max(dot(c, LUMA), 1e-5));
    float around = exp2(local.x * ev + local.y);
    // 見えている色 = 元の色 × 透け具合 + かすみの色 × 残り。これを元の色について解く
    float through = 1.0 - uDehaze * clamp(local.z * ev + local.w, 0.0, 1.0);
    c = max((c - uAir) / through + uAir, c * 0.1);
    float airLuma = dot(uAir, LUMA);
    around = max((around - airLuma) / through + airLuma, around * 0.1);
    // まわりが暗い場所は持ち上げ、明るい場所は控えめに抑える。画素どうしの差は変えないので、部分ごとのメリハリは残る
    float away = -(log2(around) + uBaseEv);
    c *= exp2(uBalance * (away > 0.0 ? 2.2 * tanh(away * 0.6 / 2.2) : 1.2 * tanh(away * 0.45 / 1.2)));
  }
  c *= uGain;
  c *= tone(dot(c, LUMA)).r;
  c = mix(vec3(dot(c, LUMA)), c, uSaturation);
  c = REC2020_TO_SRGB * c;
  vec3 band = bandWeights(c);
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + dot(band, uBandSaturation)) * exp2(dot(band, uBandLuminance));
  if (inSky > 0.0) {
    c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + uSkyAmount.x * inSky);
    // 白っぽい空は鮮やかさを上げても青くならないので、薄い青を足す
    float pale = 1.0 - smoothstep(0.1, 0.4, sky.z);
    c *= exp2(inSky * (max(uSkyAmount.x, 0.0) * pale * vec3(-1.0, -0.4, 0.0) + uSkyAmount.y));
  }
  vec3 shown = vec3(tone(c.r).g, tone(c.g).g, tone(c.b).g);
  if (uHasCurve) shown = curve(shown);
  // 画面で確かめるための印。白飛びは赤、黒つぶれは青で塗る。書き出しでは使わない
  if (uClipWarning) {
    if (max(shown.r, max(shown.g, shown.b)) >= 0.998) shown = vec3(1.0, 0.0, 0.0);
    else if (max(shown.r, max(shown.g, shown.b)) <= 0.004) shown = vec3(0.0, 0.35, 1.0);
  }
  outColor = vec4(shown, 1.0);
}`

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getShaderInfoLog(shader) ?? 'シェーダーのコンパイルに失敗しました')
  }
  return shader
}

export interface Region { x: number, y: number, width: number, height: number }

/** プレビューと書き出しで共用する描画器。両者の結果は必ず同じ式になる */
export const createRenderer = (canvas: HTMLCanvasElement) => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
  if (!gl) throw new Error('このブラウザはWebGL2に対応していません')

  const createProgram = (fragment: string) => {
    const created = gl.createProgram()
    gl.attachShader(created, compile(gl, gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(created, compile(gl, gl.FRAGMENT_SHADER, fragment))
    gl.linkProgram(created)
    return created
  }
  const program = createProgram(FRAGMENT)
  const denoiseProgram = createProgram(DENOISE)
  gl.useProgram(program)
  gl.bindVertexArray(gl.createVertexArray())

  const createTexture = (unit: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
      gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST)
    }
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
      gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE)
    }
    return texture
  }
  createTexture(0)
  createTexture(1)
  for (const unit of [2, 3]) {
    createTexture(unit)
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR)
  }
  const cleaned = createTexture(4)
  createTexture(5)
  const framebuffer = gl.createFramebuffer()

  const uniform = (name: string) => gl.getUniformLocation(program, name)
  gl.uniform1i(uniform('uImage'), 0)
  gl.uniform1i(uniform('uTone'), 1)
  gl.uniform1i(uniform('uSky'), 2)
  gl.uniform1i(uniform('uLocal'), 3)
  gl.uniform1i(uniform('uCurve'), 5)
  const uHasCurve = uniform('uHasCurve')
  const uClipWarning = uniform('uClipWarning')
  const uLoaded = uniform('uLoaded')
  const uSharpAmount = uniform('uSharpAmount')
  const uSharpSigma = uniform('uSharpSigma')
  const uSharpMask = uniform('uSharpMask')
  const uImage = uniform('uImage')
  const uInner = uniform('uInner')
  const uBalance = uniform('uBalance')
  const uBaseEv = uniform('uBaseEv')
  const uDehaze = uniform('uDehaze')
  const uAir = uniform('uAir')
  const uHeight = uniform('uHeight')
  const uGain = uniform('uGain')
  const uSaturation = uniform('uSaturation')
  const uBandSaturation = uniform('uBandSaturation')
  const uBandLuminance = uniform('uBandLuminance')
  const uSkyAmount = uniform('uSkyAmount')
  const uOffset = uniform('uOffset')
  const uImageSize = uniform('uImageSize')
  let gain = 1
  let hasSky = false
  let hasLocal = false
  let noise = 0
  let loaded = { width: 0, height: 0 }
  // ノイズ除去は重いので、画像か強さが変わったときだけやり直す
  let cleanedAmount = 0

  /** 空の範囲・場所ごとの明るさ・ノイズの大きさを渡す。画像と縦横比が同じなら、地図の大きさは違ってよい */
  const setMaps = (maps: PhotoMaps | null) => {
    hasSky = !!maps?.sky.coverage
    hasLocal = !!maps
    noise = maps?.noise ?? 0
    cleanedAmount = 0
    if (!maps) return
    for (const [unit, map] of [[2, maps.sky], [3, maps.local]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, map.width, map.height, 0, gl.RGBA, gl.FLOAT, map.data)
    }
    gl.uniform3fv(uAir, maps.local.air)
  }

  /** 画像の一部(省略時は全体)をテクスチャに載せる */
  const load = (image: LinearImage, region: Region = { x: 0, y: 0, width: image.width, height: image.height }) => {
    canvas.width = region.width
    canvas.height = region.height
    gl.viewport(0, 0, region.width, region.height)
    const left = Math.max(0, region.x - REACH)
    const top = Math.max(0, region.y - REACH)
    loaded = {
      width: Math.min(image.width, region.x + region.width + REACH) - left,
      height: Math.min(image.height, region.y + region.height + REACH) - top,
    }
    cleanedAmount = 0
    gl.activeTexture(gl.TEXTURE0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, image.width)
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left)
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, loaded.width, loaded.height, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, image.data)
    for (const name of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS]) gl.pixelStorei(name, 0)
    gl.uniform1i(uHeight, region.height)
    gl.uniform2i(uOffset, region.x, region.y)
    gl.uniform2i(uInner, region.x - left, region.y - top)
    gl.uniform2i(uLoaded, loaded.width, loaded.height)
    gl.uniform2f(uImageSize, image.width, image.height)
    gain = image.gain
  }

  const clean = (amount: number) => {
    if (amount === cleanedAmount) return
    const { width, height } = loaded
    gl.activeTexture(gl.TEXTURE4)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16UI, width, height, 0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cleaned, 0)
    gl.viewport(0, 0, width, height)
    gl.useProgram(denoiseProgram)
    gl.uniform1i(gl.getUniformLocation(denoiseProgram, 'uImage'), 0)
    gl.uniform2i(gl.getUniformLocation(denoiseProgram, 'uSize'), width, height)
    gl.uniform1f(gl.getUniformLocation(denoiseProgram, 'uNoise'), noise * (0.7 + amount * 0.8))
    gl.uniform1f(gl.getUniformLocation(denoiseProgram, 'uAmount'), amount)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(program)
    cleanedAmount = amount
  }

  /**
   * clipWarning は画面表示だけに使う。書き出しでは渡さない。
   * scale は元の大きさに対する、描く画像の縮小率(縮小なら1未満)。シャープの半径を元の大きさの画素で揃えるのに使う
   */
  const render = (settings: DevelopSettings, { clipWarning = false, scale = 1 }: { clipWarning?: boolean, scale?: number } = {}) => {
    gl.uniform1i(uClipWarning, clipWarning ? 1 : 0)
    const sharp = sharpenParams(settings, scale)
    gl.uniform1f(uSharpAmount, sharp.amount)
    gl.uniform1f(uSharpSigma, sharp.sigma)
    gl.uniform1f(uSharpMask, sharp.mask)
    const denoise = noise > 0 ? settings.denoise / 100 : 0
    if (denoise > 0) clean(denoise)
    gl.uniform1i(uImage, denoise > 0 ? 4 : 0)
    gl.uniform1f(uBalance, hasLocal ? settings.balance / 100 : 0)
    gl.uniform1f(uDehaze, hasLocal ? (settings.dehaze / 100) * 0.8 : 0)
    gl.uniform1f(uBaseEv, Math.log2((gain * 2 ** settings.exposure) / MIDDLE_GRAY))
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, LUT_SIZE, 1, 0, gl.RG, gl.FLOAT, buildToneLut(settings))
    const curved = hasCurve(settings)
    gl.uniform1i(uHasCurve, curved ? 1 : 0)
    if (curved) {
      gl.activeTexture(gl.TEXTURE5)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, CURVE_LUT_SIZE, 1, 0, gl.RGBA, gl.FLOAT, buildCurveLut(settings))
    }
    gl.uniform3fv(uGain, channelGains(settings, gain))
    gl.uniform1f(uSaturation, 1 + settings.saturation / 100)
    const bands = bandAmounts(settings)
    gl.uniform3fv(uBandSaturation, bands.saturation)
    gl.uniform3fv(uBandLuminance, bands.luminance)
    gl.uniform2f(uSkyAmount, hasSky ? settings.skyBlue / 100 : 0, hasSky ? settings.skyLuminance / 100 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const dispose = () => gl.getExtension('WEBGL_lose_context')?.loseContext()

  return { load, setMaps, render, dispose }
}

export type Renderer = ReturnType<typeof createRenderer>
