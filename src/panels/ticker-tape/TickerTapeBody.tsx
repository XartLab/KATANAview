// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { anyConnected, useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import '../../styles/ticker-tape.css'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/symbol/watchlists'
import { copiesToFill, loopSeconds, speedOf, tapeItems, type TapeItem } from './ticker-tape-model'
import { watchlistName } from '../kit/symbol/watchlist-name'

// 跑马灯（#707，照 TradingView 的 Ticker Tape 小组件：一条横着匀速往左滚的行情条，每个品种写代码、最新价、24 小时涨跌，
// 2026-10-26 读自 tradingview.com/widget-docs/widgets/tickers/ticker-tape）。品种取一个自选列表，行情跟自选面板同一份实时 24 小时行情。
// 点一个品种：同一联动组换到它（照自选面板点一行）。指针停在条上（或键盘焦点在里面）时停住，好点。
// 动效自己做：轨道里是 2×n 份列表，整条左移一半正好接上，无缝循环；n 由量出来的宽度定，保证每一半都不比条窄。
// 设置里也能改成固定（TradingView 的 Ticker 小组件：一排不滚）。不跟系统的「减少动态效果」（AGENTS.md 产品底线）。没有连接时是空态，不放样本品种。

function TapeGroup({
  items,
  hidden,
  onPick,
  measureRef,
}: {
  items: TapeItem[]
  hidden: boolean
  onPick: (ref: string) => void
  measureRef?: Ref<HTMLDivElement>
}) {
  return (
    <div className="kc-ticker-group" ref={measureRef} aria-hidden={hidden || undefined}>
      {items.map((item) => (
        <button
          key={item.ref}
          type="button"
          className="kc-ticker-item"
          data-ref={item.ref}
          tabIndex={hidden ? -1 : undefined}
          onClick={() => onPick(item.ref)}
        >
          <b className="kc-ticker-code">{item.code}</b>
          <span className="kc-ticker-price">{item.price}</span>
          <span className={`kc-ticker-change is-${item.direction}`}>{item.change}</span>
        </button>
      ))}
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
  const strip = useRef<HTMLDivElement>(null)
  const group = useRef<HTMLDivElement>(null)
  const [copies, setCopies] = useState(1)
  const [shift, setShift] = useState(0)
  const on = anyConnected(connections)

  // 量条与一份列表的宽度，算要接几份；宽度变了（拖面板、价格位数变）重算。
  useLayoutEffect(() => {
    const outer = strip.current
    const inner = group.current
    if (!outer || !inner) return
    const measure = () => {
      setCopies(copiesToFill(outer.clientWidth, inner.scrollWidth))
      setShift(inner.getBoundingClientRect().width)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [on, refs.length])

  if (!on) return <PanelState title={t`连上行情后显示跑马灯`} />
  if (refs.length === 0) return <PanelState title={t`「${name}」还没有品种`} />

  const items = tapeItems(
    refs,
    (ref) => directory?.byRef.get(ref),
    // 数据源断开了，留着的旧价不算（跟自选一样）。
    (ref) => (sourceFor(ref, connections) === null ? null : (live.get(ref) ?? directory?.quotes.get(ref) ?? null)),
  )
  const pick = (ref: string) => ctx.dispatch({ type: 'symbol', symbol: ref })
  // 固定（TradingView 的 Ticker）：只放一份、不滚，放不下的横着拖。
  const still = ctx.settings.mode === 'static'
  const style = {
    '--kc-ticker-loop': `${loopSeconds(items.length, speedOf(ctx.settings.speed))}s`,
    ...(shift > 0 ? { '--kc-ticker-shift': `${shift}px` } : {}),
  } as CSSProperties
  // 第一份是真的（读屏、键盘能到）；后面接上的几份只是画面，读屏跳过、Tab 不进，点了照样换品种。
  const groups = Array.from({ length: still ? 1 : copies * 2 }, (_, index) => index)
  return (
    <div className={`kc-ticker${still ? ' is-static' : ''}`} ref={strip} role="region" aria-label={t`跑马灯：${name}`}>
      <div className="kc-ticker-track" style={style}>
        {groups.map((index) => (
          <TapeGroup
            key={index}
            items={items}
            hidden={index > 0}
            onPick={pick}
            {...(index === 0 ? { measureRef: group } : {})}
          />
        ))}
      </div>
    </div>
  )
}
