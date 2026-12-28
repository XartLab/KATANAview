// SPDX-License-Identifier: AGPL-3.0-only
import { BOOK_COLORS } from '../kit/market/book-defaults'
import { msg, t } from '@lingui/core/macro'
import { AlignCenter, LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/toolbar/common-tools'
import { GroupingTool } from '../kit/toolbar/GroupingTool'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import { textOf } from '../../i18n/text'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { bookDeltaViews } from './BookDeltaBody'
import { PERIODS } from './book-delta-model'
import { lazyBody } from '../kit/lazy-body'

const BookDeltaBody = lazyBody(() => import('./BookDeltaBody'), 'BookDeltaBody')

// 订单簿 Delta：功能照 OpenMarket 的 Order Book Delta（2026-10-08 读自其用户指南与演示视频）：
// 时段（5 分钟 / 1 小时 / 4 小时 / 12 小时 / 1 天）、单位（币或美元）、价位合并、上下滚动与「回到中间」、点价位看直方图、品种与 Link。
// 工具条的样子跟我们的市场深度一样（同样照 OpenMarket），多一个时段下拉。

const UNITS = [
  ['usd', '$'],
  ['base', msg`币`],
] as const

const fields: FieldSpec[] = [
  {
    key: 'deltaScope',
    label: msg`比较范围`,
    tab: 'display',
    type: 'enum',
    default: 'shared',
    options: [
      ['shared', msg`两次都有挂单的价位`],
      ['range', msg`共同覆盖范围内的全部价位`],
    ],
    tip: msg({ message: '前者只看留存档位的变化，后者也统计新出现和完全消失的挂单。', context: 'tooltip' }),
  },
  // #2983，2026-12-22 对照 OpenMarket。共用颜色设置的空值沿用 KATANA 主题涨跌色。
  { key: 'deltaUpColor', label: msg`新增颜色`, tab: 'display', type: 'color', default: BOOK_COLORS.bid },
  { key: 'deltaDownColor', label: msg`减少颜色`, tab: 'display', type: 'color', default: BOOK_COLORS.ask },
  {
    key: 'period',
    label: msg`时段`,
    tab: 'display',
    type: 'enum',
    default: '1h',
    options: PERIODS,
    tip: msg({
      message: '5 分钟分 5 段，4 小时分 8 段，其余分 12 段。最后一段截至现在。',
      context: 'tooltip',
    }),
  },
  {
    key: 'units',
    label: msg`单位`,
    tab: 'display',
    type: 'enum',
    default: 'base',
    options: [
      ['base', msg`币`],
      ['usd', msg`美元`],
    ],
    tip: msg({ message: '变化量按币，或按价位折成美元', context: 'tooltip' }),
  },
  {
    key: 'grouping',
    label: msg`价位合并`,
    tab: 'display',
    type: 'number',
    default: 0,
    auto: 0,
    min: 0,
    max: 1_000_000_000,
    tip: msg({
      message: '最小变动价位的倍数；自动（最小值）= 按价格选一档，工具条上显示选出的那一档。工具条上按档位选更方便',
      context: 'tooltip',
    }),
  },
]

const center = (id: string) => bookDeltaViews.get(id)?.center()
const periodLabel = (ctx: PanelContext) =>
  textOf(PERIODS.find(([id]) => id === ctx.settings.period)?.[1] ?? PERIODS[0][1])
const periodEntries = (ctx: PanelContext): MenuEntry[] =>
  PERIODS.map(([id, label]): MenuEntry => ({
    type: 'item',
    label: textOf(label),
    checked: ctx.settings.period === id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'period', value: id }),
  }))

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  {
    id: 'center',
    label: msg`回到中间`,
    side: 'left',
    render: (ctx) => (
      <ToolButton
        label={t`回到中间`}
        title={t({ message: '回到中间：买一回到中间那一行', context: 'tooltip' })}
        disabled={ctx.instance.symbol === null}
        onClick={() => center(ctx.instance.id)}
      >
        <AlignCenter />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`回到中间`,
      disabled: ctx.instance.symbol === null,
      onSelect: () => center(ctx.instance.id),
    }),
  },
  {
    id: 'period',
    label: msg`时段`,
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        title={t({ message: `时段：${periodLabel(ctx)}`, context: 'tooltip' })}
        label={
          <>
            {periodLabel(ctx)}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={periodEntries(ctx)}
        className="kc-tool-text"
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`时段`, entries: periodEntries(ctx) }),
  },
  {
    id: 'grouping',
    label: msg`价位合并`,
    side: 'left',
    render: (ctx) => <GroupingTool ctx={ctx} />,
    menu: (ctx) => ({ type: 'item', label: t`价位合并…`, onSelect: () => ctx.openSettings('display') }),
  },
  segmentTool('units', msg`单位`, UNITS, { usd: msg`美元` }),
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
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const bookDeltaSpec: PanelSpec = {
  kind: 'bookDelta',
  tabs: [['display', msg({ message: '显示', context: '设置页签' })]],
  fields,
  tools,
  Body: BookDeltaBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
