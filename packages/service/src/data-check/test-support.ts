// SPDX-License-Identifier: AGPL-3.0-only
import { startFakeAshare, type FakeAshare } from '../dev/fake-ashare.ts'
import { klineRow, sampleExchange } from '../dev/binance-test-support.ts'
import type { FakeBinance, RestRequest } from '../dev/fake-binance.ts'
import { FAKE_NOW } from '../dev/fake-okx-data.ts'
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
  const okx = await startFakeOkx()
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
