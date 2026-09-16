// 全市场宽度（P5）：热力图涨跌家数 / 板块统计的纯函数层。
// 不碰 kd-feed/live-source——只消费 /api/amarket 已经拉回来的 Quote[]，输出给面板渲染。
// 所有函数确定性、无副作用，方便单测；面板文件只管数据获取 + 渲染。

import type { Quote } from './market-data'

export function pctChange(q: Quote): number {
  if (!(q.prevClose > 0)) return 0
  return ((q.price - q.prevClose) / q.prevClose) * 100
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
