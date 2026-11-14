// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// 足迹 GPU 画法基准（#1944）：vp dev --config bench/footprint-gpu/vite.config.ts（一般经 run.mjs 起）。
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  server: { host: '127.0.0.1', port: Number(process.env.CHART_BENCH_PORT ?? 5330), strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
})
