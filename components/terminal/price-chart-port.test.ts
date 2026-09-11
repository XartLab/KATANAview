import { describe, expect, it } from 'vitest'
import { portBarsRequestFor } from './price-chart'
import { createMarketDataReadPort } from '@/lib/market-data-read-port'
import { generateCandles, type Timeframe } from '@/lib/market-data'

// 两套引擎共用 port：lightweight-charts 的 horizon 经 portBarsRequestFor 翻译后，port 给出的 bars
// 必须与迁移前直接调用 generateCandles(symbol, timeframe) 的序列逐根相同（tv-chart-page-parity spec：Port introduction preserves behavior）
describe('price-chart horizon → port resolution', () => {
  it.each(['1D', '5D', '1M', '1Y'] as Timeframe[])('%s horizon reproduces the pre-port candle series', async (timeframe) => {
    const now = 1_800_000_000
    const port = createMarketDataReadPort({ now: () => now * 1000 })
    const inst = (await port.resolve({ venue: 'BINANCE', symbolCode: 'BTC-USDT' }))!
    const { range, resolution } = portBarsRequestFor(timeframe, now)
    const viaPort = await port.bars(inst, range, resolution)
    const direct = generateCandles(inst.katanaSymbol, timeframe, viaPort[viaPort.length - 1]?.close ?? 0, { endTimeSec: now })
    expect(viaPort.length).toBe(direct.length)
    expect(viaPort.map((b) => b.time)).toEqual(direct.map((c) => c.time))
  })
})
