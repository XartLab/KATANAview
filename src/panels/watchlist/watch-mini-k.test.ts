// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CARD_DAILY_BARS, cardCandles } from '../../analysis/rps-card'
import { simWire } from '../../connections/service/test-service'
import { createServiceSources } from '../../connections/sources/service-sources'
import { watchMiniK } from './watch-mini-k'

describe('自选迷你 K 线', () => {
  it('从已连接的行情服务取日线，按 RPS 卡相同的时间和窗口显示真实 OHLC', async () => {
    const wire = simWire({ now: () => Date.UTC(2026, 0, 5, 3), every: () => () => {} })
    const sources = createServiceSources({ link: wire.link })
    sources.set([wire.info])
    const source = sources.get('service:sim')!
    const symbol = 'SIM1USDT-PERP.SIM'
    const history = await source
      .feed()
      .getBars({ symbol, interval: 'D', limit: CARD_DAILY_BARS, signal: new AbortController().signal })
    const candles = await new Promise<ReturnType<typeof cardCandles>>((resolve) => {
      const stop = watchMiniK(source, symbol, (values) => {
        stop()
        resolve(values)
      })
    })
    expect(candles).toHaveLength(CARD_DAILY_BARS)
    expect(candles).toEqual(cardCandles(history))
  })
})
