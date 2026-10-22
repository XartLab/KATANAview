// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { log } from '../logging/log'
import { createConsoleController } from './store'

it('默认接线：网关与台账的日志写进应用日志', async () => {
  const map = new Map<string, string>()
  const controller = createConsoleController({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  })
  log.clear()
  controller.execution.setLocked(true)
  expect(log.entries().map((e) => e.message)).toContain('交易已锁定')
})
