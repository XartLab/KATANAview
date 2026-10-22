// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// GPU 技术验证页单独打包：vp build --config packages/chart/bench/gpu-heatmap/vite.config.ts
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
})
