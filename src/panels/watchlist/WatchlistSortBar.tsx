// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry } from '../kit/types'
import { sortValues, type WatchRow } from '../kit/watchlist-model'
import type { Watchlist, WatchlistSort } from '../kit/watchlists'

// 标准行没有列头，排序放在列表上面这一行：左边写「品种」，右边「排序方式 ⌄」。
// 照 TradingView 自选不开 Table view 时的那一行（tradingview.com/chart，2026-11-11 实操，截图 .scratchpad/tv/13-sortmenu.png）：
// 菜单第一项是自定义顺序（没排过时灰着），然后 涨跌%、涨跌、最新价、品种，每个字段升序、降序各一项，字段之间一道线。
// 排序是一次性的：点一项就按这一刻的值排好、存进列表，行情变了不重排；「自定义顺序」回到排序前的顺序。
export function WatchlistSortBar({
  list,
  lists,
  rows,
}: {
  list: Watchlist
  lists: readonly Watchlist[]
  rows: readonly WatchRow[]
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const sort = list.sort ?? null
  const apply = (next: WatchlistSort | null) =>
    host.watchlistAction({
      type: 'sort',
      list: list.id,
      sort: next,
      ...(next ? { values: sortValues(rows, next.column, lists) } : {}),
    })
  const by = (column: string, label: string, descending: boolean): MenuEntry => ({
    type: 'item',
    label,
    icon: descending ? <ArrowDownWideNarrow aria-hidden="true" /> : <ArrowUpNarrowWide aria-hidden="true" />,
    hint: descending ? t`降序` : t`升序`,
    checked: sort?.column === column && sort.descending === descending,
    onSelect: () => apply({ column, descending }),
  })
  const field = (column: string, label: string): MenuEntry[] => [
    { type: 'separator' },
    by(column, label, false),
    by(column, label, true),
  ]
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: t`自定义顺序`,
      checked: sort === null,
      disabled: sort === null,
      onSelect: () => apply(null),
    },
    ...field('change', t`涨跌%`),
    ...field('changeAbs', t`涨跌`),
    ...field('price', t`最新价`),
    ...field('symbol', t`品种`),
  ]
  return (
    <div className="kc-wl-sortbar">
      <span>{t`品种`}</span>
      <DropdownTool
        className="kc-tool-text kc-wl-sort-tool"
        title={t({ message: '排序方式', context: 'tooltip' })}
        label={
          <>
            {t`排序方式`}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={entries}
      />
    </div>
  )
}
