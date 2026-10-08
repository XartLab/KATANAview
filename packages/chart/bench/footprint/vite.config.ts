import { defineConfig } from 'vite'

// 足迹画法基准单独打包：vite build --config packages/chart/bench/footprint/vite.config.ts
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
})
