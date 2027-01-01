// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from 'vite-plus'
import { testWorkers } from '../../scripts/test-workers.ts'

export default defineConfig({ test: { maxWorkers: testWorkers } })
