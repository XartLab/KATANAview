// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { BillingError, createBilling, inlineWasm, type KernelEvent } from './index.ts'

// 跟 upstream/tests/host.rs 同一组数（原样照内核自己的 JSON 往返测试），确认加载器把出口接对了。
const NOW = Date.parse('2027-01-15T08:00:00Z')
const CATALOG = {
  revision: 1,
  models: {
    'claude-x': {
      input: 3_000_000,
      output: 15_000_000,
      cache_read: 300_000,
      cache_write: 3_750_000,
      max_output: 64_000,
    },
  },
}

describe('billing kernel loader', () => {
  it('内嵌的 base64 与 wasm/ 里提交的产物逐字节相同', () => {
    const file = readFileSync(new URL('../wasm/katana_billing.wasm', import.meta.url))
    expect(Buffer.from(inlineWasm()).equals(file)).toBe(true)
  })

  it('begin → settle → statement，事件重放得到同样的账', () => {
    const kernel = createBilling()
    const events: KernelEvent[] = []
    events.push(...kernel.loadCatalog(CATALOG).events)
    events.push(...kernel.setBudgets([{ principal: '*', period: 'Day', limit: 5_000_000 }], 480).events)
    const begun = kernel.begin({
      key: 'k1',
      principal: 'ui',
      model: 'claude-x',
      input_bound: 10_000,
      max_output: 2_000,
      now: NOW,
    })
    events.push(...begun.events)
    expect(begun.value.status).toBe('granted')
    const raw = {
      promptTokens: 1000,
      completionTokens: 100,
      totalTokens: 1100,
      promptTokensDetails: { cachedTokens: 500 },
    }
    const settled = kernel.settle({ key: 'k1', raw_usage: raw, now: NOW + 1000 })
    events.push(...settled.events)
    expect(settled.value.state).toMatchObject({ status: 'settled', cost: 1500 + 150 + 1500 })
    expect(kernel.statement()).toMatchObject([
      { principal: 'ui', model: 'claude-x', day: '2027-01-15', calls: 1, cost: 3150 },
    ])

    const denied = kernel.begin({
      key: 'k2',
      principal: 'ui',
      model: 'claude-x',
      input_bound: 2_000_000,
      max_output: 0,
      now: NOW + 2000,
    })
    expect(denied.value).toMatchObject({
      status: 'denied',
      reason: 'budget_exceeded',
      principal: '*',
      limit: 5_000_000,
    })
    events.push(...denied.events)

    const again = createBilling()
    expect(again.replay(JSON.parse(JSON.stringify(events)) as KernelEvent[])).toEqual({ calls: 1 })
    expect(again.statement()).toEqual(kernel.statement())
    kernel.dispose()
    again.dispose()
  })

  it('内核报的错变成 BillingError，内核照样能用', () => {
    const kernel = createBilling()
    expect(() =>
      kernel.settle({
        key: 'nope',
        usage: { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0 },
        now: NOW,
      }),
    ).toThrow(BillingError)
    expect(() =>
      kernel.settle({
        key: 'nope',
        usage: { input: 0, output: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0 },
        now: NOW,
      }),
    ).toThrow(/unknown call/)
    expect(kernel.statement()).toEqual([])
    kernel.dispose()
    expect(() => kernel.statement()).toThrow(BillingError)
  })
})
