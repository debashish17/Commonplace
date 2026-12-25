/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync } from 'node:fs'
import path from 'node:path'

const webPort = Number(process.env.WEB_PORT ?? 5173)

/** Folders of `public/` that serve us, not visitors: the furniture review sheet and the character trial. */
const OURS = ['assets/catalogue', 'assets/trial']

/** Copies `public/` into the build without them: 49 of its 88 MB. */
const publicFiles = (): Plugin => {
  const from = path.resolve(__dirname, 'public')
  const leftOut = new Set(OURS.map((dir) => path.join(from, dir)))
  return {
    name: 'public-files',
    apply: 'build',
    config: () => ({ build: { copyPublicDir: false } }),
    writeBundle: ({ dir }) => cpSync(from, dir!, { recursive: true, filter: (file) => !leftOut.has(path.resolve(file)) }),
  }
}

/** The picture a shared link shows. It needs its full address, so only a build that is told it (VITE_SITE_URL) has one. */
const sharePicture = (): Plugin => {
  let site = ''
  const meta = (name: string, content: string) => ({ tag: 'meta', attrs: { [name.startsWith('og:') ? 'property' : 'name']: name, content }, injectTo: 'head' as const })
  return {
    name: 'share-picture',
    configResolved: ({ env }) => { site = String(env.VITE_SITE_URL ?? '').replace(/\/+$/, '') },
    transformIndexHtml: () => (site ? [
      meta('og:url', `${site}/`), meta('og:image', `${site}/pictures/share.jpg`), meta('og:image:width', '1200'), meta('og:image:height', '630'),
      meta('og:image:alt', 'A cut-away model of an office with people meeting in it, and the words: The office that remembers.'),
      meta('twitter:card', 'summary_large_image'),
    ] : []),
  }
}

export default defineConfig({
  plugins: [react(), publicFiles(), sharePicture()],
  resolve: {
    alias: [
      { find: /^@office\/shared$/, replacement: path.resolve(__dirname, '../../packages/shared/src/index.ts') },
    ],
  },
  // The repo's one .env.local holds the VITE_ values too (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY).
  envDir: path.resolve(__dirname, '../..'),
  server: { port: webPort, strictPort: true },
  preview: { port: webPort, strictPort: true },
  test: { env: { VITE_SERVER_URL: 'http://127.0.0.1:9' } },
})
