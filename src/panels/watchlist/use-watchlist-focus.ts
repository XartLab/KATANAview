// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { FOCUS_MS, onWatchlistFocus, type WatchlistFocus } from '../kit/watchlist-focus'
import type { RowGroup } from '../kit/watchlist-model'
import type { Watchlist } from '../kit/watchlists'
import type { WatchlistActions } from './use-watchlist-actions'
import type { WatchlistSelection } from './use-watchlist-selection'

// 品种搜索窗加了品种或点了「去到品种」：这个列表里的那几行亮 500 ms，最后一行滚进视野，折叠的分组先展开，「去到」还把键盘挪到那一行。
// 通道在 kit/watchlist-focus.ts；做法与出处在那里。
// 新加的品种要等列表重画后才有那一行：先记下来（pending），等行出现了再亮；2 秒内没出现（被筛掉了、没加成）就算了。
const PENDING_MS = 2000

/** 返回正在亮的行。 */
export function useWatchlistFocus({
  list,
  groups,
  picking,
  act,
}: {
  list: Watchlist
  groups: readonly RowGroup[]
  picking: WatchlistSelection
  act: WatchlistActions['act']
}): ReadonlySet<string> {
  const [found, setFound] = useState<ReadonlySet<string>>(new Set())
  const [pending, setPending] = useState<WatchlistFocus | null>(null)
  const listen = useEffectEvent((focus: WatchlistFocus) => {
    if (focus.list === list.id && focus.refs.length > 0) setPending(focus)
  })
  useEffect(() => onWatchlistFocus(listen), [])
  useEffect(() => {
    if (pending === null) return
    const timer = setTimeout(() => setPending(null), PENDING_MS)
    return () => clearTimeout(timer)
  }, [pending])
  const resolve = useEffectEvent((focus: WatchlistFocus) => {
    // 合并行时一行背后是几个品种：成员里有就认。
    const hits = groups.flatMap((group) =>
      group.rows
        .filter((row) => focus.refs.some((ref) => row.ref === ref || row.members?.includes(ref)))
        .map((row) => ({ row, section: group.section })),
    )
    const last = hits.at(-1)
    if (!last) return
    setPending(null)
    for (const { section } of hits)
      if (section?.collapsed) act({ type: 'collapseSection', list: list.id, section: section.id, collapsed: false })
    setFound(new Set(hits.map(({ row }) => row.ref)))
    if (focus.kind === 'goTo')
      picking.setSelection({ selected: new Set([last.row.ref]), anchor: last.row.ref, cursor: last.row.ref })
    // 展开的分组要等重画后才有那一行：滚动放到下一帧。
    requestAnimationFrame(() =>
      document
        .querySelector(`.kc-wl-row[data-ref="${CSS.escape(last.row.ref)}"]`)
        ?.scrollIntoView({ block: 'nearest' }),
    )
  })
  useEffect(() => {
    // 外部事件（搜索窗）发来的请求要等列表重画后才能落到行上，只能在 effect 里接：一次请求只落一次，不会连环重画。
    // oxlint-disable-next-line react/set-state-in-effect
    if (pending !== null) resolve(pending)
  }, [pending, groups])
  useEffect(() => {
    if (found.size === 0) return
    const timer = setTimeout(() => setFound(new Set()), FOCUS_MS)
    return () => clearTimeout(timer)
  }, [found])
  return found
}
