// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const EditorBody = lazyBody(() => import('./EditorBody'), 'EditorBody')

// 脚本编辑器：目录「面板」组（#2151 第 3 步；功能参照 TradingView Pine 编辑器：检查、加到图上、跳转定义、改名）。
// 新稿存进我的脚本。旧面板里的 source 由编辑器首次打开时迁移。

const MAX_SOURCE = 32_000 // 同图层里能存的脚本长度上限（config.ts 的 MAX_SCRIPT）

const fields = (): FieldSpec[] => [
  { key: 'file', label: t`我的脚本`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  { key: 'chart', label: t`图表`, tab: 'view', type: 'text', default: '', maxLength: 128 },
  { key: 'source', label: t`脚本`, tab: 'view', type: 'text', default: '', maxLength: MAX_SOURCE },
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
