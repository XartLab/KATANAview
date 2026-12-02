// SPDX-License-Identifier: AGPL-3.0-only
// 「假 OKX」的数据夹具（#404）。**全部是自己按 OKX 官方格式构造的，不是从真实行情录的**（这个沙箱连不上 okx.com）：
// 字段名、字符串写法、最新的在前、盘口一档 [价格, 数量, "0", 订单数] 这些照 okx-api@3.2.6 的类型和 ccxt 4.5.88 pro/okx.js 里的样例注释，
// 2026-10-20 读；数值是编的，只求自洽。只在开发 / 测试入口出现（依赖规则 service-dev-only-via-dev-entry）。

import type { OkxInstrument, OkxOpenInterest, OkxTicker } from '../exchanges/okx/types.ts'

/** 假 OKX 的「现在」。 */
export const FAKE_NOW = Date.UTC(2026, 9, 20, 12, 0, 0)

const instrument = (fields: Partial<OkxInstrument> & Pick<OkxInstrument, 'instId' | 'instType'>): OkxInstrument => ({
  baseCcy: '',
  quoteCcy: '',
  uly: '',
  settleCcy: '',
  ctVal: '',
  ctValCcy: '',
  tickSz: '0.1',
  lotSz: '1',
  minSz: '1',
  state: 'live',
  listTime: '1600000000000',
  ...fields,
})

export const FAKE_INSTRUMENTS: readonly OkxInstrument[] = [
  instrument({
    instType: 'SPOT',
    instId: 'BTC-USDT',
    baseCcy: 'BTC',
    quoteCcy: 'USDT',
    tickSz: '0.1',
    lotSz: '0.00000001',
    minSz: '0.00001',
  }),
  instrument({
    instType: 'SPOT',
    instId: 'ETH-USDT',
    baseCcy: 'ETH',
    quoteCcy: 'USDT',
    tickSz: '0.01',
    lotSz: '0.000001',
    minSz: '0.0001',
  }),
  // 已暂停的：目录里不该出现。
  instrument({
    instType: 'SPOT',
    instId: 'DOGE-USDT',
    baseCcy: 'DOGE',
    quoteCcy: 'USDT',
    tickSz: '0.00001',
    state: 'suspend',
  }),
  // 正向永续（USDT 本位）：一张 0.01 个 BTC。
  instrument({
    instType: 'SWAP',
    instId: 'BTC-USDT-SWAP',
    uly: 'BTC-USDT',
    settleCcy: 'USDT',
    ctVal: '0.01',
    ctValCcy: 'BTC',
    ctMult: '1',
    tickSz: '0.1',
    lotSz: '1',
    minSz: '1',
  }),
  instrument({
    instType: 'SWAP',
    instId: 'ETH-USDT-SWAP',
    uly: 'ETH-USDT',
    settleCcy: 'USDT',
    ctVal: '0.1',
    ctValCcy: 'ETH',
    ctMult: '1',
    tickSz: '0.01',
    lotSz: '1',
    minSz: '1',
  }),
  // 反向永续（币本位）：一张 100 美元。
  instrument({
    instType: 'SWAP',
    instId: 'BTC-USD-SWAP',
    uly: 'BTC-USD',
    settleCcy: 'BTC',
    ctVal: '100',
    ctValCcy: 'USD',
    tickSz: '0.1',
    lotSz: '1',
    minSz: '1',
  }),
  // 面值币种对不上的（本票不接）：目录里不该出现。
  instrument({
    instType: 'SWAP',
    instId: 'ODD-USDT-SWAP',
    uly: 'ODD-USDT',
    settleCcy: 'USDT',
    ctVal: '1',
    ctValCcy: 'XYZ',
  }),
]

const ticker = (instId: string, last: string, open24h: string, vol24h: string, volCcy24h: string): OkxTicker => ({
  instId,
  last,
  open24h,
  vol24h,
  volCcy24h,
  ts: String(FAKE_NOW),
})

export const FAKE_TICKERS: Readonly<Record<'SPOT' | 'SWAP', readonly OkxTicker[]>> = {
  SPOT: [
    ticker('BTC-USDT', '60000.0', '58000.0', '1500.5', '90000000'),
    ticker('ETH-USDT', '3000.00', '3100.00', '20000', '60000000'),
  ],
  SWAP: [
    // 正向：vol24h 是张数，volCcy24h 是 BTC 数量。
    ticker('BTC-USDT-SWAP', '60010.0', '58010.0', '300000', '3000'),
    ticker('ETH-USDT-SWAP', '3001.00', '3101.00', '500000', '50000'),
    // 反向：vol24h 是张数（一张 100 美元）。
    ticker('BTC-USD-SWAP', '60005.0', '58005.0', '2000000', '3333'),
  ],
}

export const FAKE_OPEN_INTEREST: readonly OkxOpenInterest[] = [
  { instId: 'BTC-USDT-SWAP', oi: '1000000', oiCcy: '10000', oiUsd: '600100000' },
  { instId: 'ETH-USDT-SWAP', oi: '800000', oiCcy: '80000', oiUsd: '240080000' },
  { instId: 'BTC-USD-SWAP', oi: '500000', oiCcy: '833', oiUsd: '50000000' },
]

/** 假 OKX 认的 K 线周期（OKX 的 bar 参数）→ 毫秒。 */
export const FAKE_BAR_MS: Readonly<Record<string, number>> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '1H': 3_600_000,
  '1Dutc': 86_400_000,
}

/** 近期接口（candles）只留最新这么多根，更老的只有 history-candles 有：逼适配器走「近期翻完换历史」的路径。 */
export const FAKE_RECENT_BARS = 450
/** 假 OKX 每个周期共有多少根（含近期）。 */
export const FAKE_TOTAL_BARS = 1000

/** 一根 K 线的开盘价，由时间决定（确定的、可复算）。 */
export const fakeOpen = (instId: string, time: number) => 1000 + ((time / 60_000 + instId.length * 7) % 97)

/**
 * 最新的在前，[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]。第 0 根（最新）还没收盘。
 * 口径照真接口（2026-11-06）：现货 vol 是基础币、volCcy 是计价币金额；永续 vol 是张数、volCcy 是基础币。基础币数量固定 3.5。
 */
export function fakeCandleRow(instId: string, time: number, step: number, newest: boolean): string[] {
  const open = fakeOpen(instId, time)
  const close = fakeOpen(instId, time + step)
  const high = Math.max(open, close) + 1
  const low = Math.min(open, close) - 1
  const swap = instId.endsWith('-SWAP')
  const ctVal = instId.startsWith('ETH') ? 0.1 : 0.01
  const clean = (value: number) => Number(value.toPrecision(12))
  return [
    String(time),
    String(open),
    String(high),
    String(low),
    String(close),
    swap ? String(clean(3.5 / ctVal)) : '3.5',
    swap ? '3.5' : String(clean(3.5 * close)),
    String(clean(3.5 * close)),
    newest ? '0' : '1',
  ]
}

/** 第 index 根（0 = 最新）的开盘时间。 */
export const fakeBarTime = (index: number, step: number) => Math.floor(FAKE_NOW / step) * step - index * step

export const FAKE_TRADE_COUNT = 1200

/** 第 index 笔（0 = 最新）：编号单调、每 100 毫秒一笔、买卖交替；每五笔里有两笔落在同一毫秒（测试同一毫秒不丢）。 */
export function fakeTrade(instId: string, index: number) {
  const number = 1_000_000 + (FAKE_TRADE_COUNT - index)
  return {
    instId,
    tradeId: String(number),
    px: String(60000 + (number % 50)),
    sz: index % 2 === 0 ? '0.5' : '2',
    side: index % 2 === 0 ? 'buy' : 'sell',
    ts: String(FAKE_NOW - (index - (index % 5 === 1 ? 1 : 0)) * 100),
  }
}

// ---- 衍生品历史（#1995 M5）：资金费率、持仓量。数值是编的（确定的、可复算），形状照 2026-11-15 在 OKX 真接口上读到的一行：
// funding-rate-history {fundingRate, fundingTime, instId, instType, method, realizedRate}；funding-rate {fundingRate, fundingTime, nextFundingTime, ...}；
// rubik open-interest-history [ts, oi, oiCcy, oiUsd]。

const EIGHT_HOURS = 8 * 3_600_000

/** 第 index 期（0 = 最近一次已结算）的结算时刻：假「现在」之前最近的 8 小时整点往前数。 */
export const fakeFundingTime = (index: number) => Math.floor(FAKE_NOW / EIGHT_HOURS) * EIGHT_HOURS - index * EIGHT_HOURS

/**
 * 第 index 期已结算的费率（小数）：-0.0003 到 +0.0003 在 7 个值里循环，有正有负，所以柱图两种颜色都出现。
 * 费率只由结算时刻决定，所以「同一时刻问几次」都一样。
 */
export const fakeFundingRate = (time: number): number => (Math.round(time / EIGHT_HOURS) % 7) * 0.0001 - 0.0003

/** 假 OKX 持仓量历史最多多少条（真接口只给最近 1440 条）。 */
export const FAKE_OI_ROWS = 1440

/** 持仓量（基础币）：由取样时刻决定，围绕 10000 个币缓慢起伏（周期约 6 小时），所以曲线不是平线。 */
export const fakeOpenInterestCcy = (time: number): number => 10_000 + 1_500 * Math.sin(time / 3_600_000 / 2)

export const FAKE_OI_PERIOD_MS: Readonly<Record<string, number>> = {
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1H': 3_600_000,
  '2H': 7_200_000,
  '4H': 14_400_000,
}
