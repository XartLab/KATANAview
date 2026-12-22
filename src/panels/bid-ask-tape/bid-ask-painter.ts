// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { CLEAR_COMMAND } from '../kit/toolbar/clear-command'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import type { SizeFormat } from '@katana-ui/react/quant/format'
import type { ColumnState } from '../kit/types'
import { drawSpreadTape, layoutSpreadColumns, type SpreadPalette } from './bid-ask-draw'
import { addTrades, emptyTape, spreadCsv, type SpreadRow, type SpreadTape } from './bid-ask-model'

// Bid/Ask Tape 在画图 Worker 里的那一半：跟磁带一样先订实时成交、同时拉最近 RECENT 笔历史，按 id 去重后按时间顺序切段。
// 冻结（ATAS 的 Freeze）：画面停在冻结那一刻，成交照收，解冻接上最新的。清空（ATAS 8.0.15 的 Reset / Ctrl+R）：
// 清掉全部行与累计 Delta，设置不动。导出 CSV 出的是画面上的那些行。

export const BID_ASK_PAINTER = 'bidAskTape'
/** 主线程发来的命令：导出 CSV（清空是 kit 的 CLEAR_COMMAND）。 */
export const BID_ASK_EXPORT = 'export'

/** 打开时拉最近多少笔历史，表才不是空的。 */
export const RECENT = 2000

export type BidAskPaintView = {
  columns: readonly ColumnState[]
  palette: SpreadPalette
  font: string
  rowHeight: number
  decimals: number
  size: SizeFormat
  milliseconds: boolean
  frozen: boolean
}

/** 回报给主线程：历史拉完没有、画面上几行（冻结时是冻结那一刻的）、是不是成交都不带买一卖一（分不了列）。 */
export type BidAskStatus = { type: 'status'; ready: boolean; rows: number; unquoted: boolean }
export type BidAskExport = { type: 'csv'; text: string }

export function createBidAskPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as BidAskPaintView
  let size = initialSize
  let tape: SpreadTape = emptyTape()
  /** 冻结那一刻的行（拷一份：最上面那一行还会接着加）。 */
  let frozen: SpreadRow[] | null = null
  let status: BidAskStatus = { type: 'status', ready: false, rows: 0, unquoted: false }
  const report = (patch: Partial<BidAskStatus>) => {
    const next = { ...status, ...patch }
    if (Object.entries(next).every(([key, value]) => status[key as keyof BidAskStatus] === value)) return
    status = next
    env.report(status)
  }
  const shown = () => frozen ?? tape.rows
  const reportRows = () => report({ rows: shown().length, unquoted: tape.rows.length === 0 && tape.unquoted > 0 })

  // 进过表的最后一刻，与那一毫秒里进过的成交 id：历史与订阅会重叠（历史拉到的最后几笔，订阅可能稍后再推一次），
  // 比这早的、或同一毫秒里见过的就跳过（跟磁带按 id 去重、所有价格按时间截一样）。
  let lastTime = -Infinity
  let lastIds = new Set<string>()
  const fresh = (trades: readonly Trade[]) =>
    trades.filter((trade) => {
      if (trade.time < lastTime || (trade.time === lastTime && lastIds.has(trade.id))) return false
      if (trade.time > lastTime) {
        lastTime = trade.time
        lastIds = new Set()
      }
      lastIds.add(trade.id)
      return true
    })
  const take = (trades: readonly Trade[]) => {
    addTrades(tape, fresh(trades))
    reportRows()
    if (!frozen) env.invalidate()
  }

  const abort = new AbortController()
  let pending: Trade[] | null = []
  /** 历史回来之前就清空了：历史不要了，只接着收实时的。 */
  let discardHistory = false
  const stop = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => {
    if (pending) pending.push(...batch)
    else take(batch)
  })
  const history = env.feed.getTrades
    ? env.feed.getTrades({ symbol: env.symbol, limit: RECENT, signal: abort.signal })
    : Promise.resolve([])
  const settle = (past: readonly Trade[]) => {
    // 先订再拉：历史升序，订阅先到的接在后面；重叠的由 fresh() 去掉。
    const queued = pending ?? []
    pending = null
    take([...(discardHistory ? [] : past), ...queued])
    report({ ready: true })
  }
  history.then(settle, () => settle([]))

  return {
    view(next) {
      view = next as BidAskPaintView
      if (view.frozen && !frozen) frozen = tape.rows.map((row) => ({ ...row }))
      if (!view.frozen) frozen = null
      reportRows()
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input) {
      if (input.type !== 'command') return
      if (input.name === CLEAR_COMMAND) {
        tape = emptyTape()
        if (frozen) frozen = []
        if (pending) {
          pending = []
          discardHistory = true
        }
        reportRows()
        env.invalidate()
      }
      if (input.name === BID_ASK_EXPORT)
        env.report({ type: 'csv', text: spreadCsv(shown(), view.decimals) } satisfies BidAskExport)
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawSpreadTape(g, shown(), layoutSpreadColumns(view.columns, size.width), {
        width: size.width,
        height: size.height,
        rowHeight: view.rowHeight,
        palette: view.palette,
        font: view.font,
        decimals: view.decimals,
        size: view.size,
        milliseconds: view.milliseconds,
      })
    },
    dispose() {
      abort.abort()
      stop()
    },
  }
}
