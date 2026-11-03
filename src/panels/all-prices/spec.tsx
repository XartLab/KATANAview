// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { LayoutGrid, Settings } from 'lucide-react'
import { groupTool, symbolTool } from '../kit/common-tools'
import { GroupingTool } from '../kit/GroupingTool'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table-appearance'
import { templateEntries } from '../kit/TemplatesDialog'
import { textOf } from '../../i18n/text'
import type { ColumnSpec, FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { AllPricesBody } from './AllPricesBody'
import { PERIODS } from './all-prices-model'

// 所有价格：目录里的「所有价格」（ATAS All Prices，2026-10-08 读自 help.atas.net 与 atas.net/blog/all-prices-module）。
// 照 ATAS：六列（价格、成交量、笔数、Bid、Ask、Delta）、时段（当前与上一个日、周、月，自定义起止）、Price Scale（我们叫价位合并，
// 跟市场深度、热力图用同一个档位下拉）、点列头排序、三种高亮、右键菜单（导出 CSV、重置、复制面板、换品种、设置）。
// 外观设置是表格面板共用的那一套（kit/table-appearance.ts，#34 决定 2）。OpenMarket 没有这个面板，表格的样子照我们的磁带。

const fields: FieldSpec[] = [
  {
    key: 'period',
    label: msg`时段`,
    tab: 'data',
    type: 'enum',
    default: 'today',
    options: PERIODS,
    tip: msg({
      message: '日界跟 K 线的日线一样（UTC 0 点，读数按显示时区写）；包含现在的时段，新成交实时加进来',
      context: 'tooltip',
    }),
  },
  {
    key: 'customStart',
    label: msg`自定义：起`,
    tab: 'data',
    type: 'text',
    default: '',
    maxLength: 16,
    placeholder: '2026-10-08 00:00',
    tip: msg({ message: '按显示时区（菜单 › 设置 › 时区）写成 2026-10-08 或 2026-10-08 13:05', context: 'tooltip' }),
  },
  {
    key: 'customEnd',
    label: msg`自定义：止`,
    tab: 'data',
    type: 'text',
    default: '',
    maxLength: 16,
    placeholder: msg`留空 = 到现在`,
    tip: msg({ message: '按显示时区，这一刻不含；留空是到现在，新成交实时加进来', context: 'tooltip' }),
  },
  {
    key: 'grouping',
    label: msg`价位合并`,
    tab: 'data',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message:
        'ATAS 叫 Price Scale：几个最小变动价位并成一档；自动（最小值）= 按价格选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
      context: 'tooltip',
    }),
  },
  ...tableColorFields,
  ...tableTextFields,
  ...tableNumberFields,
  // 排序点列头改，不进设置窗（view 不在 tabs 里），但跟着模板存。
  {
    key: 'sort',
    label: msg`排序`,
    tab: 'view',
    type: 'enum',
    default: 'price',
    options: [
      ['price', msg`价格`],
      ['volume', msg`成交量`],
      ['trades', msg`笔数`],
      ['bid', 'Bid'],
      ['ask', 'Ask'],
      ['delta', 'Delta'],
    ],
  },
  { key: 'sortDescending', label: msg`从大到小`, tab: 'view', type: 'bool', default: true },
]

const columns: ColumnSpec[] = [
  { id: 'price', label: msg`价格`, width: 100, fixed: true },
  { id: 'volume', label: msg`成交量`, width: 100 },
  { id: 'trades', label: msg`笔数`, width: 80 },
  { id: 'bid', label: 'Bid', width: 90 },
  { id: 'ask', label: 'Ask', width: 90 },
  { id: 'delta', label: 'Delta', width: 90 },
]

const periodLabel = (ctx: PanelContext) => textOf(PERIODS.find(([id]) => id === ctx.settings.period)?.[1] ?? msg`今天`)
const periodEntries = (ctx: PanelContext): MenuEntry[] => [
  ...PERIODS.filter(([id]) => id !== 'custom').map(([id, label]): MenuEntry => ({
    type: 'item',
    label: textOf(label),
    checked: ctx.settings.period === id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'period', value: id }),
  })),
  { type: 'separator' },
  {
    type: 'item',
    label: t`自定义…`,
    checked: ctx.settings.period === 'custom',
    onSelect: () => {
      ctx.dispatch({ type: 'set', key: 'period', value: 'custom' })
      ctx.openSettings('data')
    },
  },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'period',
    label: msg`时段`,
    side: 'left',
    render: (ctx) => {
      const period = periodLabel(ctx)
      return (
        <DropdownTool
          title={t({ message: `时段：${period}`, context: 'tooltip' })}
          label={
            <>
              {period}
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          entries={periodEntries(ctx)}
          className="kc-tool-text"
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`时段`, entries: periodEntries(ctx) }),
  },
  {
    id: 'grouping',
    label: msg`价位合并`,
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`价位合并…`, onSelect: () => ctx.openSettings('data') }),
  },
  {
    id: 'templates',
    label: msg`模板`,
    side: 'right',
    render: (ctx) => {
      const name = ctx.instance.config.template ?? t`未命名`
      return (
        <DropdownTool
          label={
            <>
              <LayoutGrid />
              <span className="kc-caret" aria-hidden="true">
                ▾
              </span>
            </>
          }
          title={t({ message: `模板：${name}`, context: 'tooltip' })}
          entries={templateEntries(ctx)}
        />
      )
    },
    menu: (ctx) => ({ type: 'submenu', label: t`模板`, entries: templateEntries(ctx) }),
  },
  {
    id: 'settings',
    label: msg`设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const allPricesSpec: PanelSpec = {
  kind: 'allPrices',
  // 照 ATAS：先时段与 Price Scale，再外观。
  tabs: [
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.tabs 的名字还是 string（各面板规格一起搬迁时改成描述符）
    ['data', '时段与档位'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['colors', '配色'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['text', '文字'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
    ['numbers', '数字格式'],
  ],
  fields,
  columns,
  tools,
  Body: AllPricesBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
