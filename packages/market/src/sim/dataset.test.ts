// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimDataset, simDatasetSpecs } from './dataset'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'

const NOW = Date.UTC(2026, 9, 8, 3)
const clock = { now: () => NOW }

describe('模拟的 crypto.tickers（#705）', () => {
  it('能力声明里有它，十秒刷新一次', () => {
    expect(simDatasetSpecs().find((spec) => spec.id === 'crypto.tickers')?.refresh).toEqual({
      kind: 'interval',
      seconds: 10,
    })
  })

  it('四个模拟加密品种一行一个，跟 24 小时行情同一份数；没有 A 股，永续也没有资金费率', async () => {
    const table = await querySimDataset(clock, 'crypto.tickers', {})
    const crypto = SIM_INSTRUMENTS.filter((item) => item.category === 'crypto')
    expect(table.rows.map((row) => row.symbol)).toEqual(crypto.map((item) => item.ref))
    for (const row of table.rows) {
      const quote = simQuote(
        crypto.find((item) => item.ref === row.symbol)!,
        NOW,
      )!
      expect(row).toMatchObject({ last: quote.last, changePercent: quote.changePercent, fundingRate: null })
      expect(row.high as number).toBeGreaterThanOrEqual(row.last as number)
      expect(row.low as number).toBeLessThanOrEqual(row.last as number)
    }
    expect(table.rows[0]).toMatchObject({ base: 'SIM1', product: 'perp' })
    expect(table.asOf).toBe(NOW)
  })

  it('不收参数', async () => {
    await expect(querySimDataset(clock, 'crypto.tickers', { count: 1 })).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})
