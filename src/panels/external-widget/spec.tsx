// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Settings } from 'lucide-react'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, PanelSpec, ToolSpec } from '../kit/types'
import { DEFAULT_TV_SYMBOL, DEFAULT_WIDGET, WIDGET_IDS, widgetName } from './external-widget-model'
import { lazyBody } from '../kit/lazy-body'

const ExternalWidgetBody = lazyBody(() => import('./ExternalWidgetBody'), 'ExternalWidgetBody')

// 外部小组件（#727，决策记录 0040）：目录第一段 ATAS「网页」那一格。设置里选一个 TradingView 小组件，只做参考。
// 没有联动组工具：它不跟别的面板联动，也不读面板的品种；品种类小组件用自己的 TradingView 代码。

const fields = (): FieldSpec[] => [
  {
    key: 'widget',
    label: t`小组件`,
    tab: 'display',
    type: 'enum',
    default: DEFAULT_WIDGET,
    options: WIDGET_IDS.map((id) => [id, widgetName(id)] as const),
    hint: t`数据来自 TradingView，只做参考`,
  },
  {
    key: 'tvSymbol',
    label: t`TradingView 代码`,
    tab: 'display',
    type: 'text',
    default: DEFAULT_TV_SYMBOL,
    maxLength: 64,
    placeholder: DEFAULT_TV_SYMBOL,
    hint: t`高级图表、品种走势、品种信息、公司简介、基本面、技术分析，写法是「交易所：代码」`,
  },
]

const tools = (): ToolSpec[] => [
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
export const externalWidgetSpec: PanelSpec = {
  kind: 'web',
  get tabs() {
    return [['display', t`显示`]] as const
  },
  get fields() {
    return fields()
  },
  get tools() {
    return tools()
  },
  Body: ExternalWidgetBody,
  status: () => 'ready',
}
