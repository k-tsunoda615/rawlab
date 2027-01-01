import tailwindcss from '@tailwindcss/vite'

// LibRaw(WASM)のマルチスレッドにSharedArrayBufferが必要なため、ページを分離する。
// 本番(Cloudflare)では public/_headers が同じ値を返す。
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  ssr: false,
  telemetry: false,
  css: ['~/assets/main.css'],
  app: {
    head: {
      title: 'genzo',
      htmlAttrs: { lang: 'ja' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        // ホーム画面に追加したときの名前
        { name: 'application-name', content: 'genzo' },
        { name: 'apple-mobile-web-app-title', content: 'genzo' },
        { name: 'robots', content: 'noindex' },
        { name: 'theme-color', content: '#1c1c1c' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },
  nitro: { preset: 'static' },
  routeRules: { '/**': { headers: isolationHeaders } },
  vite: {
    plugins: [tailwindcss()],
    server: { headers: isolationHeaders },
  },
})
