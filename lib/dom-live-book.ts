// DOM 面板实盘态盘口行构建（P4）——纯函数层，与 order-book.tsx 渲染解耦以便单测锁定行为。
//
// 核心问题（绕开的 bug）：order-book.tsx 的 fixture 路径用 `base ± tick*i` 索引定价，假设
// 盘口连续密集。A 股真买五卖五是稀疏带间隙的（相邻档位价差可以是几个到几十个 tick，不等距），
// 塞进索引网格会错位——渲染出的"价格"不是交易所真实挂单价。
//
// 本模块只做一件事：把 lib/live-source.ts getLiveQuote() 返回的 LiveQuote.bids/asks
// （已在 sina-quote.ts 层解析、TDX 五档 bug 修复后 best 在 index 0，买价严格降序/卖价严格升序）
// 转成显式逐档渲染行——每行 price 字段就是该档的真实成交所报价，不做任何 ± tick 推导，
// 不重新排序（数据源已排好，这里排序只是防御性兜底，见 buildLiveDomRows 注释）。

import { createRealL2Snapshot, parseL2Timestamp, type RealL2Snapshot } from './orderflow-data'
import type { DepthLevel, LiveQuote } from './sina-quote'

/** A 股符号判定：.SS/.SZ/.BJ 结尾（沪/深/北交所）。非 A 股一律走 fixture 索引定价路径。 */
export function isAShareSymbol(symbol: string): boolean {
  return /\.(SS|SZ|BJ)$/i.test(symbol)
}

export type LiveDomRow = {
  key: string
  side: 'ask' | 'bid'
  /** 该档真实成交所报价（非 mid ± tick 推导值） */
  price: number
  lots: number
  /** 该档在同侧中的档位序号，0 = 最优价（买一/卖一) */
  depthIndex: number
  isBest: boolean
}

export type LiveDomBook = {
  /** 卖档，供渲染时从远到近排列：index 0 = 最远（卖五），最后一个 = 卖一（最优） */
  askRows: LiveDomRow[]
  /** 买档，从近到远：index 0 = 买一（最优），最后一个 = 买五 */
  bidRows: LiveDomRow[]
  /** 最优买价（bids[0][0]），无买盘时为 null */
  bestBid: number | null
  /** 最优卖价（asks[0][0]），无卖盘时为 null */
  bestAsk: number | null
  /** 买一卖一价差；任一侧缺失时为 null */
  spread: number | null
  /** Bid depth share across all displayed levels; missing side is null. */
  depthImbalancePct: number | null
  /** Provider event/snapshot timestamp; never the client observation time. */
  timestamp: number | null
  /** Real source identifier; absent on a quote-shaped input is explicitly null. */
  provenance: string | null
  /** 居中锚点：买一卖一中点；缺一侧时退回另一侧最优价；两侧皆无则 null */
  mid: number | null
}

type LiveDomInput = Pick<LiveQuote, 'bids' | 'asks'> &
  Partial<Pick<RealL2Snapshot, 'timestamp' | 'provenance'>> & {
    ts?: string
  }


/**
 * 校验 depth 数组是否满足"买价严格降序 / 卖价严格升序"契约（best 在 index 0）。
 * 仅用于开发期防御性断言 + 单测锁定，不在生产路径吞掉违规数据——违规说明上游
 * （TDX 解析/live-source）契约被破坏，调用方应当能在测试里立刻看见断言失败。
 */
export function isStrictlyOrdered(levels: DepthLevel[], direction: 'desc' | 'asc'): boolean {
  for (let i = 1; i < levels.length; i++) {
    const prev = levels[i - 1][0]
    const cur = levels[i][0]
    if (direction === 'desc' && !(prev > cur)) return false
    if (direction === 'asc' && !(prev < cur)) return false
  }
  return true
}

/**
 * 把 LiveQuote.bids/asks 转成显式逐档渲染行。只渲染实际存在的档（最多 5 买 5 卖，
 * 稀疏盘口不足 5 档时按实际档数渲染，不补空索引行）。
 *
 * 排序防御：数据源契约是 best-first 已排序，这里用 slice+sort 兜底（不信任上游到底），
 * 但绝不重新推导价格——sort 只调整行的显示顺序，price 字段始终原样取自 DepthLevel[0]。
 */
export function buildLiveDomRows(quote: LiveDomInput): LiveDomBook {
  const hasTimestamp = Object.prototype.hasOwnProperty.call(quote, 'timestamp')
  const snapshot = createRealL2Snapshot({
    bids: quote.bids,
    asks: quote.asks,
    timestamp: hasTimestamp ? quote.timestamp ?? null : parseL2Timestamp(quote.ts),
    provenance: quote.provenance ?? null,
  })
  const bids = snapshot.bids
  const asks = snapshot.asks

  const bidRows: LiveDomRow[] = bids.map((lvl, i) => ({
    key: `live-bid-${i}`,
    side: 'bid',
    price: lvl[0],
    lots: lvl[1],
    depthIndex: i,
    isBest: i === 0,
  }))

  const askRows: LiveDomRow[] = asks.map((lvl, i) => ({
    key: `live-ask-${i}`,
    side: 'ask',
    price: lvl[0],
    lots: lvl[1],
    depthIndex: i,
    isBest: i === 0,
  }))

  const mid =
    snapshot.bestBid !== null && snapshot.bestAsk !== null
      ? (snapshot.bestBid + snapshot.bestAsk) / 2
      : snapshot.bestBid ?? snapshot.bestAsk ?? null

  return {
    askRows,
    bidRows,
    bestBid: snapshot.bestBid,
    bestAsk: snapshot.bestAsk,
    spread: snapshot.spread,
    depthImbalancePct: snapshot.depthImbalancePct,
    timestamp: snapshot.timestamp,
    provenance: snapshot.provenance,
    mid,
  }
}

/** 显式价渲染模式下的备注 key：直接用真实价格（复用 fixture 路径同款 toFixed(decimals) 格式）。 */
export function livePriceKey(price: number, decimals: number): string {
  return price.toFixed(decimals)
}
