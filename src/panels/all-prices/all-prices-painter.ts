// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { subscribeDisplayZone } from '../../time/current'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import type { SizeFormat } from '@katana-ui/react/quant/format'
import type { ColumnState } from '../kit/types'
import { drawAllPrices, layoutPriceColumns, maxOffset, type AllPricesPalette } from './all-prices-draw'
import {
  addTrades,
  highlights,
  periodRange,
  priceRows,
  pricesCsv,
  sortRows,
  tallyFrom,
  type PeriodRange,
  type PricePeriod,
  type PriceRow,
  type PriceTally,
  type SortKey,
  type SortOrder,
} from './all-prices-model'

// 所有价格在画图 Worker 里的那一半：先订实时成交，再向数据源要这一段的按价位汇总（跟磁带一样先订再拉，不漏）；
// 汇总回来之前到的成交先攒着，回来后只加汇总之后的那些。时段、档位变了就重新要；时段包含现在时，新成交实时加，
// 「今天」这类过了界自动换到新的一段。行在这里排序、画；导出 CSV 也在这里出文字，交给主线程下载。

export const ALL_PRICES_PAINTER = 'allPrices'
/** 主线程发来的命令：导出 CSV。 */
export const ALL_PRICES_EXPORT = 'export'

/** 主线程算好的画法参数。 */
export type AllPricesPaintView = {
  period: PricePeriod
  custom: { start: string; end: string }
  /** 档位：最小价位，与一档几个最小价位。 */
  tick: number
  step: number
  decimals: number
  sort: SortOrder
  columns: readonly ColumnState[]
  /** 导出 CSV 的列：看得见的列，按现在的顺序，带表头。 */
  csvColumns: readonly (readonly [SortKey, string])[]
  palette: AllPricesPalette
  font: string
  rowHeight: number
  size: SizeFormat
}

/**
 * 回报给主线程。state：loading 在要汇总；ready 有数；empty 这一段没有成交；invalid 自定义时段写错了；error 没要到（message 说明）。
 * start、end 是这一段（end 含；包含现在时 live 为 true）。
 */
export type AllPricesStatus = {
  type: 'status'
  state: 'loading' | 'ready' | 'empty' | 'invalid' | 'error'
  start: number | null
  end: number | null
  live: boolean
  rows: number
  message?: string
}
export type AllPricesExport = { type: 'csv'; text: string }

/** 多久看一次「今天」这类时段过没过界。 */
const ROLL_CHECK_MS = 1000

/** 要不要重新向数据源要汇总：时段、档位变了才要；自定义起止只在选了自定义时算（别的时段下改那两格不重新要）。 */
const sourceKey = (view: AllPricesPaintView) =>
  JSON.stringify([view.period, view.period === 'custom' ? view.custom : null, view.tick, view.step])

export function createAllPricesPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as AllPricesPaintView
  let size = initialSize
  let key = ''
  let range: PeriodRange | null = null
  let tally: PriceTally = new Map()
  /** 汇总算到哪一刻（含）：之后的成交才往上加。 */
  let counted = Infinity
  /** 汇总回来之前到的实时成交。 */
  let queued: Trade[] | null = null
  let request: AbortController | null = null
  let sorted: PriceRow[] | null = null
  let sortedBy = ''
  let offset = 0
  let wheel = 0
  let status: AllPricesStatus = { type: 'status', state: 'loading', start: null, end: null, live: false, rows: 0 }

  const report = (patch: Partial<AllPricesStatus>) => {
    const next = { ...status, ...patch }
    if (Object.entries(next).every(([name, value]) => status[name as keyof AllPricesStatus] === value)) return
    status = next
    env.report(status)
  }
  const changed = () => {
    sorted = null
    env.invalidate()
  }

  function load() {
    request?.abort()
    request = null
    key = sourceKey(view)
    range = periodRange(view.period, env.now(), view.custom)
    tally = new Map()
    counted = Infinity
    queued = null
    offset = 0
    changed()
    if (!range) return report({ state: 'invalid', start: null, end: null, live: false, rows: 0 })
    const current = range
    const until = Math.min(current.end, env.now())
    // 自定义的起还没到：没有历史可要，从起那一刻开始实时加。
    if (until < current.start) {
      counted = current.start - 1
      return report({
        state: 'empty',
        start: current.start,
        end: current.end,
        live: current.live,
        rows: 0,
        message: undefined,
      })
    }
    const controller = (request = new AbortController())
    queued = []
    report({
      state: 'loading',
      start: current.start,
      end: current.end,
      live: current.live,
      rows: 0,
      message: undefined,
    })
    env.feed.getVolumeAtPrice!({
      symbol: env.symbol,
      start: current.start,
      end: until,
      group: view.step * view.tick,
      signal: controller.signal,
    })
      .then((rows) => {
        if (controller.signal.aborted) return
        tally = tallyFrom(rows, view.tick, view.step)
        counted = until
        if (current.live && queued) addTrades(tally, queued, view.tick, view.step, counted, current.end)
        queued = null
        changed()
        report({ state: tally.size ? 'ready' : 'empty', rows: tally.size })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        queued = null
        report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
      })
  }

  const take = (batch: readonly Trade[]) => {
    if (queued) {
      queued.push(...batch)
      return
    }
    if (!range?.live || status.state === 'error') return
    if (!addTrades(tally, batch, view.tick, view.step, counted, range.end)) return
    changed()
    report({ state: 'ready', rows: tally.size })
  }
  const stop = env.feed.subscribeTrades?.({ symbol: env.symbol }, take) ?? (() => {})
  // 过了界：今天、本周、本月换到新的一段，昨天、上周、上月也跟着往后挪；自定义的止过了就不再加。
  const roll = setInterval(() => {
    if (!range) return
    if (view.period !== 'custom') {
      if (periodRange(view.period, env.now(), view.custom)?.start !== range.start) load()
      return
    }
    if (range.live && env.now() > range.end) {
      range = { ...range, live: false }
      report({ live: false })
    }
  }, ROLL_CHECK_MS)
  // 显示时区变了：自定义起止按显示时区读，同样的字对应另一段时间，要重新要；日、周、月的界落在 UTC，不跟时区。
  const stopZone = subscribeDisplayZone(() => {
    if (view.period === 'custom') load()
  })
  load()

  /** 按现在的排序取行，排序或数据变了才重排。 */
  function rows(): PriceRow[] {
    const by = `${view.sort.key}:${view.sort.descending}`
    if (!sorted || sortedBy !== by) {
      sorted = sortRows(priceRows(tally, view.tick, view.step), view.sort)
      sortedBy = by
    }
    return sorted
  }

  return {
    view(next) {
      const previous = view
      view = next as AllPricesPaintView
      if (sourceKey(view) !== key) return load()
      if (previous.sort.key !== view.sort.key || previous.sort.descending !== view.sort.descending) offset = 0
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input) {
      if (input.type === 'command' && input.name === ALL_PRICES_EXPORT) {
        const text = pricesCsv(rows(), view.csvColumns, view.decimals)
        env.report({ type: 'csv', text } satisfies AllPricesExport)
        return
      }
      if (input.type !== 'wheel') return
      // 照市场深度：滚轮按行翻，攒够一行才动。
      wheel += input.deltaY
      const step = Math.trunc(wheel / view.rowHeight)
      if (step === 0) return
      wheel -= step * view.rowHeight
      const next = Math.min(maxOffset(rows().length, size.height, view.rowHeight), Math.max(0, offset + step))
      if (next !== offset) {
        offset = next
        env.invalidate()
      }
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const list = rows()
      offset = Math.min(offset, maxOffset(list.length, size.height, view.rowHeight))
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawAllPrices(g, list, layoutPriceColumns(view.columns, size.width), highlights(list), {
        width: size.width,
        height: size.height,
        rowHeight: view.rowHeight,
        palette: view.palette,
        font: view.font,
        decimals: view.decimals,
        size: view.size,
        offset,
      })
    },
    dispose() {
      request?.abort()
      stop()
      stopZone()
      clearInterval(roll)
    },
  }
}
