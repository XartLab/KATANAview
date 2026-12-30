// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, it } from 'vite-plus/test'

// 账户面板的时间跟底部时钟选的时区走（#3640）：这里再写死 UTC，就会和图上的同一笔成交差 8 小时
it.each(['AccountPanel.tsx', 'BitOrders.tsx', 'account-labels.ts'])('%s 不写死 UTC', (file) => {
  const code = readFileSync(new URL(file, import.meta.url), 'utf8')
  expect(code).not.toMatch(/toISOString|（UTC）/)
})
