// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { List } from 'lucide-react'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const HelpBody = lazyBody(() => import('./HelpBody'), 'HelpBody')

// 帮助（#1462）：目录「工具」组的「帮助」，菜单 › 帮助 › 快速上手 / 帮助文档打开它。只读：看的是随应用打包的用户文档（docs/user/）。
// 设计：面板不是对话框，因为看帮助通常一边看一边操作（VS Code 的 Get Started 也开在编辑器标签页里，2026-10-30 按其文档核对）；
// 工作区里已有帮助面板就复用它（controller.openHelp），不开第二个。状态只有 doc、anchor 两项，不在设置页里出现。

const fields = (): FieldSpec[] => [
  { key: 'doc', label: t`文档`, tab: 'view', type: 'text', default: '', maxLength: 64, noHistory: true },
  { key: 'anchor', label: t`章节`, tab: 'view', type: 'text', default: '', maxLength: 200, noHistory: true },
]

const tools = (): ToolSpec[] => [
  {
    id: 'directory',
    label: t`目录`,
    side: 'left',
    keep: true,
    render: (ctx) => (
      <PanelToolButton
        label={t`目录`}
        pressed={ctx.settings.doc === ''}
        onClick={() => {
          ctx.dispatch({ type: 'set', key: 'anchor', value: '' })
          ctx.dispatch({ type: 'set', key: 'doc', value: '' })
        }}
      >
        <List />
      </PanelToolButton>
    ),
  },
]

export const helpSpec: PanelSpec = {
  kind: 'help',
  tabs: [],
  get fields() {
    return fields()
  },
  get tools() {
    return tools()
  },
  Body: HelpBody,
  status: () => 'ready',
}
