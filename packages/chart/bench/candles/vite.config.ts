// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'

// K 线缩放与实时更新基准：vp dev --config bench/candles/vite.config.ts（一般经 run.mjs 起）。
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  server: { host: '127.0.0.1', port: Number(process.env.CHART_BENCH_PORT ?? 5330), strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
})
