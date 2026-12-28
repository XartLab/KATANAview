// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation, Trade } from '@katanaview/chart'
import type { PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import type { SizeFormat } from '@katana-ui/react/quant/format'
import { mergeTrades } from '../kit/tape-model'
import { drawFlow, type FlowPalette } from './tl-draw'
import { liquidationRows, mergeNewestFirst, tradeRows, type FlowSection } from './tl-model'

// 成交与强平一段在画图 Worker 里的那一半：两段各一块画布、各一个画家。照磁带：先订实时、同时拉最近的历史，按 id 去重合并；
// 有新的或设置变了才重画，「多久以前」每秒走一格也重画一次。实时进来、过了门槛的，回报一次 sound（这一批里最高的那一档），
// 主线程放提示音；打开时拉的历史不响。

export const FLOW_PAINTER = 'tradesLiquidations'

/** 主线程算好的画法参数。tiers 已乘倍数；decimals 是价格小数位；venueMark 是交易所标志上的字。 */
export type FlowPaintView = {
  section: FlowSection
  tiers: number[]
  rowHeight: number
  fontSize: number
  family: string
  palette: FlowPalette
  decimals: number
  size: SizeFormat
  venueMark: string
  /** 强平行里被强平那边的字（多头、空头）：Worker 里不翻译，主线程按界面语言给。 */
  sideNames: { long: string; short: string }
  sound: boolean
}

/** 回报给主线程：历史到了没有；到了以后，过门槛的一行都没有时 empty。 */
export type FlowStatus = { type: 'status'; ready: boolean; empty: boolean }
/** 实时进来的过了门槛：这一批里最高的那一档。 */
export type FlowSoundEvent = { type: 'sound'; tier: number }

/** 强平最多留多少笔；打开时各拉多少历史。 */
const MAX_LIQUIDATIONS = 500
const HISTORY_TRADES = 1000
const HISTORY_LIQUIDATIONS = 200
const AGO_EVERY_MS = 1000

export function createFlowPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as FlowPaintView
  let size = initialSize
  const section = view.section
  let trades: Trade[] = []
  let liquidations: Liquidation[] = []
  const status: FlowStatus = { type: 'status', ready: false, empty: false }
  const report = (patch: Partial<FlowStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof FlowStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }
  const rows = () => (section === 'trades' ? tradeRows(trades, view.tiers) : liquidationRows(liquidations, view.tiers))

  /** 收进一批（时间升序）；live 时过了门槛的要响。 */
  const take = (incoming: readonly (Trade | Liquidation)[], live: boolean) => {
    if (incoming.length === 0) return
    if (section === 'trades') trades = mergeTrades(trades, incoming as Trade[])
    else liquidations = mergeNewestFirst(liquidations, incoming as Liquidation[], MAX_LIQUIDATIONS)
    if (live && view.sound) {
      const newest = [...incoming].reverse()
      const fresh =
        section === 'trades'
          ? tradeRows(newest as Trade[], view.tiers)
          : liquidationRows(newest as Liquidation[], view.tiers)
      const tier = Math.max(0, ...fresh.map((row) => row.tier))
      if (tier > 0) env.report({ type: 'sound', tier } satisfies FlowSoundEvent)
    }
    env.invalidate()
  }

  const abort = new AbortController()
  let pending: (Trade | Liquidation)[] | null = []
  const onLive = (batch: readonly (Trade | Liquidation)[]) => {
    if (pending) pending.push(...batch)
    else take(batch, true)
  }
  const stop =
    section === 'trades'
      ? env.feed.subscribeTrades!({ symbol: env.symbol }, onLive)
      : env.feed.subscribeLiquidations!({ symbol: env.symbol }, onLive)
  const history: Promise<readonly (Trade | Liquidation)[]> =
    section === 'trades'
      ? (env.feed.getTrades?.({ symbol: env.symbol, limit: HISTORY_TRADES, signal: abort.signal }) ??
        Promise.resolve([]))
      : (env.feed.getLiquidations?.({ symbol: env.symbol, limit: HISTORY_LIQUIDATIONS, signal: abort.signal }) ??
        Promise.resolve([]))
  const settle = (past: readonly (Trade | Liquidation)[]) => {
    const queued = pending ?? []
    pending = null
    take([...past, ...queued], false)
    report({ ready: true })
    env.invalidate()
  }
  history.then(settle, () => settle([]))
  const timer = setInterval(() => env.invalidate(), AGO_EVERY_MS)

  return {
    view(next) {
      view = next as FlowPaintView
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input() {},
    draw() {
      if (size.width === 0 || size.height === 0) return
      const shown = rows()
      if (status.ready) report({ empty: shown.length === 0 })
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      drawFlow(g, shown, {
        section,
        width: size.width,
        height: size.height,
        rowHeight: view.rowHeight,
        palette: view.palette,
        family: view.family,
        fontSize: view.fontSize,
        decimals: view.decimals,
        size: view.size,
        venueMark: view.venueMark,
        sideNames: view.sideNames,
        now: env.now(),
      })
    },
    dispose() {
      abort.abort()
      stop()
      clearInterval(timer)
    },
  }
}
