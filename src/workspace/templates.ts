// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { BUILT_IN_BOARDS } from '../analysis/board'
import type { WorkspaceSpec } from './workspace-spec'

// 工作区模板（决策记录 0001：工作区是模板，不是固定标签）：新建工作区时可以选一份，按它搭好分格、每格的面板与联动组。
// 模板就是一份工作区规格（workspace-spec.ts，跟 Agent 交整个工作区用的是同一种东西），所以搭出来的工作区跟手工搭的没有区别，随便改。
// 第一份是 A 股的「盘面总览」（#782，用户 2026-10-24：出一个 A 股的工作区；2026-11-11：A 股着急用，先做这个）。

export type WorkspaceTemplate = {
  id: string
  /** 模板的名字，也是搭出来的工作区的名字。 */
  name: () => string
  /** 一句话说这个模板里有什么，写在菜单项的提示里。 */
  description: () => string
  spec: () => WorkspaceSpec
}

// 「A 股盘面」是一整块看板（用户 2026-11-11 定：七个面板各带一套头，一屏放不了多少东西；改成一个面板里的组件网格）。
// 看板的排法在 analysis/board.ts 的 BUILT_IN_BOARDS；这里只说工作区里就放这一个面板，进联动组 A。
const board = (id: string): WorkspaceSpec => ({
  name: BUILT_IN_BOARDS.find((item) => item.id === id)?.name,
  layout: { panels: [{ kind: 'analysis', board: id, group: 'A' }] },
})

export const WORKSPACE_TEMPLATES: readonly WorkspaceTemplate[] = [
  {
    id: 'cn-overview',
    name: () => t`A 股盘面`,
    description: () => BUILT_IN_BOARDS.find((item) => item.id === 'cn-overview')?.description ?? '',
    spec: () => board('cn-overview'),
  },
]
