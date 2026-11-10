// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry } from '../kit/types'
import type { Watchlist } from '../kit/watchlists'

// 标准行没有列头，排序放在列表上面这一行：左边写「品种」，右边「排序方式 ⌄」。
// 照 TradingView 自选不开 Table view 时的那一行（用户 2026-11-11 给的截图：「商品 … 排序方式」）。
// 菜单：手动顺序，加四种按列排的；再点一次已选的那一种就反过来排。
export function WatchlistSortBar({ list }: { list: Watchlist }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const sort = list.sort ?? null
  const by = (column: string, label: string, descendingFirst: boolean): MenuEntry => {
    const on = sort?.column === column
    return {
      type: 'item',
      label,
      hint: on ? (sort.descending ? '↓' : '↑') : undefined,
      checked: on,
      onSelect: () =>
        host.watchlistAction({
          type: 'sort',
          list: list.id,
          sort: { column, descending: on ? !sort.descending : descendingFirst },
        }),
    }
  }
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: t`手动顺序`,
      checked: sort === null,
      onSelect: () => host.watchlistAction({ type: 'sort', list: list.id, sort: null }),
    },
    { type: 'separator' },
    by('symbol', t`品种`, false),
    by('price', t`最新价`, true),
    by('changeAbs', t`涨跌`, true),
    by('change', t`涨跌%`, true),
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
