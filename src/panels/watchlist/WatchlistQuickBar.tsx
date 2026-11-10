// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Flag } from 'lucide-react'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { watchlistName } from '../kit/watchlist-name'
import { resolveWatchlist, switcherOrder } from '../kit/watchlists'
import { parseHot } from './hot-lists'

/** 名字的第一个字（表情这类由几个码位拼成的也算一个字）。 */
const firstGlyph = (name: string) =>
  new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)[Symbol.iterator]().next().value?.segment ??
  ''

// 列表名下面的一排快捷按钮：收藏的列表和旗标列表各一个圆钮，点一下就切过去，正在看的那个是亮的。
// 照 TradingView 自选面板头下面那一排（用户 2026-11-11 给的截图：字母圆钮是收藏的列表，彩旗是旗标列表）。
// 一个收藏或旗标列表都没有时整排不出。
export function WatchlistQuickBar({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const quick = switcherOrder(lists).filter((list) => list.favorite === true || list.flag)
  if (quick.length === 0) return null
  const showingHot = parseHot(ctx.settings.hot, ctx.settings.hotVenues) !== null
  const current = resolveWatchlist(lists, ctx.settings.list)
  return (
    <div className="kc-wl-quick" role="toolbar" aria-label={t`收藏的列表`}>
      {quick.map((list) => {
        const name = watchlistName(list)
        const on = !showingHot && list.id === current.id
        return (
          <button
            key={list.id}
            type="button"
            className={`kc-wl-quick-chip${on ? ' is-on' : ''}`}
            aria-pressed={on}
            aria-label={t`列表：${name}`}
            title={name}
            onClick={() => {
              ctx.dispatch({ type: 'set', key: 'list', value: list.id })
              ctx.dispatch({ type: 'set', key: 'hot', value: '' })
            }}
          >
            {list.flag ? (
              <Flag className={`kc-flag-icon is-flag-${list.flag}`} aria-hidden="true" />
            ) : (
              <span aria-hidden="true">{firstGlyph(name)}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
