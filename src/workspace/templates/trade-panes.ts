// SPDX-License-Identifier: AGPL-3.0-only
import type { WorkspaceLayout, WorkspacePane } from '../model'
import { splitLeaves, type SplitNode } from '../pane/split-tree'
import { tradingDeskTree } from './templates'

const marketTab = ({ kind }: WorkspacePane['widgets'][number]) => kind === 'watchlist' || kind === 'orderBook'

/** #3120 只收主图路径上左右分割出的整栏。上下分格、另一张图和账户都留在原处。 */
export function tradeSides({ tree, panes }: WorkspaceLayout) {
  const chart = panes.find((pane) => pane.widgets.some((w) => w.kind === 'chart'))?.id
  const foldable = new Set(
    panes.filter((p) => !p.widgets.some((w) => w.kind === 'chart' || w.kind === 'accounts')).map((p) => p.id),
  )
  const left: string[] = []
  const right: string[] = []
  const visit = (node: SplitNode) => {
    if (!chart || node.kind === 'pane') return
    const [first, second] = node.children
    const inFirst = splitLeaves(first).includes(chart)
    if (node.axis === 'row') {
      const ids = splitLeaves(inFirst ? second : first)
      const side = inFirst ? right : left
      if (ids.every((id) => foldable.has(id))) side.push(...ids)
    }
    visit(inFirst ? first : second)
  }
  visit(tree)
  return { chart, left, right }
}

export type TradeFolds = Record<'left' | 'right', { ids: string[]; restore: string | null } | null>

/** 切到收起的格子（如图表打开票据）或重排后，撤销对应的收起，避免下次换焦点又藏起来。 */
export function visibleFolds(folds: TradeFolds, sides: ReturnType<typeof tradeSides>, focus: string): TradeFolds {
  const keep = (side: keyof TradeFolds) => {
    const fold = folds[side]
    const ids = sides[side]
    if (!fold || ids.includes(focus) || ids.length !== fold.ids.length) return null
    return ids.every((id, i) => id === fold.ids[i]) ? fold : null
  }
  const left = keep('left')
  const right = keep('right')
  return left === folds.left && right === folds.right ? folds : { left, right }
}

/** #3033 只允许拆出主图旁已有的两个页签。任意拼装、重复面板或其它分格不自动重排。 */
export function foldedMarket(layout: WorkspaceLayout) {
  if (layout.panes.length !== 3 || layout.maximizedPaneId !== null) return null
  const chart = layout.panes.find((pane) => pane.widgets.some((w) => w.kind === 'chart'))
  const account = layout.panes.find((pane) => pane.widgets.length === 1 && pane.widgets[0].kind === 'accounts')
  const ticket = layout.panes.find((pane) => pane.widgets.length === 1 && pane.widgets[0].kind === 'orderTicket')
  if (!chart || !account || !ticket) return null
  const market = chart.widgets.filter(marketTab)
  if (market.length !== 2 || market[0].kind === market[1].kind) return null
  return { chart, account, ticket, market }
}

export function unfoldMarket(layout: WorkspaceLayout, id: string): WorkspaceLayout {
  const source = foldedMarket(layout)
  if (!source || layout.panes.some((pane) => pane.id === id)) return layout
  const { chart, account, ticket, market } = source
  const active = chart.widgets[chart.activeWidgetIndex]
  const widgets = chart.widgets.filter((widget) => !marketTab(widget))
  const main = {
    ...chart,
    widgets,
    activeWidgetIndex: widgets.includes(active)
      ? widgets.indexOf(active)
      : widgets.findIndex((w) => w.kind === 'chart'),
  }
  const side = { id, widgets: market, activeWidgetIndex: Math.max(0, market.indexOf(active)) }
  return {
    ...layout,
    panes: [side, main, ticket, account],
    tree: tradingDeskTree([id, main.id, ticket.id, account.id]),
    focusedPaneId: layout.focusedPaneId === main.id && market.includes(active) ? id : layout.focusedPaneId,
  }
}

/** 只有两格仍在主图左侧相邻时显示收折入口，不猜测拖拽后的位置。 */
export function marketPair(layout: WorkspaceLayout) {
  const { tree } = layout
  if (layout.maximizedPaneId !== null || tree.kind !== 'split' || tree.axis !== 'column') return null
  const top = tree.children[0]
  if (top.kind !== 'split' || top.axis !== 'row') return null
  const pair = top.children[0]
  if (pair.kind !== 'split' || pair.axis !== 'row') return null
  const [first, second] = pair.children
  if (first.kind !== 'pane' || second.kind !== 'pane') return null
  const side = layout.panes.find((pane) => pane.id === first.instanceId)
  const main = layout.panes.find((pane) => pane.id === second.instanceId)
  return side && main && side.widgets.every(marketTab) && main.widgets.some((w) => w.kind === 'chart')
    ? { side: side.id, chart: main.id }
    : null
}
