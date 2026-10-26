// SPDX-License-Identifier: AGPL-3.0-only
// 流名（币安要求全小写）。深度流用 100ms 一档：币安给的可选更新频率是 100ms 与 1000ms（现货）、100ms / 250ms / 500ms（U 本位，文档在 250ms 上前后不一，不用它），
// 选 100ms 是因为 DOM 的规格就是 100ms（跟模拟市场的盘口一样勤），逐笔也是实时推；订单簿流本身不占 REST 权重，快照只在建立和断了重取时花一次。
export const DEPTH_SPEED = '100ms'

const lower = (symbol: string) => symbol.toLowerCase()

export const streamName = {
  kline: (symbol: string, interval: string) => `${lower(symbol)}@kline_${interval}`,
  aggTrade: (symbol: string) => `${lower(symbol)}@aggTrade`,
  depth: (symbol: string) => `${lower(symbol)}@depth@${DEPTH_SPEED}`,
  /** 单品种买一卖一，有变化就推（实时）。U 本位走 /public，现货在同一条连接里（出处与读取日期见 top-of-book.ts）。 */
  bookTicker: (symbol: string) => `${lower(symbol)}@bookTicker`,
  /** U 本位单品种强平（每个品种每 1000ms 最多推最近一笔），走 /market（出处与读取日期见 liquidations.ts）。现货没有。 */
  forceOrder: (symbol: string) => `${lower(symbol)}@forceOrder`,
  /** 全市场 24 小时精简行情（只推有变化的），1 秒一次。 */
  allMiniTickers: '!miniTicker@arr',
  /** U 本位全市场标记价与资金费率，3 秒一次。 */
  allMarkPrices: '!markPrice@arr',
} as const
