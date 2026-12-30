// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed, Trade } from '@katanaview/chart'
import { frameMs } from '@katanaview/market/frames'
import type { PricePoint } from '@katanaview/ledger'

// 单笔页取行情（#578，决策记录 0027、0005）：这一笔持仓期间的价位，交给 ledger 的 tripExcursion 算 MAE / MFE。
// 优先逐笔（高低价就是成交价，不偏宽）；这一笔开仓时数据源已经没有逐笔（超出回溯上限）、没有逐笔接口、逐笔拉不全或一笔都没有时，
// 退到 K 线（最高最低价分不出先后，算出来偏宽，界面写明）；K 线也没有就是 none，由界面写「—」和原因，绝不拿成交价顶替。
// 这一层只拿行情，不算数；也不碰 React。

export type NoPrices =
  /** 这个品种所在的交易所没有已连接的数据源。 */
  | 'no-source'
  /** 数据源有，但这段时间一根柱 / 一笔都没有（超出回溯范围，或数据源这段缺）。 */
  | 'no-data'
  /** 取行情出错（message 是原因）。 */
  | 'failed'

export type TripPrices =
  | { kind: 'ticks'; points: PricePoint[] }
  | { kind: 'bars'; points: PricePoint[]; frame: string }
  | { kind: 'none'; reason: NoPrices; message?: string }

/** 逐笔一页多少笔、最多拉几页；拉满了还没到头就当逐笔拉不全，退到 K 线。 */
export const TICK_PAGE = 5000
export const TICK_PAGES = 20
/** K 线一次最多要多少根（选周期时保证落在这以内，不会被截掉前半段）。 */
export const BAR_LIMIT = 1500
const FRAMES = ['M1', 'M5', 'M15', 'H1', 'H4', 'D'] as const

/** 能装下 span 毫秒、根数不超过 maxBars 的最细周期；最粗的也装不下是 null。 */
export function pickFrame(span: number, maxBars: number): string | null {
  for (const frame of FRAMES) {
    const ms = frameMs(frame)
    if (ms !== null && Math.ceil(span / ms) + 2 <= maxBars) return frame
  }
  return null
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const barPoint = (bar: Bar, ms: number): PricePoint => ({
  time: bar.time,
  high: String(bar.high),
  low: String(bar.low),
  endTime: bar.time + ms,
})

export async function loadTradeWindow(
  feed: Datafeed,
  ref: string,
  start: number,
  end: number,
  signal: AbortSignal,
): Promise<Trade[] | null> {
  if (!feed.getTrades) return null
  const seen = new Set<string>()
  const points: Trade[] = []
  let until = end
  for (let page = 0; page < TICK_PAGES; page++) {
    const trades = await feed.getTrades({ symbol: ref, start, end: until, limit: TICK_PAGE, signal })
    let fresh = 0
    for (const trade of trades) {
      if (seen.has(trade.id)) continue
      seen.add(trade.id)
      fresh++
      points.push(trade)
    }
    if (trades.length < TICK_PAGE) return points
    // 同一毫秒的可能被页尾截开：下一页从这一毫秒（含）往前取，靠 id 去重；一页里全是同一毫秒又没有新的，拉不下去了
    if (fresh === 0) return null
    until = trades[0].time
  }
  return null
}

async function loadBars(
  feed: Datafeed,
  ref: string,
  openTime: number,
  closeTime: number | null,
  now: number,
  signal: AbortSignal,
): Promise<{ points: PricePoint[]; frame: string } | 'no-data'> {
  const end = closeTime ?? now
  const frame = pickFrame(end - openTime, BAR_LIMIT)
  const ms = frame === null ? null : frameMs(frame)
  if (frame === null || ms === null) return 'no-data'
  const bars = await feed.getBars({ symbol: ref, interval: frame, start: openTime - ms, end, limit: BAR_LIMIT, signal })
  if (bars.length === 0) return 'no-data'
  // 数据源的数据比这一笔晚才开始（回溯不到开仓那一刻）：少了前半段，MAE / MFE 会偏小，当作没有
  if (bars[0].time - openTime > ms) return 'no-data'
  return { points: bars.map((bar) => barPoint(bar, ms)), frame }
}

export async function loadTripPrices(input: {
  feed: Datafeed
  ref: string
  openTime: number
  /** 进行中的是 null。 */
  closeTime: number | null
  /** 数据的时钟（进行中的一笔取到现在为止）。 */
  now: number
  /** 这一笔开仓时数据源还有逐笔（回溯范围内）。 */
  ticksReach: boolean
  signal: AbortSignal
}): Promise<TripPrices> {
  const { feed, ref, openTime, closeTime, now, ticksReach, signal } = input
  try {
    if (ticksReach) {
      const ticks = await loadTradeWindow(feed, ref, openTime, closeTime ?? now, signal)
      if (ticks && ticks.length > 0)
        return {
          kind: 'ticks',
          points: ticks.map((trade) => ({ time: trade.time, high: String(trade.price), low: String(trade.price) })),
        }
    }
    const bars = await loadBars(feed, ref, openTime, closeTime, now, signal)
    return bars === 'no-data' ? { kind: 'none', reason: 'no-data' } : { kind: 'bars', ...bars }
  } catch (error) {
    if (signal.aborted) throw error
    return { kind: 'none', reason: 'failed', message: message(error) }
  }
}
