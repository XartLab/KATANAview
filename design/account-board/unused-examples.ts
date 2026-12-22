// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// Copyright (c) 2026 Curry。见 LICENSE-katanaui。只给设计白板使用，无运行中的数据源。
// 以下标签及固定样例节选自 XartLab/KatanaUI v0.8.0 的 packages/react/gallery（2026-12-22 读取）。
import type { OrderBookLabels, OrderTicketLabels } from '@katana-ui/react/blocks'
import type { IntradayPoint } from '@katana-ui/react/cn'
import type { ReturnSample, UnderwaterPoint } from '@katana-ui/react/quant'

// patterns/order-to-confirmation.tsx
const SYMBOL = 'BTC-USDT-SWAP'
export const INSTRUMENT = {
  symbol: SYMBOL,
  base: 'BTC',
  quote: 'USDT',
  contractValue: 0.01,
  lotSize: 0.01,
  minSize: 0.01,
  tickSize: 0.1,
  sizeUnit: '张',
}
export const ACCOUNT = { available: 250, fees: { open: 0.0005, close: 0.0005 }, maintenanceMarginRate: 0.004 }
export const MARKET = { last: 60000, bid: 59999.9, ask: 60000.1, maxBuy: 61200, minSell: 58800 }
export const BOOK_BIDS = [
  { price: 59999.9, size: 1.2 },
  { price: 59999.5, size: 0.8 },
  { price: 59998, size: 2.4 },
  { price: 59995, size: 3.1 },
  { price: 59990, size: 4.6 },
]
export const BOOK_ASKS = [
  { price: 60000.1, size: 0.9 },
  { price: 60000.5, size: 1.6 },
  { price: 60002, size: 2 },
  { price: 60005, size: 2.7 },
  { price: 60010, size: 3.8 },
]

export const TICKET_LABELS: OrderTicketLabels = {
  action: '开仓或平仓',
  actions: { open: '开仓', close: '平仓' },
  side: '方向',
  buy: '买入',
  sell: '卖出',
  marginMode: '保证金模式',
  marginModes: { cross: '全仓', isolated: '逐仓' },
  leverage: '杠杆',
  orderType: '委托类型',
  orderTypes: { limit: '限价', market: '市价' },
  price: '价格',
  marketPrice: '按市价',
  best: '最优价',
  sizingMode: '填法',
  sizingModes: { cost: '按成本', quantity: '按数量', risk: '按风险' },
  percent: '占可用的比例',
  available: '可用',
  maxOpen: { buy: '可开多', sell: '可开空' },
  exits: '止盈止损',
  exitTemplate: '出场模板',
  noTemplate: '不用模板',
  takeProfit: '止盈价',
  stopLoss: '止损价',
  custody: { venue: '交易所托管', local: '本机触发' },
  exitUnits: { price: '价格', change: '涨跌幅', roe: '收益率', pnl: '盈亏额' },
  exitUnit: '止盈止损的填法',
  triggerPrice: '触发价',
  triggerPrices: { last: '最新价', mark: '标记价格', index: '指数价格' },
  exitSides: { buy: '多', sell: '空' },
  size: '张数',
  notional: '订单价值',
  margin: '保证金',
  fees: '手续费（开 + 平）',
  cost: '总占用',
  liquidation: '强平价',
  estimate: '预估',
  breakeven: '保本价',
  rewardRisk: '盈亏比',
  averageAfter: '成交后均价',
  issues: {
    'below-min': '不足最小下单量',
    'exceeds-available': '超过可用余额',
    'no-stop': '按风险算要先填止损价',
    'stop-wrong-side': '止损在盈利一侧',
  },
  submit: { buy: '开多', sell: '开空' },
  submitClose: { buy: '平空', sell: '平多' },
  feeRate: '费率',
  calculator: '计算器',
  contractValue: '单张委托价值',
  maxBuyPrice: '最高买价',
  minSellPrice: '最低卖价',
  positionBuilder: '仓位创建器',
  transfer: '划转资金',
  help: '委托类型说明',
  stepUp: '价格加一档',
  stepDown: '价格减一档',
}

export const BOOK_LABELS: OrderBookLabels = {
  list: '订单簿',
  modes: { group: '显示模式', both: '买卖', bids: '只看买', asks: '只看卖' },
  tick: '合并档位',
  columns: { price: '价格', size: '数量', total: '累计' },
  bid: '买',
  ask: '卖',
  spread: '价差',
  share: (bid, ask) => `买盘占 ${bid}，卖盘占 ${ask}`,
  empty: '没有档位',
}

// usage/MiniKCardGridUsage.tsx
export const series = (start: number, step: number) =>
  Array.from({ length: 30 }, (_, i) => {
    const open = start + i * step
    return {
      time: String(i + 1),
      volume: i % 7,
      open,
      high: open + 0.5,
      low: open - 0.2,
      close: open + (i % 3 === 2 ? -0.1 : 0.35),
    }
  })

// usage/intraday-demo-data.ts
const pad = (value: number) => String(value).padStart(2, '0')
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

/** 一天的分钟时刻：上午 09:31–11:30，下午 13:01–15:00；auction 为真时前面加 09:15–09:25。 */
export function tradingClocks(auction = false): string[] {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => clock(from + i))
  return [
    ...(auction ? range(9 * 60 + 15, 9 * 60 + 25) : []),
    ...range(9 * 60 + 31, 11 * 60 + 30),
    ...range(13 * 60 + 1, 15 * 60),
  ]
}

/** 一条示例序列：底 + 趋势 + 两个正弦；seed 错开相位；missing 里的时刻留空（整分钟缺失，不是 null）。 */
export function minuteSeries(
  clocks: readonly string[],
  {
    base,
    drift,
    swing,
    seed,
    round = 0,
    missing = [],
  }: {
    base: number
    drift: number
    swing: number
    seed: number
    round?: number
    missing?: readonly string[]
  },
): IntradayPoint[] {
  const skip = new Set(missing)
  return clocks
    .map((time, i): IntradayPoint => {
      const wave = Math.sin(i / 17 + seed) * 0.6 + Math.sin(i / 5.3 + seed * 2.1) * 0.4
      const value = base + drift * (i / clocks.length) + swing * wave
      const scale = 10 ** round
      return { time, value: Math.round(value * scale) / scale }
    })
    .filter((point) => !skip.has(point.time))
}

// research-data.ts
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DAY = 86_400_000

const SERIES = (() => {
  const rand = seeded(120)
  const returns: ReturnSample[] = []
  let time = Date.UTC(2024, 0, 2, 12)
  for (; returns.length < 720; time += DAY) {
    const weekday = new Date(time).getUTCDay()
    if (weekday === 0 || weekday === 6) continue
    const n = returns.length
    // 基础漂移略正；第 230 到 300 个交易日一段回撤，之后一段修复。
    const drift = n >= 230 && n < 300 ? -0.0032 : n >= 300 && n < 420 ? 0.0021 : 0.0007
    returns.push({ time, value: Number((drift + (rand() - 0.5) * 0.017).toFixed(5)) })
  }
  return returns
})()
const WEEKLY = (() => {
  let equity = 100_000
  let peak = equity
  const rows: { time: number; equity: number; drawdown: number }[] = []
  SERIES.forEach((sample, i) => {
    equity *= 1 + sample.value
    peak = Math.max(peak, equity)
    if (i % 5 === 4) rows.push({ time: sample.time, equity, drawdown: equity / peak - 1 })
  })
  return rows
})()

export const DEMO_UNDERWATER: readonly UnderwaterPoint[] = WEEKLY.map(({ time, drawdown }) => ({ time, drawdown }))

export const duration = (ms: number) => `${Math.round(ms / DAY)} 天`
