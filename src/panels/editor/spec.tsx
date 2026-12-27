// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const EditorBody = lazyBody(() => import('./EditorBody'), 'EditorBody')

// 脚本编辑器：目录「面板」组（#2151 第 3 步；功能参照 TradingView Pine 编辑器：检查、加到图上、跳转定义、改名）。
// 脚本在面板设置里存（跟着工作区），设置页里不列。

const MAX_SOURCE = 32_000 // 同图层里能存的脚本长度上限（config.ts 的 MAX_SCRIPT）

const fields = (): FieldSpec[] => [
  { key: 'source', label: t`脚本`, tab: 'view', type: 'text', default: '', maxLength: MAX_SOURCE },
  // 上次加到图上的是哪一层，再改就更新它。
  { key: 'layer', label: t`图层`, tab: 'view', type: 'text', default: '', maxLength: 64 },
]

export const editorSpec: PanelSpec = {
  kind: 'editor',
  settingsTitle: msg`脚本编辑器`,
  tabs: [],
  get fields() {
    return fields()
  },
  tools: [],
  Body: EditorBody,
  status: () => 'ready',
}
