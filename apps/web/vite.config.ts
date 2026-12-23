/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

const webPort = Number(process.env.WEB_PORT ?? 5173)

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@office\/shared$/, replacement: path.resolve(__dirname, '../../packages/shared/src/index.ts') },
    ],
  },
  server: { port: webPort, strictPort: true },
  preview: { port: webPort, strictPort: true },
  test: { env: { VITE_SERVER_URL: 'http://127.0.0.1:9' } },
})
