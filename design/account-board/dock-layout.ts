// SPDX-License-Identifier: AGPL-3.0-only
import { BTC_PERP } from '@katanaview/ledger/testing'
import { BOOK_COLORS } from '../../src/panels/kit/market/book-defaults'
import type { ConsoleController } from '../../src/workspace/store'
import type { PanelSpec } from '../../src/workspace/workspace-spec'

export function applyDockLayout(controller: ConsoleController, ws: string, symbol: string = BTC_PERP.ref) {
  const linked = (kind: PanelSpec['kind']): PanelSpec => ({ kind, symbol, group: 'A' })
  // 用户提供的 OpenMarket 截图中盘口占右侧约 29%，账户在主图下方。
  const result = controller.setWorkspaceLayout(ws, {
    layout: {
      split: 'row',
      ratio: 0.71,
      children: [
        { split: 'column', ratio: 0.72, children: [{ panels: [linked('chart')] }, { panels: [{ kind: 'accounts' }] }] },
        {
          panels: [linked('orderBook'), { ...linked('orderTicket'), title: '下单' }, { kind: 'watchlist', group: 'A' }],
        },
      ],
    },
  })
  if (!result.ok) throw new Error(result.message)
  const panels = controller.store.state.workspace.workspaces
    .find((w) => w.id === ws)!
    .layout.panes.flatMap((p) => p.widgets)
  const chart = panels.find((w) => w.kind === 'chart')!.id
  const depth = panels.find((w) => w.kind === 'orderBook')!.id
  const preset = controller.panelAction(depth, { type: 'template', op: 'preset', name: 'OpenMarket' })
  if (!preset.ok) throw new Error(preset.message)
  controller.panelAction(depth, { type: 'set', key: 'ticker', value: false })
  for (const [key, value] of Object.entries({
    timeframe: 'H1',
    background: '#0f0f0f',
    upBody: BOOK_COLORS.ask,
    downBody: BOOK_COLORS.bid,
    orderQty: Number(BTC_PERP.qtyStep),
  })) {
    controller.panelAction(chart, { type: 'set', key, value })
  }
}
