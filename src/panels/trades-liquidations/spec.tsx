// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { LayoutGrid, Settings } from 'lucide-react'
import { groupTool, segmentTool, symbolTool } from '../kit/toolbar/common-tools'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import { tableColorFields, tableNumberFields, tableTextFields } from '../kit/table/table-appearance'
import { templateEntries } from '../kit/settings/TemplatesDialog'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { LIQUIDATION_TIERS, TRADE_TIERS } from './tl-model'
import { DEFAULT_ROW_HEIGHT, DEFAULT_SPLIT, MAX_SPLIT, MIN_SPLIT, SECTIONS } from './tl-settings'
import { lazyBody } from '../kit/lazy-body'

const TradesLiquidationsBody = lazyBody(() => import('./TradesLiquidationsBody'), 'TradesLiquidationsBody')

// 成交与强平：目录里的「成交与强平」（OpenMarket Trade & Liquidations，2026-10-09 读自其用户指南）。
// 设置照它的 T&L Settings：两段各自显示、门槛（成交、强平各四道）与倍数、两段各自的提示音；外观照表格面板共用的三组。
// 多品种合成一条流先不做（#131 决定 1）。

const TIER_LABELS = {
  tradeTier: [msg`成交：第一道（显示的下限）`, msg`成交：第二道`, msg`成交：第三道`, msg`成交：第四道（大单，行加高）`],
  liquidationTier: [
    msg`强平：第一道（显示的下限）`,
    msg`强平：第二道`,
    msg`强平：第三道`,
    msg`强平：第四道（大单，行加高）`,
  ],
} as const
/** 倍数的预设：一次放大或缩小全部门槛。 */
const MULTIPLIERS: readonly number[] = [0.1, 0.5, 1, 2, 5, 10]

const tierFields = (prefix: keyof typeof TIER_LABELS, defaults: readonly number[]): FieldSpec[] =>
  defaults.map((value, index): FieldSpec => ({
    key: `${prefix}${index + 1}`,
    label: TIER_LABELS[prefix][index],
    tab: 'tiers',
    type: 'number',
    default: value,
    min: 0,
    max: 100_000_000,
    step: 100,
    unit: '$',
    tip:
      index === 0
        ? msg({ message: '金额（美元）不到它的不显示；四道门槛分四档，档越高底色越深', context: 'tooltip' })
        : undefined,
  }))

const fields: FieldSpec[] = [
  {
    key: 'sections',
    label: msg`显示`,
    tab: 'sections',
    type: 'enum',
    default: 'both',
    options: SECTIONS,
    tip: msg({ message: '上面成交、下面强平；可以只看一段', context: 'tooltip' }),
  },
  {
    key: 'split',
    label: msg`成交那一段的高度`,
    tab: 'sections',
    type: 'number',
    default: DEFAULT_SPLIT,
    min: MIN_SPLIT,
    max: MAX_SPLIT,
    step: 5,
    unit: '%',
    tip: msg({ message: '也可以拖两段中间的分隔条', context: 'tooltip' }),
  },
  {
    key: 'tradeSound',
    label: msg`成交的提示音`,
    tab: 'sections',
    type: 'bool',
    default: false,
    tip: msg({
      message: '实时成交过了第一道门槛就响一声，档越高声音越高；音量跟着全局提示音',
      context: 'tooltip',
    }),
  },
  {
    key: 'liquidationSound',
    label: msg`强平的提示音`,
    tab: 'sections',
    type: 'bool',
    default: false,
    tip: msg({ message: '实时进来、过了第一道门槛的强平响一声', context: 'tooltip' }),
  },
  {
    key: 'multiplier',
    label: msg`倍数`,
    tab: 'tiers',
    type: 'number',
    default: 1,
    min: 0.01,
    max: 1000,
    step: 0.5,
    tip: msg({ message: '所有门槛都乘以它（OpenMarket 的 Multiplier）', context: 'tooltip' }),
  },
  ...tierFields('tradeTier', TRADE_TIERS),
  ...tierFields('liquidationTier', LIQUIDATION_TIERS),
  ...tableColorFields,
  {
    key: 'buyColor',
    label: msg`买`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '主动买、多头被强平那一行；留空用主题的涨色', context: 'tooltip' }),
  },
  {
    key: 'sellColor',
    label: msg`卖`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '主动卖、空头被强平那一行；留空用主题的跌色', context: 'tooltip' }),
  },
  // OpenMarket 的普通行 25px 高。
  ...tableTextFields.map((field): FieldSpec =>
    field.key === 'rowHeight' && field.type === 'number' ? { ...field, default: DEFAULT_ROW_HEIGHT } : field,
  ),
  ...tableNumberFields,
]

const multiplierLabel = (value: number) => `×${value}`
const multiplierEntries = (ctx: PanelContext): MenuEntry[] => [
  ...MULTIPLIERS.map((value): MenuEntry => ({
    type: 'item',
    label: multiplierLabel(value),
    checked: Number(ctx.settings.multiplier) === value,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'multiplier', value }),
  })),
  { type: 'separator' },
  { type: 'item', label: t`改门槛…`, onSelect: () => ctx.openSettings('tiers') },
]

const tools: ToolSpec[] = [
  groupTool,
  symbolTool,
  segmentTool('sections', msg`显示`, SECTIONS),
  {
    id: 'multiplier',
    label: msg`倍数`,
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        title={t({ message: `门槛倍数：${multiplierLabel(Number(ctx.settings.multiplier))}`, context: 'tooltip' })}
        label={
          <>
            {multiplierLabel(Number(ctx.settings.multiplier))}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={multiplierEntries(ctx)}
        className="kc-tool-text"
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: t`门槛倍数`, entries: multiplierEntries(ctx) }),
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
      <PanelToolButton label={t`设置`} onClick={() => ctx.toggleSettings()}>
        <Settings />
      </PanelToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
  },
]

export const tradesLiquidationsSpec: PanelSpec = {
  kind: 'tradesLiquidations',
  tabs: [
    ['sections', msg({ message: '两段', context: '设置页签' })],
    ['tiers', msg`门槛`],
    ['colors', msg`配色`],
    ['text', msg`文字`],
    ['numbers', msg`数字格式`],
  ],
  fields,
  tools,
  Body: TradesLiquidationsBody,
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
