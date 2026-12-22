// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import { packsStore, type PacksState } from '../../connections/service/packs'
import { listOf, type Problem } from '../../i18n/problem'
import { isPanelKind } from '../../panels/catalog'
import { DEFAULT_SYNC, decodeWorkspaceState, WORKSPACE_VERSION, type ConsoleWorkspace } from '../model'

// 扩展包登记的看板模板（#2058，决策记录 0055、0001）：服务只查了外壳（packs/categories/boards.ts），这里把每份模板补成一个完整的工作区，
// 再过一遍工作区导入用的那套校验（decodeWorkspaceState），不过的带原因标出来、不进模板目录。模板里每个面板的 id 在新建工作区时换新（importWorkspace）。

export type PackBoard = {
  key: string
  id: string
  pack: string
  version: string | null
  builtin: boolean
  name: string
  /** 过不了校验是 null，problems 写原因（Lingui 描述符，按当前语言显示）。 */
  workspace: ConsoleWorkspace | null
  problems: readonly Problem[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function kindsIn(layout: unknown): string[] {
  const panes = isRecord(layout) && Array.isArray(layout.panes) ? layout.panes : []
  return panes.flatMap((pane) =>
    isRecord(pane) && Array.isArray(pane.widgets)
      ? pane.widgets.flatMap((widget) => (isRecord(widget) && typeof widget.kind === 'string' ? [widget.kind] : []))
      : [],
  )
}

export function checkBoard(template: unknown): { workspace: ConsoleWorkspace } | { problems: Problem[] } {
  if (!isRecord(template) || typeof template.name !== 'string' || !isRecord(template.layout))
    return { problems: [msg`模板要有 name 和 layout`] }
  const unknown = kindsIn(template.layout).filter((kind) => !isPanelKind(kind))
  if (unknown.length > 0) return { problems: [msg`没有这些面板种类：${listOf([...new Set(unknown)])}`] }
  const candidate = {
    id: 'board-template',
    name: template.name,
    market: template.market ?? 'all',
    layout: template.layout,
    pinned: template.pinned ?? [],
    sync: template.sync ?? { ...DEFAULT_SYNC },
  }
  const state = decodeWorkspaceState(
    JSON.stringify({ version: WORKSPACE_VERSION, activeWorkspaceId: candidate.id, workspaces: [candidate] }),
  )
  if (!state)
    return {
      problems: [
        msg`布局不合规：要跟导出的工作区同一个格式（panes、tree、focusedPaneId、maximizedPaneId，面板的 id、种类、设置都要合规）`,
      ],
    }
  return { workspace: state.workspaces[0]! }
}

export function buildPackBoards(state: PacksState): readonly PackBoard[] {
  if (state.status !== 'ready') return []
  const packs = new Map(state.view.packs.map((pack) => [pack.id, pack]))
  return (state.view.items.boards ?? []).map((item) => {
    const entry = packs.get(item.pack)
    const data = item.data as { template?: unknown } | null
    const checked = checkBoard(data?.template)
    const name = isRecord(data?.template) && typeof data.template.name === 'string' ? data.template.name : item.id
    return {
      key: `${item.pack}/${item.id}`,
      id: item.id,
      pack: item.pack,
      version: entry?.version ?? null,
      builtin: entry?.builtin ?? false,
      name,
      workspace: 'workspace' in checked ? checked.workspace : null,
      problems: 'problems' in checked ? checked.problems : [],
    }
  })
}

let cached: { state: PacksState; boards: readonly PackBoard[] } | null = null
export function packBoards(): readonly PackBoard[] {
  const state = packsStore.get()
  if (!cached || cached.state !== state) cached = { state, boards: buildPackBoards(state) }
  return cached.boards
}

export const usePackBoards = (): readonly PackBoard[] =>
  useSyncExternalStore(packsStore.subscribe, packBoards, packBoards)
