import { defineConfig } from 'vite'

// GPU 技术验证页单独打包：vite build --config packages/chart/bench/gpu-heatmap/vite.config.ts
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
})
