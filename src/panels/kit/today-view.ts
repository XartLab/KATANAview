// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { createContext } from 'react'
import type { FieldSpec, ToolSpec, PanelContext } from './types'
import type { PanelHost } from './host'
export const todayField: FieldSpec = {
  type: 'bool',
  key: 'todayView',
  tab: 'today',
  label: msg`今天的只读视图`,
  default: false,
}
export function regularTools(tools: ToolSpec[]): ToolSpec[] {
  return tools.map((tool) =>
    tool.id === 'group'
      ? tool
      : { ...tool, available: (ctx) => !ctx.settings.todayView && (tool.available?.(ctx) ?? true) },
  )
}
/** 点一条跳到哪：待确认没有面板（是顶栏的入口），打开它的对话框；其余是面板的种类（当前工作区里有就切过去，没有就加）。 */
export type HandoverTarget = { kind: 'pending' } | { kind: 'panel'; panel: 'inbox' | 'runCenter' | 'accounts' }

export type HandoverRow = { id: string; text: string; detail: string | null }

export type HandoverGroup = {
  id: 'pending' | 'inbox' | 'runs' | 'account' | 'checks'
  title: string
  /** 标题右边的读数，如「2 条」「5 条未读」。 */
  count: string | null
  /** 这一类没读到时写的原因（「读不到（……）」）；读到了是 null，rows 里才是内容。 */
  unknown: string | null
  /** 这一类有要人处理的事。只有它算「有事」；运行中的个数、账户的盈亏只是陪衬，不单独把人拦在开屏页上。 */
  needsYou: boolean
  rows: HandoverRow[]
  /** 列不下、没写出来的有几条。 */
  more: number
  target: HandoverTarget
}

export type Handover = {
  groups: HandoverGroup[]
  /** 有要人处理的事（只数读到了的）。 */
  hasNews: boolean
  /** 待确认、收件箱、策略运行三类都读到了；有一类没读到就不能当成「没事」。账户只是陪衬，读不到不影响。 */
  allKnown: boolean
}
export type TodayTask = {
  id: string
  text: string
  detail: string
  action: string
  target: 'connections' | 'accounts' | 'inbox' | 'riskManager' | 'pending' | 'runCenter'
  connection?: string
  recovered?: boolean
}
export function openTodayTask(row: TodayTask, ctx: PanelContext, openPending: () => void, host: PanelHost) {
  if (row.target === 'connections') ctx.openDialog({ type: 'connections', connection: row.connection })
  else if (row.target === 'pending') openPending()
  else host.showPanel(row.target)
}
export type JournalTarget = { account?: string; instrument?: string; focus?: string }

/** 打开交易日志并翻到指定那一页；给了 target 时同时按账户、品种或具体成交定位并清掉旧筛选。 */
export function openJournal(
  host: Pick<PanelHost, 'showPanel' | 'panelAction'>,
  page: 'executions' | 'trips',
  target?: JournalTarget,
) {
  const shown = host.showPanel('journal')
  if (!shown.ok || !shown.id) return
  if (!target) {
    host.panelAction(shown.id, { type: 'set', key: 'page', value: page })
    return
  }
  const settings: [string, string][] = [
    ['page', page],
    ['account', target.account ?? ''],
    ['source', ''],
    ['period', 'all'],
    ['from', ''],
    ['to', ''],
    ['instrument', target.instrument ?? ''],
    ['playbook', ''],
    ['fills', 'all'],
    ['trip', ''],
    ['focus', target.focus ?? ''],
  ]
  for (const [key, value] of settings) {
    const result = host.panelAction(shown.id, { type: 'set', key, value })
    if (!result.ok) return
  }
}
export const TodayTasksContext = createContext<{
  items: TodayTask[]
  handover: Handover
  ready: boolean
  connected: boolean
  openPending: () => void
} | null>(null)
