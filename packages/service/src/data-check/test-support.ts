// SPDX-License-Identifier: AGPL-3.0-only
import { startFakeAshare, type FakeAshare } from '../dev/fake-ashare.ts'
import { futuresRest, klineRow, sampleExchange, spotRest } from '../dev/binance-test-support.ts'
import type { FakeBinance, RestRequest } from '../dev/fake-binance.ts'
import { FAKE_NOW, fakeBarTime, fakeCandleRow } from '../dev/fake-okx-data.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { parseSamples, type SamplesFile } from './samples.ts'

// 体检测试共用：三家假上游（dev/ 里的假币安、假 A 股、假 OKX）接成体检命令认的环境变量，时间钉在 FAKE_NOW（2026-10-20 12:00 UTC，周二）。
// 假上游的数据是确定性算出来的，没有任何真实行情，所以报告每次一样。

export const NOW = FAKE_NOW

const STEP: Record<string, number> = { '1m': 60_000, '1h': 3_600_000, '1d': 86_400_000 }

/** 假币安的 K 线：endTime 之前最近的 limit 根，收盘价由时间决定（和连接器取数的方式一致，见 binance/bars.ts）。 */
export function binanceKlines(request: RestRequest, mangle?: (row: unknown[], index: number) => unknown[]) {
  const step = STEP[request.query.interval]
  const end = Math.min(Number(request.query.endTime ?? NOW), NOW)
  const limit = Number(request.query.limit ?? 500)
  const last = Math.floor(end / step) * step
  const rows: unknown[][] = []
  for (let time = last - (limit - 1) * step, index = 0; time <= last; time += step, index++) {
    if (time < 0) continue
    const row = klineRow(time, 100 + ((time / step) % 50))
    rows.push(mangle ? mangle(row, index) : row)
  }
  return rows
}

const HOUR = 3_600_000

/** 假 OKX 最近 24 根小时线的（基础币数量 3.5 × 收盘价）之和与最新收盘价：行情要和 K 线说同一个量，体检的跨口径检查才会过。 */
function okxDay(instId: string) {
  let notional = 0
  let base = 0
  let last = 0
  for (let index = 0; index < 24; index++) {
    const row = fakeCandleRow(instId, fakeBarTime(index, HOUR), HOUR, index === 0)
    if (index === 0) last = Number(row[4])
    base += 3.5
    notional += 3.5 * Number(row[4])
  }
  return { notional, base, last }
}

function okxTickers() {
  const ticker = (instId: string, volCcy24h: number, last: number) => ({
    instId,
    last: String(last),
    open24h: String(last),
    vol24h: '1',
    volCcy24h: String(volCcy24h),
    ts: String(NOW),
  })
  const spot = okxDay('BTC-USDT')
  const swap = okxDay('BTC-USDT-SWAP')
  return {
    // 现货的 volCcy24h 是计价币成交额；永续（正向）的 volCcy24h 是基础币数量，连接器再乘最新价
    SPOT: [ticker('BTC-USDT', spot.notional, spot.last)],
    SWAP: [ticker('BTC-USDT-SWAP', swap.base, swap.last)],
  }
}

export type Fakes = {
  env: NodeJS.ProcessEnv
  binance: FakeBinance
  okx: FakeOkx
  ashare: FakeAshare
  close(): Promise<void>
}

export async function startFakes(): Promise<Fakes> {
  const binance = await sampleExchange()
  binance.on('spot', '/api/v3/klines', (request) => ({ body: binanceKlines(request) }))
  binance.on('perp', '/fapi/v1/klines', (request) => ({ body: binanceKlines(request) }))
  // 币安：24 小时成交额取最近 24 根小时线的（成交量 × 收盘价）之和，和 K 线说同一个量
  const hours = binanceKlines({
    query: { interval: '1h', endTime: String(NOW), limit: '24' },
  } as unknown as RestRequest)
  const quoteVolume = String(hours.reduce((sum, row) => sum + Number(row[5]) * Number(row[4]), 0))
  binance.on('spot', '/api/v3/ticker/24hr', { body: [{ ...spotRest.spot_ticker24hr, quoteVolume }] })
  binance.on('perp', '/fapi/v1/ticker/24hr', { body: [{ ...futuresRest.fut_ticker24hr, quoteVolume }] })
  const okx = await startFakeOkx({ tickers: okxTickers() })
  const ashare = await startFakeAshare({ now: () => NOW })
  return {
    binance,
    okx,
    ashare,
    env: {
      KATANA_BINANCE: JSON.stringify({ endpoints: binance.endpoints }),
      KATANA_OKX: JSON.stringify({ rest: { baseUrl: okx.url, rateLimit: false }, stream: { wsUrl: okx.wsUrl } }),
      KATANA_ASHARE: JSON.stringify({ endpoints: ashare.endpoints }),
    },
    async close() {
      await Promise.all([binance.close(), okx.close(), ashare.close()])
    },
  }
}

/** 假上游认得的样本：加密各一个现货与永续，A 股股票、ETF、指数（上证指数 000001.XSHG，平安银行 000001.XSHE 同代码不同场所）。 */
export const TEST_SAMPLES: SamplesFile = parseSamples(
  JSON.stringify({
    version: 1,
    warehouse: { bars: 100 },
    samples: [
      ...['BTCUSDT.BINANCE', 'BTCUSDT-PERP.BINANCE', 'BTCUSDT.OKX', 'BTCUSDT-PERP.OKX'].map((instrument) => ({
        source: instrument.endsWith('BINANCE') ? 'binance' : 'okx',
        instrument,
        history: [
          { schema: 'ohlcv-1m', bars: 30, minRecords: 25 },
          { schema: 'ohlcv-1h', bars: 24, minRecords: 20 },
          { schema: 'ohlcv-1d', bars: 10, minRecords: 8 },
        ],
      })),
      ...['600519.XSHG', '000001.XSHE', '510300.XSHG', '000001.XSHG', '920992.BJSE'].map((instrument) => ({
        source: 'ashare',
        instrument,
        history: [{ schema: 'ohlcv-1d', bars: 30, minRecords: 15 }],
      })),
    ],
  }),
)
