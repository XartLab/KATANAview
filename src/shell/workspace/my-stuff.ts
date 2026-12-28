// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { parseScript } from '../../analysis/script/definition'
import type { SavedScript } from '../../analysis/script/library'
import { MARKET_SCOPES } from '../../panels/catalog'
import { exportTemplate } from '../../panels/kit/settings/templates'
import type { ActionResult, TemplateBook } from '../../panels/kit/types'
import { specFor } from '../../panels/registry'
import type { ConsoleWorkspace } from '../../workspace/model'
import { workspaceName } from '../../panels/kit/workspace-name'
import type { ConsoleController } from '../../workspace/store'

// 「我的」（#724）：用户（和 Agent）做过的东西的固定的家。照 OpenMarket 指标库的 My scripts 筛选与工作区管理器：
// 一个标签一种东西，每个标签一张表（名字、类型；现有存储没记来源与改动时间，这两列等存储记了再加，#155 不放空列）。这里只把现有存储（个人偏好里的我的脚本、图表的模板簿、
// 工作区存档）读成表的行，不另存一份；修改都经各自现有的唯一入口（见 MyStuff.tsx）。纯函数。

/**
 * 标签的先后。#445 的「我的工具」落地后在这里加一项 'tools'（再在 myStuffRows 与 MyStuff.tsx 的行操作里各接一处）。
 */
export const MY_STUFF_TABS = [
  ['scripts', msg`脚本`],
  ['templates', msg`图表模板`],
  ['workspaces', msg`工作区`],
] as const satisfies readonly (readonly [string, MessageDescriptor])[]

export type MyStuffTab = (typeof MY_STUFF_TABS)[number][0]

export type MyStuffRow = {
  /** 存储里认它的键：脚本与工作区是 id，图表模板是名字（模板簿按名字存）。 */
  key: string
  name: string
  type: MessageDescriptor | string
  /** 工作区：是不是现在看着的这个。 */
  current: boolean
}

export type MyStuffSources = {
  scripts: readonly SavedScript[]
  /** 图表这类面板的模板簿（没存过模板是 undefined）。 */
  chartTemplates: TemplateBook | undefined
  workspaces: readonly ConsoleWorkspace[]
  workspaceId: string
}

const byName = (a: string, b: string) => a.localeCompare(b, 'zh-CN')

export function myStuffRows(tab: MyStuffTab, sources: MyStuffSources): MyStuffRow[] {
  switch (tab) {
    case 'scripts':
      return sources.scripts.map((saved) => {
        if (saved.language === 'pine') return { key: saved.id, name: saved.name, type: msg`Pine 脚本`, current: false }
        const check = parseScript(saved.script)
        return {
          key: saved.id,
          name: saved.name,
          type: !check.ok ? msg`定义不合规` : check.definition.overlay ? msg`指标 · 叠主图` : msg`指标 · 副图`,
          current: false,
        }
      })
    case 'templates': {
      const book = sources.chartTemplates
      if (!book) return []
      return Object.keys(book.items)
        .sort(byName)
        .map((name) => ({
          key: name,
          name,
          type: book.defaultName === name ? msg`图表 · 新建默认` : msg`图表`,
          current: false,
        }))
    }
    case 'workspaces':
      return sources.workspaces.map((workspace) => ({
        key: workspace.id,
        name: workspaceName(workspace),
        type: MARKET_SCOPES.find((scope) => scope.id === workspace.market)?.name ?? workspace.market,
        current: workspace.id === sources.workspaceId,
      }))
  }
}

/**
 * 「当前的图」：脚本加到它上面、模板套到它上面。当前工作区里聚焦的格子正显示着图表就是它；不然是哪个格子正显示着的图表；
 * 再不然是工作区里的任何一张图。没有图是 null。
 */
export function currentChartId(workspace: ConsoleWorkspace | undefined): string | null {
  if (!workspace) return null
  const panes = workspace.layout.panes
  const shown = (pane: (typeof panes)[number]) => pane.widgets[pane.activeWidgetIndex]
  const focused = panes.find((pane) => pane.id === workspace.layout.focusedPaneId)
  const candidates = [
    ...(focused ? [shown(focused)] : []),
    ...panes.map(shown),
    ...panes.flatMap((pane) => pane.widgets),
  ]
  return candidates.find((widget) => widget?.kind === 'chart')?.id ?? null
}

/**
 * 删一个图表模板，经 chartId 那张图的 panelAction（模板簿只能经一张图改）。删模板会把所有引用它的图的 config.template 清空，
 * 所以先记下这些图；撤销时经 template 的 import 把模板原样放回（原来是新建默认的再设回默认），再经 link 把这些图接回去。
 * 删了以后又有别的模板改成了这个名字：import 会把它放成「名字 (2)」，默认与引用就对不上了，所以这时不放回，说清原因。
 */
export function deleteChartTemplate(
  app: Pick<ConsoleController, 'store' | 'panelAction'>,
  chartId: string,
  name: string,
): { ok: true; undo: () => ActionResult } | { ok: false; message: string } {
  const book = app.store.state.templates.chart
  const json = book ? exportTemplate(specFor('chart'), book, name) : null
  if (!book || !json) return { ok: false, message: t`没有这个模板` }
  const wasDefault = book.defaultName === name
  const linked = app.store.state.workspace.workspaces
    .flatMap((workspace) => workspace.layout.panes.flatMap((pane) => pane.widgets))
    .filter((widget) => widget.kind === 'chart' && widget.config.template === name)
    .map((widget) => widget.id)
  const removed = app.panelAction(chartId, { type: 'template', op: 'delete', name })
  if (!removed.ok) return removed
  return {
    ok: true,
    undo: () => {
      if (app.store.state.templates.chart?.items[name])
        return { ok: false, message: t`放不回去：已经有一个叫「${name}」的模板，先把它改个名` }
      const back = app.panelAction(chartId, { type: 'template', op: 'import', json })
      if (!back.ok) return back
      if (wasDefault) app.panelAction(chartId, { type: 'template', op: 'default', name })
      for (const id of linked) app.panelAction(id, { type: 'template', op: 'link', name })
      return back
    },
  }
}

/**
 * 「我的」里删一个工作区（#724）。删的不是正在看的这个就直接删（别的窗口开着它时 removeWorkspace 不删）。
 * 删的是正在看的这个：先在本窗口切到另一个工作区再删，不然路由还指着已经没了的工作区，顶栏连同开着的「我的」和它的「撤销」会被换掉。
 * 切过去的那个要本窗口拿得到锁（决策记录 0028）：先挑它旁边那个（跟 closeWorkspace 挑的同一个），别的窗口开着就往后挑；
 * 先 claimWorkspace 拿到锁、设成当前，再 go 改路由（路由再拿一次锁时已经是自己的），最后才删。一个都拿不到就不删。
 */
export async function removeWorkspaceFromMine(
  app: Pick<ConsoleController, 'store' | 'locks' | 'claimWorkspace' | 'removeWorkspace'>,
  id: string,
  currentId: string,
  go: (id: string) => Promise<void>,
): Promise<ActionResult> {
  const workspaces = app.store.state.workspace.workspaces
  const inUse = t`没删：这个工作区正在另一个窗口里打开，先在那个窗口里关掉它`
  if (workspaces.length < 2) return { ok: false, message: t`至少要留一个工作区` }
  await app.locks.refresh()
  if (app.locks.elsewhere().has(id)) return { ok: false, message: inUse }
  if (id === currentId) {
    const index = workspaces.findIndex((item) => item.id === id)
    const rest = workspaces.filter((item) => item.id !== id)
    const first = Math.min(Math.max(index, 0), rest.length - 1)
    const order = [...rest.slice(first), ...rest.slice(0, first)]
    let target: string | null = null
    for (const candidate of order) {
      if (app.locks.elsewhere().has(candidate.id)) continue
      if (await app.claimWorkspace(candidate.id)) {
        target = candidate.id
        break
      }
    }
    if (!target) return { ok: false, message: t`没删：别的工作区都在另一个窗口里打开，这个窗口切不过去` }
    await go(target)
  }
  return app.removeWorkspace(id) === null ? { ok: false, message: inUse } : { ok: true }
}
