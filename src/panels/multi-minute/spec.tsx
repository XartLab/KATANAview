// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Settings } from 'lucide-react'
import { groupTool } from '../kit/toolbar/common-tools'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { WatchlistPicker } from '../kit/symbol/WatchlistPicker'
import { COLUMN_CHOICES } from './multi-minute-model'
import { SectionPicker } from './SectionPicker'
import { lazyBody } from '../kit/lazy-body'

const MultiMinuteBody = lazyBody(() => import('./MultiMinuteBody'), 'MultiMinuteBody')

// 多股分时（#2236）：目录「面板 › 多股分时」。把一个自选列表或其中一个分组里的品种各画一格今日分时并排；点一格，联动组换到那只。
// 出处见 multi-minute-model.ts。列表与分组在工具条上选，不进设置窗；设置窗里只有列数。

const fields = (): FieldSpec[] => [
  // 工具条上的列表、分组选择改它们，不进设置窗（view 不在 tabs 里）。
  { key: 'list', label: t`自选列表`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  { key: 'section', label: t`分组`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  {
    key: 'columns',
    label: t`列数`,
    tab: 'display',
    type: 'enum',
    default: 'auto',
    options: COLUMN_CHOICES.map((choice) => [choice, choice === 'auto' ? t`自动` : choice] as const),
    tip: t`自动：按面板的宽高和品种数排，让每格的宽高比接近 1.5；也可以固定列数`,
  },
]

const tools = (): ToolSpec[] => [
  groupTool,
  { id: 'list', label: t`自选列表`, side: 'left', keep: true, render: (ctx) => <WatchlistPicker ctx={ctx} /> },
  { id: 'section', label: t`分组`, side: 'left', keep: true, render: (ctx) => <SectionPicker ctx={ctx} /> },
  {
    id: 'settings',
    label: t`设置`,
    side: 'right',
    render: (ctx) => (
      <PanelToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </PanelToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

// 设置项、工具名都在取的时候翻（getter），不在模块顶层定死（docs/contributing/i18n.md）。
export const multiMinuteSpec: PanelSpec = {
  kind: 'multiMinute',
  get tabs() {
    return [['display', t`显示`]] as const
  },
  get fields() {
    return fields()
  },
  get tools() {
    return tools()
  },
  Body: MultiMinuteBody,
  status: () => 'ready',
}
