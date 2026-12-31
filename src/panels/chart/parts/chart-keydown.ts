// SPDX-License-Identifier: AGPL-3.0-only
import type { KeyboardEvent } from 'react'
import type { ChartApi } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { currentReplay } from '../../../connections/sources/replay'
import { matchHotkey } from '../../../hotkeys/match'
import { askAgent } from '../../kit/ask-agent'
import type { PanelHost } from '../../kit/host'
import { requestPositionAction } from '../../ledger-tables/position-action'
import { clearTradeFocus } from '../../kit/order/trade-focus'
import { noteResult } from '../../kit/order/trade-note'
import type { PanelContext } from '../../kit/types'
import { rescaledNow } from '../appearance/adjust-mode'
import { chartModeOf, runChartModeKey } from '../chart-keys'
import {
  cloneDrawings,
  copySelected,
  drawingLayers,
  pasteClipboard,
  selectionChanged,
} from '../drawings/chart-drawings'
import { hotkeyDrawTool } from '../drawings/drawings'
import type { Armed } from '../drawings/drawing-rail/rail-contract'
import type { ReadoutMove } from '../hud/readout-mode'
import { chartLastPrice, saveScreenshot } from '../LiveChart'
import { stepForward, togglePlay } from '../replay/replay-session'
import { set, toggle } from '../shared'
import type { ChartUiController } from '../state/chart-ui-store'
import { chooseInterval, favoriteForDigit } from '../timeframe/timeframes'
import { clearFocusedTrip } from '../trade/focused-trip'
import { cancelOrders } from '../../ledger-tables/cancel-orders'
import { tradeScopeNow } from '../trade/trade-menu'
import { stepPickedDay } from '../trade/use-trade-day-pick'
import { addAlert, READOUT_KEYS } from './chart-connect-hooks'

export interface ChartKeyDownDeps {
  readonly ctx: PanelContext
  readonly host: PanelHost
  readonly ui: ChartUiController
  readonly armed: Armed
  readonly live: boolean
  readonly reviewing: boolean
  readonly tradeFocus: unknown
  readonly chart: () => ChartApi | undefined
  readonly askSummary: (preferCrosshair: boolean) => string | null
  readonly typing: {
    isOpen(): boolean
    earlyKey(event: KeyboardEvent): void
    show(initial: string, anchor: HTMLElement): void
  }
  readonly readout: {
    readonly on: boolean
    toggle(): void
    move(step: ReadoutMove): void
    exit(announce?: boolean): void
  }
}

export function handleChartKeyDown(event: KeyboardEvent, deps: ChartKeyDownDeps): void {
  const { ctx, host, ui, armed, live, reviewing, tradeFocus, chart, askSummary, typing, readout } = deps
  const { settings, instance } = ctx
  if (reviewing) {
    if (event.key === 'Escape') {
      clearTradeFocus(ctx.workspaceId, instance.id)
      clearFocusedTrip(instance.id)
    }
    event.stopPropagation()
    return
  }
  // 图例上的周期弹层挂在 body 下（portal），它里面的键会沿 React 树冒泡到这里：不当成图上的快捷键（字母不开品种搜索，Esc 不取消绘图工具）。
  if (!event.currentTarget.contains(event.target as Node)) return
  if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable],[role="menu"]')) return
  // 小框开着、焦点还没落进输入框时到的键，接在框里的字后面（见 use-interval-input.ts）。
  if (typing.isOpen()) return typing.earlyKey(event)
  const action = matchHotkey(event, ['chart', 'panel'])
  const run = (task: () => void) => {
    event.preventDefault()
    task()
  }
  if (action === null) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    // 表没命中的单个键兜底：字母开品种搜索，数字或逗号开「改周期」小框（预填那个数字，逗号是空框；照 TradingView，6.12）。
    if (/^[a-zA-Z]$/.test(event.key)) run(() => ctx.openDialog({ type: 'instruments', query: event.key.toUpperCase() }))
    else if (/^[0-9,]$/.test(event.key))
      run(() => typing.show(event.key === ',' ? '' : event.key, event.target as HTMLElement))
    return
  }
  const mode = chartModeOf(action)
  if (mode) return run(() => runChartModeKey(ctx, mode))
  // 快捷买卖走面板动作（跟 window.katana 同一个入口），左上角的买卖条收到后按确认门槛下单
  if (action === 'chart.trade.buy' || action === 'chart.trade.sell')
    return run(() => ctx.dispatch({ type: 'quickTrade', side: action === 'chart.trade.buy' ? 'buy' : 'sell' }))
  if (action.startsWith('chart.favorite.')) {
    const interval = favoriteForDigit(settings.favoriteTimeframes, action.slice(-1))
    if (interval) run(() => chooseInterval(ctx, interval))
    return
  }
  if (action.startsWith('chart.draw.')) {
    // 正式构建里藏起来的工具（#1284）键不生效：不拦，留给浏览器。
    const tool = hotkeyDrawTool(action, import.meta.env.PROD)
    if (tool) run(() => ui.setArmed({ tool, sticky: false }))
    return
  }
  // 这些键只在图连着数据时有用；没连着不拦，留给浏览器。
  const needsLive = (task: () => void) => {
    if (live) run(task)
  }
  // 读数模式（#474）：开着时 ←/→ 改成逐根移十字线，Home / End / PageUp / PageDown 才有用；模式外 PageUp / PageDown 翻一屏，Home / End 留给浏览器。
  const readoutMove = READOUT_KEYS[action]
  if (readoutMove && readout.on) return run(() => readout.move(readoutMove))
  switch (action) {
    case 'agent.ask':
      return run(() => askAgent(host, ctx.openDialog, live ? askSummary(true) : null))
    case 'chart.readout.toggle':
      // 只在绘图区自己聚焦时：绘图栏、图例上的按钮按 Enter 是点按钮。
      return (event.target as HTMLElement).classList.contains('kc-chart-plot') ? needsLive(readout.toggle) : undefined
    case 'chart.readout.back10':
      return needsLive(() => chart()?.scrollPage(-1))
    case 'chart.readout.forward10':
      return needsLive(() => chart()?.scrollPage(1))
    // 日线图上选了交易日（K16）：←/→ 挪选中的那天，同组的分时跟着换。
    case 'chart.scrollLeft':
      return needsLive(() => stepPickedDay(ctx, chart(), -1) || chart()?.scrollBars(-1))
    case 'chart.scrollRight':
      return needsLive(() => stepPickedDay(ctx, chart(), 1) || chart()?.scrollBars(1))
    case 'chart.scrollLeftFar':
      return needsLive(() => chart()?.scrollBars(-10))
    case 'chart.scrollRightFar':
      return needsLive(() => chart()?.scrollBars(10))
    case 'chart.scrollToRealtime':
      return needsLive(() => chart()?.scrollToRealtime())
    case 'chart.resetView':
      return needsLive(() => chart()?.resetView())
    case 'chart.resetTimeScale':
      return needsLive(() => chart()?.resetTimeScale())
    case 'chart.zoomIn':
      return needsLive(() => chart()?.zoom(1.25))
    case 'chart.zoomOut':
      return needsLive(() => chart()?.zoom(0.8))
    case 'chart.goToDate':
      return needsLive(() => ctx.openPanelDialog('goToDate'))
    // 回放的两个键只在回放开着时拦，没开时留给浏览器（照 TradingView，回放开着才有这两个键）。
    case 'chart.replayPlay':
      return currentReplay() ? run(togglePlay) : undefined
    case 'chart.replayStep':
      return currentReplay() ? run(stepForward) : undefined
    case 'chart.screenshot':
      return needsLive(() => saveScreenshot(ctx))
    case 'chart.priceScalePercent':
      return run(() => set(ctx, 'priceScale', settings.priceScale === 'percent' ? 'normal' : 'percent'))
    case 'chart.priceScaleLog':
      return run(() => set(ctx, 'priceScale', settings.priceScale === 'log' ? 'normal' : 'log'))
    case 'chart.invertScale':
      return run(() => toggle(ctx, 'invertScale'))
    case 'chart.addAlert':
      // 后复权时图上的收盘乘了复权因子，不拿它当告警价（对话框里自己填）
      return run(() => addAlert(ctx, rescaledNow(host, ctx) ? null : chartLastPrice(instance.id)))
    case 'chart.objects':
      return run(() => ctx.openPanelDialog('objects'))
    case 'chart.heatmapLayer':
      return run(() => toggle(ctx, 'heatmapLayer'))
    case 'chart.hideAll':
      return run(() => {
        const both = settings.hideDrawings === true && settings.hideIndicators === true
        set(ctx, 'hideDrawings', !both)
        set(ctx, 'hideIndicators', !both)
      })
    case 'chart.indicators':
      return run(() => ctx.openPanelDialog('indicators'))
    case 'chart.settings':
      return run(() => ctx.toggleSettings())
    case 'chart.cancelTool': {
      // 读数模式先退；再是绘图层（照 TradingView 的次序：落了一半的点、工具、选中）；没有图时只放下工具。
      if (readout.on) return run(() => readout.exit())
      const layer = drawingLayers.get(instance.id)
      if (layer?.cancel()) {
        selectionChanged(instance.id)
        return event.preventDefault()
      }
      // 再是「在图上看」聚焦的那一笔交易（矩形与盈亏标签条）
      if (tradeFocus) {
        clearTradeFocus(ctx.workspaceId, instance.id)
        return event.preventDefault()
      }
      if (clearFocusedTrip(instance.id)) return event.preventDefault()
      if (armed) run(() => ui.setArmed(null))
      return
    }
    case 'chart.deleteDrawing':
      if (drawingLayers.get(instance.id)?.removeSelected()) event.preventDefault()
      return
    // 复制、粘贴、克隆：有可复制的、可粘贴的才拦；没有就留给浏览器（复制文字、加书签）。
    case 'chart.copyDrawing':
      if (copySelected(instance.id)) event.preventDefault()
      return
    case 'chart.pasteDrawing':
      if (pasteClipboard(instance.id)) event.preventDefault()
      return
    case 'chart.cloneDrawing':
      if (cloneDrawings(instance.id)) event.preventDefault()
      return
    // 撤销、重做：有可撤的才拦，没有就留给浏览器
    case 'chart.undo':
      if (ctx.history.undo) run(() => ctx.dispatch({ type: 'undo' }))
      return
    // 图上交易的热键（#1732 F8）：这张图在回放交易里才拦；不在时这几个字母照旧开品种搜索（同上面表没命中的兜底）
    case 'chart.trade.stopLoss':
    case 'chart.trade.takeProfit':
    case 'chart.trade.breakeven':
    case 'chart.trade.close':
    case 'chart.trade.reverse':
    case 'chart.trade.cancelAll':
    case 'chart.trade.cancelLimits':
    case 'chart.trade.cancelStops': {
      const scope = tradeScopeNow(host, ctx)
      // 没有能在图上下单的账户：字母照旧开品种搜索
      if (!scope) {
        if (/^[a-zA-Z]$/.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey)
          run(() => ctx.openDialog({ type: 'instruments', query: event.key.toUpperCase() }))
        return
      }
      if (
        action === 'chart.trade.stopLoss' ||
        action === 'chart.trade.takeProfit' ||
        action === 'chart.trade.breakeven'
      )
        return run(() => {
          if (
            !host.execution
              .positions(scope.accountId)
              .some((row) => row.instrument === scope.instrument && Number(row.qty) !== 0)
          )
            return void noteResult(
              ctx.instance.id,
              Promise.resolve({ ok: false, code: 'position', message: t`当前品种没有持仓，无法设置保护` }),
            )
          ctx.openPanelDialog('protect', { ...scope, preset: action.split('.').at(-1) })
        })
      return run(() => {
        if (action === 'chart.trade.close') return requestPositionAction(host, ctx, scope, 'close')
        if (action === 'chart.trade.reverse') return requestPositionAction(host, ctx, scope, 'reverse')
        const kind =
          action === 'chart.trade.cancelLimits' ? 'limit' : action === 'chart.trade.cancelStops' ? 'stop' : undefined
        cancelOrders(host, ctx, scope, kind ? { kind } : {})
      })
    }
    case 'chart.redo':
      if (ctx.history.redo) run(() => ctx.dispatch({ type: 'redo' }))
      return
  }
}
