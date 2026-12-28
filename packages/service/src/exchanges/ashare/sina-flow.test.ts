// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Provider } from '../http.ts'
import { createSinaFlow } from './sina-flow.ts'

it('盘中每分钟来取都是新的一张，哪怕早到几毫秒；一分钟里几个格子共用一张', async () => {
  let now = Date.parse('2026-12-25T10:00:00.020+08:00')
  let asked = 0
  const provider = { request: () => Promise.resolve(((asked += 1), [])) } as unknown as Provider
  const flow = createSinaFlow(provider, { now: () => now })
  await flow.fundFlow('industry')
  now += 30_000
  await flow.fundFlow('industry')
  expect(asked).toBe(1)
  now = Date.parse('2026-12-25T10:01:00.005+08:00')
  const table = await flow.fundFlow('industry')
  expect(asked).toBe(2)
  expect(table.asOf).toBe(now)
})
