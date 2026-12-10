/**
 * The TV loop film (see film/render.mjs → film/out/satya_film.mp4). Draws the real Satya sprite and
 * product screens as motion graphics; every frame is a pure function of time, so the render is
 * smooth and identical every time. Preview live: `npx vite --config film/vite.config.ts`.
 */
import { resolve } from 'node:path'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: resolve(__dirname),
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': resolve(__dirname, '../renderer/src') } },
  server: { port: 5175, fs: { allow: [resolve(__dirname, '..')] } },
  build: { outDir: resolve(__dirname, 'out/web'), emptyOutDir: true },
})
