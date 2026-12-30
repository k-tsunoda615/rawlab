import {
  COLOR_BANDS, LUT_MAX_EV, LUT_MIN_EV, LUT_SIZE, bandAmounts, buildToneLut, channelGains,
  type DevelopSettings, type LinearImage,
} from './develop'
import type { SkyMap } from './sky'

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const glslVec3 = (values: readonly number[]) => `vec3(${values.map(v => v.toFixed(1)).join(', ')})`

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

void main() {
  ivec2 at = ivec2(int(gl_FragCoord.x), uHeight - 1 - int(gl_FragCoord.y));
  vec3 c = vec3(texelFetch(uImage, at, 0).rgb) / 65535.0;
  vec4 sky = vec4(0.0);
  float inSky = 0.0;
  if (uSkyAmount != vec2(0.0)) {
    sky = textureLod(uSky, (vec2(at + uOffset) + 0.5) / uImageSize, 0.0);
    inSky = skyWeight(c, sky);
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
  outColor = vec4(tone(c.r).g, tone(c.g).g, tone(c.b).g, 1.0);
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

  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.bindVertexArray(gl.createVertexArray())

  const createTexture = (unit: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
      gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST)
    }
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
      gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE)
    }
  }
  createTexture(0)
  createTexture(1)
  createTexture(2)
  for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR)

  const uniform = (name: string) => gl.getUniformLocation(program, name)
  gl.uniform1i(uniform('uImage'), 0)
  gl.uniform1i(uniform('uTone'), 1)
  gl.uniform1i(uniform('uSky'), 2)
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

  /** 空の範囲を渡す。画像と縦横比が同じなら、大きさは違ってよい */
  const setSky = (sky: SkyMap | null) => {
    hasSky = !!sky?.coverage
    if (!sky || !hasSky) return
    gl.activeTexture(gl.TEXTURE2)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sky.width, sky.height, 0, gl.RGBA, gl.FLOAT, sky.data)
  }

  /** 画像の一部(省略時は全体)をテクスチャに載せる */
  const load = (image: LinearImage, region: Region = { x: 0, y: 0, width: image.width, height: image.height }) => {
    canvas.width = region.width
    canvas.height = region.height
    gl.viewport(0, 0, region.width, region.height)
    gl.activeTexture(gl.TEXTURE0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, image.width)
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, region.x)
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, region.y)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, region.width, region.height, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, image.data)
    for (const name of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS]) gl.pixelStorei(name, 0)
    gl.uniform1i(uHeight, region.height)
    gl.uniform2i(uOffset, region.x, region.y)
    gl.uniform2f(uImageSize, image.width, image.height)
    gain = image.gain
  }

  const render = (settings: DevelopSettings) => {
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, LUT_SIZE, 1, 0, gl.RG, gl.FLOAT, buildToneLut(settings))
    gl.uniform3fv(uGain, channelGains(settings, gain))
    gl.uniform1f(uSaturation, 1 + settings.saturation / 100)
    const bands = bandAmounts(settings)
    gl.uniform3fv(uBandSaturation, bands.saturation)
    gl.uniform3fv(uBandLuminance, bands.luminance)
    gl.uniform2f(uSkyAmount, hasSky ? settings.skyBlue / 100 : 0, hasSky ? settings.skyLuminance / 100 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const dispose = () => gl.getExtension('WEBGL_lose_context')?.loseContext()

  return { load, setSky, render, dispose }
}

export type Renderer = ReturnType<typeof createRenderer>
