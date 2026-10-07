import type { Trade } from '@katanaview/chart'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { drawTape, layoutTapeColumns, type TapePalette } from './tape-draw'
import { RECENT, filterTrades, mergeTrades, recentStats, tradeRate } from './tape-model'
import type { TapeView } from './tape-settings'

// 逐笔成交带在画图 Worker 里的那一半：先订实时成交、同时拉最近 RECENT 笔历史，按 id 去重合并（跟图表接数据源的做法一样，
// 先订再拉，不漏）；有新成交或设置变了才重画。速率每半秒算一次，跟筛选后有没有剩下的一起回报给主线程。

export const TAPE_PAINTER = 'tape'

/** 主线程算好的画法参数：设置解析出的显示参数，加上从 CSS 变量读出的颜色、字体，与价格小数位。 */
export type TapePaintView = TapeView & { palette: TapePalette; font: string; decimals: number }

/** 回报给主线程：有没有成交、是不是全被筛掉了、每秒几笔（还没有成交时是 null）。 */
export type TapeStatus = { ready: boolean; filteredOut: boolean; rate: number | null }

const RATE_EVERY_MS = 500

export function createTapePainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as TapePaintView
  let size = initialSize
  let trades: Trade[] = []
  const status: TapeStatus = { ready: false, filteredOut: false, rate: null }
  const report = (patch: Partial<TapeStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof TapeStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }
  const take = (incoming: readonly Trade[]) => {
    trades = mergeTrades(trades, incoming)
    if (trades.length > 0) report({ ready: true })
    env.invalidate()
  }

  const abort = new AbortController()
  let pending: Trade[] | null = []
  const stop = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => { if (pending) pending.push(...batch); else take(batch) })
  const history = env.feed.getTrades ? env.feed.getTrades({ symbol: env.symbol, limit: RECENT, signal: abort.signal }) : Promise.resolve([])
  history
    .then((past) => { const queued = pending ?? []; pending = null; take([...past, ...queued]) })
    .catch(() => { const queued = pending ?? []; pending = null; take(queued) })
  const timer = setInterval(() => {
    report({ rate: trades.length ? Math.round(tradeRate(trades, Date.now()) * 10) / 10 : null })
  }, RATE_EVERY_MS)

  return {
    view(next) { view = next as TapePaintView },
    resize(next) { size = next },
    input() {},
    draw() {
      if (size.width === 0 || size.height === 0) return
      const { average, max } = recentStats(trades)
      const visible = filterTrades(trades, view)
      report({ filteredOut: trades.length > 0 && visible.length === 0 })
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawTape(g, visible, layoutTapeColumns(view.columns, size.width), {
        width: size.width, height: size.height, rowHeight: view.rowHeight, palette: view.palette,
        units: view.units, size: view.size, decimals: view.priceDigits ?? view.decimals, milliseconds: view.milliseconds, average, max,
        font: view.font,
      })
    },
    dispose() { abort.abort(); stop(); clearInterval(timer) },
  }
}
