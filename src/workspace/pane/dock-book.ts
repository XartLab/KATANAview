// SPDX-License-Identifier: AGPL-3.0-only
import { resolveSettings } from '../../panels/kit/config'
import { domKey } from '../../panels/kit/market/book-defaults'
import { specFor } from '../../panels/registry'
import type { WorkspaceLayout } from '../model'
import type { ConsoleController } from '../store'
import { zoneFits, type DropZone } from './pane-drop'

type BookView = 'dom' | 'bookDelta'

/** 就地操作只认发起的订单簿。顶栏优先当前页签，拆出后焦点跟着视图走，按组和完整品种找到原盘口。 */
export function bookTarget(layout: WorkspaceLayout, bookId?: string) {
  const tabs = layout.panes.flatMap((pane) => pane.widgets.map((widget, index) => ({ pane, widget, index })))
  const books = tabs.filter((t) => t.widget.kind === 'orderBook')
  const focused = tabs.find((t) => t.pane.id === layout.focusedPaneId && t.index === t.pane.activeWidgetIndex)
  const current = focused?.widget
  const target =
    bookId !== undefined
      ? books.find((t) => t.widget.id === bookId)
      : (books.find((t) => t === focused) ??
        books.find(
          (t) =>
            (current?.kind === 'dom' || current?.kind === 'bookDelta') &&
            t.widget.group === current.group &&
            t.widget.symbol === current.symbol,
        ) ??
        books.find((t) => t.pane.id === layout.focusedPaneId) ??
        books.find((t) => t.index === t.pane.activeWidgetIndex) ??
        books[0])
  if (!target) return
  const { pane, widget: book, index } = target
  const source = resolveSettings(specFor('orderBook'), book.config.settings)
  function existing(kind: BookView) {
    const matches = tabs.filter(
      (t) => t.widget.kind === kind && t.widget.group === book.group && t.widget.symbol === book.symbol,
    )
    return matches.find((t) => t.pane === pane) ?? matches.find((t) => t === focused) ?? matches[0]
  }
  return { pane, book, source, index, existing }
}

export function dockBookView(
  controller: ConsoleController,
  ws: string,
  target: NonNullable<ReturnType<typeof bookTarget>>,
  kind: BookView,
  zone: DropZone,
  size: { width: number; height: number },
): boolean {
  if (!zoneFits(zone, size)) return false
  const { pane, book, source, index } = target
  const existing = target.existing(kind)
  if (existing) {
    if (zone === 'center' && existing.pane === pane) {
      controller.selectWidgetTab(ws, pane.id, existing.index)
      return true
    }
    if (!controller.movePanel(existing.widget.id, pane.id, zone, { size }).ok) return false
  } else {
    if (source.extraVenues) return false
    // 与 book-views.ts 的组合规则一致，沿用共享价轴、数量单位与聚合档位。
    const settings = Object.fromEntries(
      specFor(kind)
        .fields.filter((f) => !f.pref)
        .map(({ key }) => [key, source[kind === 'dom' ? domKey(key) : key]])
        .filter(([, value]) => value !== undefined),
    )
    // 顶栏可能选中隐藏的盘口。新面板从活动页签继承联动，失败时还原页签和焦点。
    const focus = controller.store.state.workspace.workspaces.find((w) => w.id === ws)?.layout.focusedPaneId
    if (pane.activeWidgetIndex !== index) controller.selectWidgetTab(ws, pane.id, index)
    const id = controller.dropNewWidget(ws, pane.id, zone, kind, settings, { size })
    if (!id) {
      if (pane.activeWidgetIndex !== index) {
        controller.selectWidgetTab(ws, pane.id, pane.activeWidgetIndex)
        if (focus) controller.focusPane(ws, focus)
      }
      return false
    }
    if (!book.group && book.symbol) controller.panelAction(id, { type: 'symbol', symbol: book.symbol })
  }
  if (source.view === (kind === 'dom' ? 'dom' : 'delta'))
    controller.panelAction(book.id, { type: 'set', key: 'view', value: 'book' })
  return true
}
