// SPDX-License-Identifier: AGPL-3.0-only
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import { createServiceLink } from '../../src/connections/service/service-link'
import { newConnection } from '../../src/connections/connect/connection'
import { createExecutionClient } from '../../src/execution/client'
import { BOOK_COLORS } from '../../src/panels/kit/market/book-defaults'
import {
  emptyWorkspaceState,
  isolatePane,
  serializeWorkspaceState,
  splitPane,
  WORKSPACE_STORAGE_KEY,
} from '../../src/workspace/model'
import { createConsoleController } from '../../src/workspace/store'
import { boardExecution } from './board-execution'
import { loadDock } from './dock-memory'
import { applyDockLayout } from './dock-layout'
import { createBook } from './book'

export type JourneySession = Awaited<ReturnType<typeof openJourney>>

// 一张画板共用一个控制器，票据、图上草稿、仓位和复盘见到的是同一份内存台账。
export async function openJourney(dock = false) {
  const saved = dock ? loadDock() : null
  const initial = emptyWorkspaceState()
  const ws = initial.activeWorkspaceId
  const panes = { chart: 'p1', orderTicket: 'p2', accounts: 'p3', orderBook: 'p4' } as const
  const state = Object.values(panes)
    .slice(1)
    .reduce(
      (layout, pane) => splitPane(layout, ws, panes.chart, 'right', pane),
      isolatePane(initial, ws, panes.chart, true),
    )
  const memory = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(saved ?? state)]])
  const quantities = new Map<string, string>()
  const quantity = {
    rememberedQty: (symbol: string) => quantities.get(symbol) ?? null,
    rememberQty: (symbol: string, value: string) => void quantities.set(symbol, value),
  }
  const book = await createBook('journey')
  // 同现有交易白板，基础客户端的链路从不打开。所有交易只走本页的模拟网关。
  const isolated = createExecutionClient({ ledger: book.ledger, link: createServiceLink({ lazy: true }).link })
  const execution = boardExecution(book, isolated, true)
  const controller = createConsoleController(
    {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
    },
    book.ledger,
    execution,
  )
  const dispose = () => {
    controller.dispose()
    execution.dispose()
    book.gateway.dispose()
    book.ledger.close()
  }
  try {
    controller.receiveConnections([{ ...newConnection({ id: 'binance', provider: 'binance' }), on: true }])
    controller.watchlistAction({
      type: 'add',
      list: controller.store.state.prefs.watchlists[0].id,
      symbols: [BTC_PERP.ref, ETH_PERP.ref],
    })
    if (dock) {
      if (!saved) applyDockLayout(controller, ws)
      const chart =
        controller.store.state.workspace.workspaces
          .find((w) => w.id === ws)!
          .layout.panes.flatMap((p) => p.widgets)
          .find((w) => w.kind === 'chart')?.id ?? ''
      const select = (symbol: string) => controller.panelAction(chart, { type: 'symbol', symbol })
      return { ws, panes, controller, book, chart, quantity, select, dispose }
    }
    function attach(kind: keyof typeof panes) {
      const widget = controller.addWidget(
        ws,
        panes[kind],
        kind,
        kind === 'chart'
          ? { timeframe: 'H1', background: '#0f0f0f', upBody: BOOK_COLORS.ask, downBody: BOOK_COLORS.bid }
          : {},
      )
      if (!widget) throw new Error('无法载入交易面板 ' + kind)
      const linked = controller.panelAction(widget, { type: 'group', group: 'A' })
      if (!linked.ok) throw new Error(linked.message)
      return widget
    }
    const chart = attach('chart')
    attach('orderTicket')
    attach('accounts')
    const depth = attach('orderBook')
    const preset = controller.panelAction(depth, { type: 'template', op: 'preset', name: 'OpenMarket' })
    if (!preset.ok) throw new Error(preset.message)
    controller.panelAction(depth, { type: 'set', key: 'ticker', value: false })
    controller.panelAction(chart, { type: 'set', key: 'orderQty', value: Number(BTC_PERP.qtyStep) })
    const select = (symbol: string) => controller.panelAction(chart, { type: 'symbol', symbol })
    const first = select(BTC_PERP.ref)
    if (!first.ok) throw new Error(first.message)
    return { ws, panes, controller, book, chart, quantity, select, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
