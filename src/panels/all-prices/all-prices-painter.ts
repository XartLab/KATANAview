// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade, TradeCoverage } from '@katanaview/chart'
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
  /** 数据源存着的逐笔盖不满这一段（#1786）：从哪一刻起才有（null 是从头就有）、还在不在往回补、中间有几段没录到。 */
  since: number | null
  filling: boolean
  gaps: number
}
export type AllPricesExport = { type: 'csv'; text: string }

/** 数据源还在往回补逐笔时，隔多久重新要一次汇总：汇总一天 BTC 永续约要服务算几百毫秒，半分钟一次不到百分之二的一个核。 */
const REFILL_MS = 30_000
/** 汇总截止的那一刻以前的成交，过多久才当都到了服务那边：一般晚几十毫秒；真有更晚的，下一次加倍等。 */
const SETTLE_MS = 2_000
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
  let status: AllPricesStatus = {
    type: 'status',
    state: 'loading',
    start: null,
    end: null,
    live: false,
    rows: 0,
    since: null,
    filling: false,
    gaps: 0,
  }
  let refill: ReturnType<typeof setTimeout> | undefined
  /** 已经发出去的那次汇总算到哪一刻；没有存档的数据源不看晚到的（跟断线后重新要一样）。 */
  let asked = -Infinity
  /** 汇总发出去以后，又到了时刻在它截止以前的成交：分不清算没算进去，等一会儿重新要。 */
  let late = false
  let settle = SETTLE_MS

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

  /** quiet：只是补上了更早的成交，旧的数先留着，新的到了再换。wait：截止时刻定下以后等多久才去要，让那以前的都到齐。 */
  function load(quiet = false, wait = 0) {
    request?.abort()
    request = null
    clearTimeout(refill)
    late = false
    asked = -Infinity
    if (quiet && range) return fetch(range, Math.min(range.end, env.now()), wait)
    settle = SETTLE_MS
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
        since: null,
        filling: false,
        gaps: 0,
      })
    }
    report({
      state: 'loading',
      start: current.start,
      end: current.end,
      live: current.live,
      rows: 0,
      message: undefined,
      since: null,
      filling: false,
      gaps: 0,
    })
    fetch(current, until)
  }

  /** 隔一会儿重新要一次；截止时刻早一点定，要的时候正好到点。 */
  const refillLater = () => {
    clearTimeout(refill)
    refill = setTimeout(() => load(true, settle), Math.max(0, REFILL_MS - settle))
  }
  /** 有晚到的就重新要一次。钟比交易所快的机器每一笔都像晚到的：每次加倍等，等过了差的那几秒就不再重来。 */
  const recount = () => {
    if (!late) return
    settle = Math.min(settle * 2, REFILL_MS)
    load(true, settle / 2)
  }

  function fetch(current: PeriodRange, until: number, wait = 0) {
    const controller = (request = new AbortController())
    // 重新要的时候旧的汇总照常往上加，同时另攒一份接在新的汇总后面。
    const mine: Trade[] = (queued = [])
    const { signal } = controller
    // 先问覆盖再要汇总：两次之间又补上的，下一轮就说对了；反过来会把没补上的说成有。说全了的再问一遍：汇总时可能发现存着的坏了一段。
    const cover = () =>
      env.feed.getTradeCoverage?.({ symbol: env.symbol, start: current.start, end: until, signal }) ?? null
    const ready = wait > 0 ? new Promise<void>((resolve) => setTimeout(resolve, wait)) : null
    const recorded = (covered: TradeCoverage | null) => {
      if (covered?.rest === 'filling') refillLater()
      // 停在一段正在补的缺口上时，缺口前面的已经算进来了，不能说「只有从那一刻起的」。
      const holed = covered?.gaps.some((gap) => !gap.lost && gap.to <= covered.from) ?? false
      return {
        since: covered && !holed && covered.from > current.start ? Math.min(covered.from, until) : null,
        filling: covered?.rest === 'filling',
        gaps: covered?.gaps.length ?? 0,
      }
    }
    const ask = () => {
      if (signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'))
      if (current.live && env.feed.getTradeCoverage) asked = until
      const coverage = cover()
      const rows = env.feed.getVolumeAtPrice!({
        symbol: env.symbol,
        start: current.start,
        end: until,
        group: view.step * view.tick,
        signal,
      })
      return Promise.all([rows, coverage])
    }
    ;(ready ? ready.then(ask) : ask())
      .then(([rows, covered]) => {
        if (signal.aborted) return
        tally = tallyFrom(rows, view.tick, view.step)
        counted = until
        if (current.live) addTrades(tally, mine, view.tick, view.step, counted, current.end)
        queued = null
        changed()
        report({ state: tally.size ? 'ready' : 'empty', rows: tally.size, ...recorded(covered) })
        if (late) return recount()
        if (covered?.rest !== 'complete') return
        void Promise.resolve(cover()).then(
          (after) => !signal.aborted && after?.rest !== 'complete' && report(recorded(after)),
          () => {},
        )
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        queued = null
        // 只是重新要的这次没要到：旧的数还在，过一会儿再要。
        if (status.state === 'ready') {
          refillLater()
          return
        }
        asked = -Infinity
        report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
      })
  }

  const take = (batch: readonly Trade[]) => {
    if (range && batch.some((trade) => trade.time <= asked && trade.time >= range!.start)) late = true
    if (queued) {
      queued.push(...batch)
      if (status.state !== 'ready') return
    } else if (late) recount()
    if (!range?.live || status.state === 'error') return
    if (!addTrades(tally, batch, view.tick, view.step, counted, range.end)) return
    changed()
    report({ state: 'ready', rows: tally.size })
  }
  // 断线重连上了：断着的那段由数据源的存档去补，不推过来；重新要一次，没补全的话接着每隔一会儿再要。
  let dropped = false
  const onStatus = (live: boolean) => {
    if (live && dropped && range?.live && env.feed.getTradeCoverage) load(true)
    dropped = !live
  }
  const stop = env.feed.subscribeTrades?.({ symbol: env.symbol }, take, onStatus) ?? (() => {})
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
      clearTimeout(refill)
      stop()
      stopZone()
      clearInterval(roll)
    },
  }
}
