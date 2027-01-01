// SPDX-License-Identifier: AGPL-3.0-only
import { availableParallelism } from 'node:os'
import { defineConfig } from 'vite-plus'

// 单独从包里跑不会读根配置，沿用根目录的并发预算，避免与服务包并跑时抢满 CPU。
export default defineConfig({
  test: { maxWorkers: Math.max(1, Math.min(availableParallelism() - 1, 4)) },
})
