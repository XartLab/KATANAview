// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useRef, useState } from 'react'
import { TickerTape } from '@katana-ui/react/quotes'
import { anyConnected, useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import '../../styles/ticker-tape.css'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/symbol/watchlists'
import { copiesToFill, loopSeconds, speedOf, tapeItems, type TapeItem } from './ticker-tape-model'
import { watchlistName } from '../kit/symbol/watchlist-name'

// #707。滚动、悬停、键盘暂停交给 KatanaUI TickerTape；工作台保留短自选铺满和按品种计时。
function Tape({
  items,
  still,
  seconds,
  name,
  pick,
}: {
  items: TapeItem[]
  still: boolean
  seconds: number
  name: string
  pick: (ref: string) => void
}) {
  const { t } = useLingui()
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [copies, setCopies] = useState(1)
  const repeat = still ? 1 : copies
  const entries = Array.from({ length: repeat }, (_, i) =>
    i === 0 ? items : items.map((item) => ({ ...item, id: i + '#' + item.ref })),
  ).flat()
  const byId = new Map(entries.map((item) => [item.id, item]))
  useLayoutEffect(() => {
    const outer = host.current
    const lane = outer?.querySelector<HTMLElement>('[role=list]')
    if (!outer || !lane || still) return
    const measure = () => {
      const single = lane.offsetWidth / repeat
      setWidth(single)
      setCopies(copiesToFill(outer.clientWidth, single))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(lane)
    return () => observer.disconnect()
  }, [still, repeat, items.length])
  // 0.8.0 的第二条轨道带 inert，鼠标也点不到。保持副本不进 Tab 和读屏，仍能用鼠标联动。
  // ChangeText 的值只能是数；断源时由价格显示缺值，不能把缺失的涨跌幅格式化为 NaN%。
  useLayoutEffect(() => {
    const lanes = host.current?.querySelectorAll<HTMLElement>('.k-ticker-lane')
    lanes?.forEach((lane, index) => {
      if (index > 0) lane.inert = false
      lane.querySelectorAll<HTMLElement>('[data-slot=ticker-item]').forEach((button, i) => {
        const copy = index > 0 || i >= items.length
        button.tabIndex = copy ? -1 : 0
        button.parentElement?.setAttribute('aria-hidden', String(copy))
        button.classList.toggle('is-missing', !Number.isFinite(items[i % items.length].changePct))
      })
    })
  }, [items, repeat, still])
  return (
    <div className="kc-ticker" ref={host}>
      <TickerTape
        items={entries}
        layout="inline"
        mode={still ? 'static' : 'scroll'}
        speed={width / seconds}
        labels={{ region: t`跑马灯：${name}`, pause: t`暂停滚动`, resume: t`继续滚动` }}
        formatPrice={(_, item) => byId.get(item.id)!.price}
        onSelect={(item) => pick(byId.get(item.id)!.ref)}
      />
    </div>
  )
}

export function TickerTapeBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const refs = watchlistSymbols(list)
  const name = watchlistName(list)
  const directory = useDirectory(connections)
  const live = useLiveQuotes(refs, connections)
  const on = anyConnected(connections)
  if (!on) return <PanelState title={t`连上行情后显示跑马灯`} />
  if (refs.length === 0) return <PanelState title={t`「${name}」还没有品种`} />

  const items = tapeItems(
    refs,
    (ref) => directory?.byRef.get(ref),
    // 数据源断开了，留着的旧价不算（跟自选一样）。
    (ref) => (sourceFor(ref, connections) === null ? null : (live.get(ref) ?? directory?.quotes.get(ref) ?? null)),
  )
  const pick = (ref: string) => ctx.dispatch({ type: 'symbol', symbol: ref })
  return (
    <Tape
      name={name}
      items={items}
      still={ctx.settings.mode === 'static'}
      seconds={loopSeconds(items.length, speedOf(ctx.settings.speed))}
      pick={pick}
    />
  )
}
