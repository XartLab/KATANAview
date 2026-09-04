'use client'

// A股实时源客户端轮询器：定时打同源 /api/aquote（TDX 主源，新浪兜底），把结果
//  ① 注入 kd-feed 的 quote lane provider（驱动 K线头/持仓盈亏的真价）
//  ② 回调给报价板（terminal.tsx 把真价并进 watchlist/screener 的 quotes state）
//  ③ 按盘中/盘外与取数成败设 kd-feed 的 mode/quality 徽章（LIVE / STALE）
//
// 盘中 09:30-11:30 / 13:00-15:00 用 3s 轮询；盘外用 30s（新浪返回上一收盘冻结值，标 STALE）。
// 只接管报价；TAPE/FOOTPRINT 使用 lib/orderflow-live 的真实逐笔适配器，
// DOM 使用本模块缓存的真实五档；其余未接入真实源的 lane 仍明确标 FIXTURE。

import { setFeedLiveMode, setLiveQuoteProvider } from './kd-feed'
import { isAShareMarketOpen, type LiveQuote } from './sina-quote'

const POLL_OPEN_MS = 3000
const POLL_CLOSED_MS = 30000
// 超过此陈旧度（即便盘中）视为掉线 → STALE，避免网络卡死时假装 live
const STALE_AFTER_MS = 15000

type LiveQuoteSource = 'tdx' | 'sina'
type UpdatePayload = { quotes: LiveQuote[]; marketOpen: boolean; fetchedAt: number; source: LiveQuoteSource }

let quoteMap = new Map<string, LiveQuote>()
let symbols: string[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let lastOkAt = 0
let quoteSource: LiveQuoteSource | null = null
let onUpdate: ((p: UpdatePayload) => void) | null = null
/** kd-feed quote lane 读取：给定 symbol 返回仍在陈旧阈值内的真价；否则返回 null。 */
function lookup(symbol: string): { price: number; prevClose: number } | null {
  if (lastOkAt === 0 || Date.now() - lastOkAt > STALE_AFTER_MS) return null
  const q = quoteMap.get(symbol)
  if (!q) return null
  return { price: q.price, prevClose: q.prevClose }
}

async function pollOnce(): Promise<void> {
  if (symbols.length === 0) return
  const marketOpen = isAShareMarketOpen()
  try {
    const res = await fetch(`/api/aquote?symbols=${encodeURIComponent(symbols.join(','))}`, {
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`aquote ${res.status}`)
    const data = (await res.json()) as UpdatePayload
    const next = new Map<string, LiveQuote>()
    for (const q of data.quotes) next.set(q.symbol, q)
    quoteMap = next
    quoteSource = data.source
    lastOkAt = Date.now()
    // 盘中且数据新鲜 → LIVE；盘外或数据源标注非盘中 → STALE（冻结上一收盘）
    setFeedLiveMode(true, marketOpen && data.marketOpen ? 'LIVE' : 'STALE')
    onUpdate?.(data)
  } catch {
    // 取数失败：保留上一批，若已超过陈旧阈值则降级 STALE
    if (Date.now() - lastOkAt > STALE_AFTER_MS) setFeedLiveMode(true, 'STALE')
  } finally {
    if (timer !== null) {
      timer = setTimeout(pollOnce, marketOpen ? POLL_OPEN_MS : POLL_CLOSED_MS)
    }
  }
}

/** 启动实时轮询。symbols 用 KATANAview 符号（600519.SS 等），非 A 股会被 API 自动跳过。 */
export function startLivePoll(
  aShareSymbols: string[],
  handlers?: { onUpdate?: (p: UpdatePayload) => void },
): void {
  stopLivePoll()
  symbols = aShareSymbols.slice()
  quoteMap = new Map()
  quoteSource = null
  lastOkAt = 0
  onUpdate = handlers?.onUpdate ?? null
  setLiveQuoteProvider(lookup)
  timer = setTimeout(pollOnce, 0) // 标记运行中 + 立即首拉
}

/** 停止轮询，摘掉 kd-feed provider，把数据源徽章切回 FIXTURE。 */
export function stopLivePoll(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  onUpdate = null
  quoteSource = null
  setLiveQuoteProvider(null)
  setFeedLiveMode(false, 'FIXTURE')
}

/** 当前是否在实时轮询中。 */
export function isLivePolling(): boolean {
  return timer !== null
}

/** 取仍在陈旧阈值内的最新实时快照；过期/缺失时返回 null，DOM 不得继续显示旧盘口。 */
export function getLiveQuote(symbol: string): LiveQuote | null {
  if (lastOkAt === 0 || Date.now() - lastOkAt > STALE_AFTER_MS) return null
  return quoteMap.get(symbol) ?? null
}
export function getLiveQuoteSource(): LiveQuoteSource | null {
  return quoteSource
}
