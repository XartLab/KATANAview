// 全市场宽度（P5）：screener 全市场筛选/排序 + 热力图涨跌家数/板块统计的纯函数层。
// 不碰 kd-feed/live-source——只消费 /api/amarket 已经拉回来的 Quote[]，输出给面板渲染。
// 所有函数确定性、无副作用，方便单测；面板文件只管数据获取 + 渲染。

import type { Quote } from './market-data'

export type ScreenerFilterKey = 'all' | 'gainers' | 'losers' | 'oversold' | 'overbought'

export type ScreenerRow = {
  q: Quote
  /** (price - prevClose) / prevClose * 100，prevClose<=0 时视为 0（新股/无昨收占位数据） */
  pct: number
  /** 换手率数据源目前不提供口径（无流通股本），留空由调用方决定展示占位 */
  turnover: number | null
  /** RSI 目前无逐笔历史可算真实值，全市场路径下留空（不伪造），由调用方展示占位 */
  rsi: number | null
}

export function pctChange(q: Quote): number {
  if (!(q.prevClose > 0)) return 0
  return ((q.price - q.prevClose) / q.prevClose) * 100
}

/** 全市场 Quote[] → 打好涨跌幅的行（真实字段），未知列显式留 null，不用随机数伪造。 */
export function buildScreenerRows(quotes: Quote[]): ScreenerRow[] {
  return quotes.map((q) => ({
    q,
    pct: +pctChange(q).toFixed(2),
    turnover: null,
    rsi: null,
  }))
}

/** 筛选：涨跌/超买超卖用真实涨跌幅阈值判定；RSI 未知时"超卖/超买"退化为按涨跌幅极值近似
 *  （真实 RSI 需要历史序列，全市场快照没有，所以不伪造一个数字出来充当过滤依据）。 */
export function filterScreenerRows(rows: ScreenerRow[], filter: ScreenerFilterKey): ScreenerRow[] {
  switch (filter) {
    case 'gainers':
      return rows.filter((r) => r.pct > 0)
    case 'losers':
      return rows.filter((r) => r.pct < 0)
    case 'oversold':
      return rows.filter((r) => r.pct <= -5)
    case 'overbought':
      return rows.filter((r) => r.pct >= 5)
    case 'all':
    default:
      return rows
  }
}

export type ScreenerSortKey = 'pct' | 'price' | 'volume' | 'symbol'

export function sortScreenerRows(
  rows: ScreenerRow[],
  key: ScreenerSortKey,
  dir: 'asc' | 'desc' = 'desc',
): ScreenerRow[] {
  const mul = dir === 'asc' ? 1 : -1
  const sorted = rows.slice()
  sorted.sort((a, b) => {
    switch (key) {
      case 'price':
        return (a.q.price - b.q.price) * mul
      case 'volume':
        return (a.q.volume - b.q.volume) * mul
      case 'symbol':
        return a.q.symbol.localeCompare(b.q.symbol) * mul
      case 'pct':
      default:
        return (a.pct - b.pct) * mul
    }
  })
  return sorted
}

export type ScreenerStrategyKey = 'momentum' | 'reversal' | 'volume'
export type ScreenerStrategyMode = 'and' | 'or'

export const SCREENER_STRATEGIES: ReadonlyArray<{ key: ScreenerStrategyKey; label: string; description: string }> = [
  { key: 'momentum', label: '趋势动量', description: '涨跌幅 ≥ 2%' },
  { key: 'reversal', label: '超跌反转', description: '涨跌幅 ≤ -2%' },
  { key: 'volume', label: '放量活跃', description: '成交量位于横截面前 25%' },
]

/** 对当前快照应用一个或多个可解释策略；不使用缺失的历史指标伪造信号。 */
export function applyScreenerStrategies(
  rows: ScreenerRow[],
  strategies: readonly ScreenerStrategyKey[],
  mode: ScreenerStrategyMode = 'and',
): ScreenerRow[] {
  if (strategies.length === 0) return rows
  const volumeThreshold = [...rows].sort((a, b) => b.q.volume - a.q.volume)[Math.max(0, Math.ceil(rows.length * 0.25) - 1)]?.q.volume ?? Number.POSITIVE_INFINITY
  const matches = (row: ScreenerRow, strategy: ScreenerStrategyKey): boolean => {
    if (strategy === 'momentum') return row.pct >= 2
    if (strategy === 'reversal') return row.pct <= -2
    return row.q.volume >= volumeThreshold
  }
  return rows.filter((row) => mode === 'or' ? strategies.some((strategy) => matches(row, strategy)) : strategies.every((strategy) => matches(row, strategy)))
}

/* ---------- 市场宽度（热力图） ---------- */

export type BreadthStats = {
  total: number
  advancers: number
  decliners: number
  unchanged: number
  /** 涨停家数（>=9.9% 近似，不区分ST 5%档，避免引入未提供的ST标记伪造判定） */
  limitUp: number
  /** 跌停家数（<=-9.9% 近似） */
  limitDown: number
  avgPct: number
}

export function computeBreadth(quotes: Quote[]): BreadthStats {
  let advancers = 0
  let decliners = 0
  let unchanged = 0
  let limitUp = 0
  let limitDown = 0
  let sum = 0
  for (const q of quotes) {
    const pct = pctChange(q)
    sum += pct
    if (pct > 0.001) advancers++
    else if (pct < -0.001) decliners++
    else unchanged++
    if (pct >= 9.9) limitUp++
    if (pct <= -9.9) limitDown++
  }
  return {
    total: quotes.length,
    advancers,
    decliners,
    unchanged,
    limitUp,
    limitDown,
    avgPct: quotes.length > 0 ? +(sum / quotes.length).toFixed(2) : 0,
  }
}

/** 板块（真实可导出的分类）：沪深北交易所 + 主板/创业板/科创板/北交所，由 6 位代码前缀决定，
 *  不是伪造的行业标签——TDX 全市场快照不带行业分类字段，能诚实拿到的只有代码段规则。 */
export type BoardKey = '沪主板' | '深主板' | '创业板' | '科创板' | '北交所' | '其他'

export function boardOf(symbol: string): BoardKey {
  const m = /^(\d{6})\.(SS|SZ|BJ)$/.exec(symbol)
  if (!m) return '其他'
  const [, code, ex] = m
  if (ex === 'BJ') return '北交所'
  if (ex === 'SS') {
    if (code.startsWith('688')) return '科创板'
    return '沪主板'
  }
  // SZ
  if (code.startsWith('300') || code.startsWith('301')) return '创业板'
  return '深主板'
}

export type BoardBreadth = {
  board: BoardKey
  total: number
  advancers: number
  decliners: number
  avgPct: number
}

const BOARD_ORDER: BoardKey[] = ['沪主板', '深主板', '创业板', '科创板', '北交所', '其他']

/** 按板块分组计算宽度，固定展示顺序，空板块（如没有北交所标的）省略。 */
export function computeBoardBreadth(quotes: Quote[]): BoardBreadth[] {
  const buckets = new Map<BoardKey, Quote[]>()
  for (const q of quotes) {
    const b = boardOf(q.symbol)
    const arr = buckets.get(b)
    if (arr) arr.push(q)
    else buckets.set(b, [q])
  }
  const out: BoardBreadth[] = []
  for (const board of BOARD_ORDER) {
    const list = buckets.get(board)
    if (!list || list.length === 0) continue
    const stats = computeBreadth(list)
    out.push({
      board,
      total: stats.total,
      advancers: stats.advancers,
      decliners: stats.decliners,
      avgPct: stats.avgPct,
    })
  }
  return out
}
