import type { Trade } from '@katanaview/chart'
import { CLEAR_COMMAND } from '../kit/freeze-clear'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { drawTape, layoutTapeColumns, type TapePalette } from './tape-draw'
import { RECENT, filterRows, inRange, mergeTrades, quantityOf, recentStats, tapeRows, tradeRate, type TapeRow } from './tape-model'
import type { TapeView } from './tape-settings'

// 逐笔成交带在画图 Worker 里的那一半：先订实时成交、同时拉最近 RECENT 笔历史，按 id 去重合并（跟图表接数据源的做法一样，
// 先订再拉，不漏）；有新成交或设置变了才重画。速率每半秒算一次，跟筛选后有没有剩下的一起回报给主线程。
// 冻结（ATAS 的 Freeze）：画面停在冻结那一刻，成交照收、速率照算，解冻接上最新的。清空（Reset / Ctrl+R）：清掉全部成交，设置不动。

export const TAPE_PAINTER = 'tape'

/** 主线程算好的画法参数：设置解析出的显示参数，加上从 CSS 变量读出的颜色、字体，与价格小数位、冻没冻结。 */
export type TapePaintView = TapeView & { palette: TapePalette; font: string; decimals: number; frozen: boolean }

/** 回报给主线程：有没有成交、是不是全被筛掉了、每秒几笔（还没有成交时是 null）。 */
export type TapeStatus = { ready: boolean; filteredOut: boolean; rate: number | null }

const RATE_EVERY_MS = 500

export function createTapePainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as TapePaintView
  let size = initialSize
  let trades: Trade[] = []
  /** 冻结那一刻的成交（成交对象不会再改，留住数组就够）。 */
  let frozen: Trade[] | null = null
  const status: TapeStatus = { ready: false, filteredOut: false, rate: null }
  const report = (patch: Partial<TapeStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof TapeStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }
  const take = (incoming: readonly Trade[]) => {
    trades = mergeTrades(trades, incoming)
    if (trades.length > 0) report({ ready: true })
    if (!frozen) env.invalidate()
  }

  const abort = new AbortController()
  let pending: Trade[] | null = []
  /** 历史回来之前就清空了：历史不要了，只接着收实时的。 */
  let discardHistory = false
  const stop = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => { if (pending) pending.push(...batch); else take(batch) })
  const history = env.feed.getTrades ? env.feed.getTrades({ symbol: env.symbol, limit: RECENT, signal: abort.signal }) : Promise.resolve([])
  const settle = (past: readonly Trade[]) => { const queued = pending ?? []; pending = null; take([...(discardHistory ? [] : past), ...queued]) }
  history.then(settle, () => settle([]))
  /** 上次清空的时刻：速率从这儿开始数。 */
  let clearedAt = -Infinity
  const timer = setInterval(() => {
    report({ rate: trades.length ? Math.round(tradeRate(trades, Date.now(), clearedAt) * 10) / 10 : null })
  }, RATE_EVERY_MS)

  /** 单笔高亮：不累计、下限大于 0 时，量在范围里的那一行。 */
  const marked = (row: TapeRow) => !view.cumulative && view.separatedMin > 0 && inRange(quantityOf(row, view.units), view.separatedMin, view.separatedMax)

  return {
    view(next) {
      view = next as TapePaintView
      if (view.frozen && !frozen) frozen = trades
      if (!view.frozen) frozen = null
      env.invalidate()
    },
    resize(next) { size = next },
    input(input) {
      if (input.type !== 'command' || input.name !== CLEAR_COMMAND) return
      trades = []
      clearedAt = Date.now()
      if (frozen) frozen = []
      if (pending) { pending = []; discardHistory = true }
      report({ rate: null })
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const rows = tapeRows(frozen ?? trades, view.cumulative)
      const { average, max } = recentStats(rows)
      const range = view.cumulative ? { min: view.cumulativeMin, max: view.cumulativeMax } : null
      const visible = filterRows(rows, { side: view.side, minNotional: view.minNotional, level1Min: view.level1Min, units: view.units, range })
      report({ filteredOut: rows.length > 0 && visible.length === 0 })
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawTape(g, visible, layoutTapeColumns(view.columns, size.width), {
        width: size.width, height: size.height, rowHeight: view.rowHeight, palette: view.palette,
        units: view.units, size: view.size, decimals: view.priceDigits ?? view.decimals, milliseconds: view.milliseconds,
        previousLevel1: view.previousLevel1, average, max, font: view.font, marked,
      })
    },
    dispose() { abort.abort(); stop(); clearInterval(timer) },
  }
}
