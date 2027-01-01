// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'
import { maxWorkers } from '../../scripts/test-workers.ts'

// 单独从包里跑不会读根配置，沿用根目录的并发预算。
export default defineConfig({ test: { maxWorkers } })
