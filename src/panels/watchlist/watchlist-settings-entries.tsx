// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { resolveColumns } from '../kit/config'
import type { MenuEntry, PanelContext } from '../kit/types'

// 齿轮点开的小菜单，次序与内容照 TradingView 自选的 ··· 菜单（tradingview.com/chart，2026-11-11 实操，截图 .scratchpad/tv/01-settings.png、11-table-off.png）：
// Table view 开关；GROUP BY 一组单选；CUSTOMIZE COLUMNS 一组勾选；SYMBOL DISPLAY（Logo 勾选、Symbol / Name 单选）。点哪一项都不关菜单。
// 关掉 Table view 时（标准行）原版只剩 GROUP BY（2026-11-11 再点一遍，截图 .scratchpad/tv/20-gear-standard.png、21-gear-table.png），没有列也没有 SYMBOL DISPLAY；
// 标准行的列是固定的所以列组照原版不出；SYMBOL DISPLAY 我们在标准行也给（标准行有图标和名称，用户 2026-11-11 要求能设），是比原版多的一处。
// 原版有、这里没有的：分组里的 Currency、Sector（品种目录没有这两项数据）；列里的 Extended Hours（没有盘前盘后数据）。
// 原版没有、这里多出来的：持仓量、资金费率两列（数据源有，永续才有值）、分组里的「资产类」对应原版的 Symbol type。
// 最下面「更多设置…」打开原来的设置窗（行距、行模式、汇总行、搜索框这些原版菜单里没有的项在那里）。

const SHOWN_COLUMNS: readonly [id: string, label: () => string][] = [
  ['price', () => t`最新价`],
  ['changeAbs', () => t`涨跌`],
  ['change', () => t`涨跌%`],
  ['volume', () => t`成交额`],
  ['oi', () => t`持仓量`],
  ['funding', () => t`资金费率`],
]

export function watchlistSettingsEntries(ctx: PanelContext): MenuEntry[] {
  const set = (key: string, value: string | boolean) => ctx.dispatch({ type: 'set', key, value })
  const table = ctx.settings.layout === 'table'
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
  const visible = (id: string) => columns.find((column) => column.id === id)?.visible === true
  return [
    {
      type: 'item',
      label: t`表格视图`,
      switch: true,
      checked: table,
      keepOpen: true,
      onSelect: () => set('layout', table ? 'standard' : 'table'),
    },
    { type: 'separator' },
    { type: 'heading', label: t`分组方式` },
    {
      type: 'radios',
      label: t`分组方式`,
      options: [
        { value: 'none', label: t`不分组` },
        { value: 'custom', label: t`自定义分组` },
        { value: 'assetClass', label: t`资产类` },
        { value: 'venue', label: t`交易所` },
      ],
      value: String(ctx.settings.groupBy),
      onSelect: (value) => set('groupBy', value),
    },
    ...(table
      ? ([
          { type: 'separator' },
          { type: 'heading', label: t`自定义列` },
          ...SHOWN_COLUMNS.map(([id, label]): MenuEntry => ({
            type: 'item',
            label: label(),
            checked: visible(id),
            keepOpen: true,
            onSelect: () => ctx.dispatch({ type: 'column', id, visible: !visible(id) }),
          })),
        ] satisfies MenuEntry[])
      : []),
    { type: 'separator' },
    { type: 'heading', label: t`品种显示` },
    {
      type: 'item',
      label: t({ message: '图标', context: '品种显示' }),
      checked: ctx.settings.logo !== false,
      keepOpen: true,
      onSelect: () => set('logo', ctx.settings.logo === false),
    },
    {
      type: 'radios',
      label: t`品种显示`,
      options: [
        { value: 'symbol', label: t({ message: '代码', context: '品种显示' }) },
        { value: 'name', label: t({ message: '名称', context: '品种显示' }) },
      ],
      value: String(ctx.settings.symbolDisplay),
      onSelect: (value) => set('symbolDisplay', value),
    },
    { type: 'separator' },
    { type: 'item', label: t`更多设置…`, onSelect: () => ctx.toggleSettings() },
  ]
}
