// SPDX-License-Identifier: AGPL-3.0-only
import type { ActionResult, PanelAction, PanelInstance, Settings } from '../../panels/kit/types'
import type { ConsoleWorkspace } from '../model'
import { compareMembers } from './compare-peers'

// 多股对比条（shell/workspace/CompareBar.tsx，#3005）要读的：这一页有几只、哪几张是日 K（周期一处切全页）、哪几张是分时、
// 现在的周期与交易日、时间同步开没开。纯函数：设置由调用方按面板规格补全（resolve），这里不认面板目录。

/**
 * 全页统一切换的周期（复盘吧 Z97：日 / 周 / 月 / 60 / 30 / 15 / 5 / 1 分）：周期 id 的文法见 @katanaview/market/frames（H1 是 60 分钟）。
 */
export const COMPARE_FRAMES = ['D', 'W', 'MN', 'H1', 'M30', 'M15', 'M5', 'M1'] as const

export type CompareBarState = {
  /** 几只（成员里不同的品种数）。 */
  count: number
  /** 切周期要改的图：不在分时模式的成员。 */
  candles: readonly string[]
  /** 分时模式的成员。 */
  intraday: readonly string[]
  /** 日 K 们现在的周期：都一样时是那个，不一样（或不是时间柱）是 null，分段里一个都不亮。 */
  frame: string | null
  /** 选中的交易日（YYYY-MM-DD）：成员里第一张设了的；都没设是 null（最近一个交易日）。 */
  tradeDate: string | null
  /** 时间同步开没开：工作区的十字线与时间两个同步开关都开着。 */
  synced: boolean
}

const isIntraday = (settings: Settings) => settings.chartType === 'baseline' && settings.baselineAtPrevClose === true

/** 这一页的多股对比条要画的；不是多股对比的页（成员不到两张）是 null，不画条。 */
export function compareBarState(
  workspace: Pick<ConsoleWorkspace, 'layout' | 'sync'>,
  resolve: (widget: PanelInstance) => Settings,
): CompareBarState | null {
  const members = compareMembers(workspace).filter((widget) => widget.kind === 'chart')
  if (members.length < 2) return null
  const resolved = members.map((widget) => ({ widget, settings: resolve(widget) }))
  const candles = resolved.filter((item) => !isIntraday(item.settings))
  const frames = new Set(
    candles.map((item) => (item.settings.barType === 'time' ? String(item.settings.timeframe) : '')),
  )
  const frame = frames.size === 1 ? [...frames][0] || null : null
  const picked = resolved.find((item) => typeof item.settings.tradeDate === 'string' && item.settings.tradeDate !== '')
  return {
    count: new Set(members.map((widget) => widget.symbol).filter((symbol) => symbol !== null)).size,
    candles: candles.map((item) => item.widget.id),
    intraday: resolved.filter((item) => isIntraday(item.settings)).map((item) => item.widget.id),
    frame,
    tradeDate: picked ? String(picked.settings.tradeDate) : null,
    synced: workspace.sync.crosshair && workspace.sync.time,
  }
}

/**
 * 条上一处切全页日 K 的周期，分时不动。改图都经 panelAction（跟界面、window.katana 同一个入口）。
 * 工作区开着「周期」同步时，同组的日 K 与分时会互相带：改日 K 的周期把同组分时也改了，再把分时拨回 1 分钟又把日 K 改回去（评审 #3006）。
 * 所以切的这一会儿先把周期同步关上（也是 panelAction 的 sync），切完再按原样开回来；同步关着时只动日 K。
 */
export function setCompareFrame(
  state: CompareBarState,
  panelAction: (widgetId: string, action: PanelAction) => ActionResult,
  frame: string,
  intervalSynced: boolean,
): void {
  const anchor = state.candles[0] ?? state.intraday[0]
  if (anchor === undefined) return
  if (intervalSynced) panelAction(anchor, { type: 'sync', flag: 'interval', value: false })
  try {
    for (const id of state.candles) {
      panelAction(id, { type: 'set', key: 'barType', value: 'time' })
      panelAction(id, { type: 'set', key: 'timeframe', value: frame })
    }
  } finally {
    if (intervalSynced) panelAction(anchor, { type: 'sync', flag: 'interval', value: true })
  }
}
