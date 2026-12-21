// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Plus } from 'lucide-react'
import { groupTool, symbolTool } from '../kit/toolbar/common-tools'
import { anyOf } from '../kit/attention'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { textOf } from '../../i18n/text'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { LOG_KINDS, LOG_RANGES, STATUS_FILTERS, isLogRange, newAlert } from './alerts-view'
import { lazyBody } from '../kit/lazy-body'

const AlertsBody = lazyBody(() => import('./AlertsBody'), 'AlertsBody')

// 告警：目录里的「告警」（OpenMarket Terminal › Alerts）。OpenMarket 的指南没写告警面板的列和状态，照 TradingView 的告警管理补上
// （#40）：一行一条告警，四种状态（生效、已触发、已停止、已过期），停止、恢复、编辑、删除，双击编辑；另一页是触发记录。
// 告警跟账户走（kit/alerts.ts），面板只记按什么状态筛。品种与联动组照别的面板：点一行在联动的图上打开那个品种，
// 「新建」在这个面板的品种上建。

const fields: FieldSpec[] = [
  // 在工具条上改，不进设置窗（view 不在 tabs 里），跟着面板存。
  { key: 'status', label: msg`状态`, tab: 'view', type: 'enum', default: 'all', options: STATUS_FILTERS },
  // 触发记录页上的三个筛选，跟状态一样只在页上改。
  { key: 'logKind', label: msg`条件类型`, tab: 'view', type: 'enum', default: 'all', options: LOG_KINDS },
  {
    key: 'logSymbol',
    label: msg`品种`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    options: [['all', msg`全部品种`]],
    accepts: (value) => value.length > 0 && value.length <= 32,
  },
  {
    key: 'logRange',
    label: msg`时间`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    options: LOG_RANGES,
    accepts: isLogRange,
  },
]

const statusLabel = (ctx: PanelContext) =>
  textOf(STATUS_FILTERS.find(([id]) => id === ctx.settings.status)?.[1] ?? msg`全部`)
const statusEntries = (ctx: PanelContext): MenuEntry[] =>
  STATUS_FILTERS.map(([id, label]): MenuEntry => ({
    type: 'item',
    label: textOf(label),
    checked: ctx.settings.status === id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'status', value: id }),
  }))

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'status',
    label: msg`状态`,
    side: 'left',
    render: (ctx) => {
      const status = statusLabel(ctx)
      return (
        <DropdownTool
          className={`kc-tool-text${ctx.settings.status !== 'all' ? ' is-on' : ''}`}
          title={t({ message: `状态：${status}`, context: 'tooltip' })}
          label={
            <>
              {status}
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={statusEntries(ctx)}
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`状态`, entries: statusEntries(ctx) }),
  },
  {
    id: 'add',
    label: msg`新建提醒`,
    side: 'right',
    render: (ctx) => (
      <ToolButton
        label={t`新建提醒`}
        title={
          ctx.instance.symbol
            ? t({ message: `在 ${ctx.instance.symbol} 上新建提醒`, context: 'tooltip' })
            : t({ message: '先选品种，再新建提醒', context: 'tooltip' })
        }
        onClick={() => newAlert(ctx)}
      >
        <Plus />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`新建提醒…`, onSelect: () => newAlert(ctx) }),
  },
]

export const alertsSpec: PanelSpec = {
  kind: 'alerts',
  tabs: [],
  fields,
  tools,
  Body: AlertsBody,
  // 告警不要连接也能看能改，判断才要连接。
  status: () => 'ready',
  // 告警面板列着所有告警：哪个品种的触发都算它的。
  attention: anyOf('alert'),
}
