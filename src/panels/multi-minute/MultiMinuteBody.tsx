// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { anyConnected, useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { openSourceIds } from '../../connections/connect/connection'
import { sourceFor } from '../../connections/sources/sources'
import '../../styles/multi-minute.css'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist } from '../kit/symbol/watchlists'
import { watchlistName } from '../kit/symbol/watchlist-name'
import { MultiMinuteCell } from './MultiMinuteCell'
import { cellRefs, columnChoice, gridFor, MAX_CELLS } from './multi-minute-model'

// 多股分时（#2236）：一屏把一个自选列表（或其中一个分组）里的品种各画一格今日分时，并排着盯；点一格，同一联动组换到那只，图表等面板跟着切。
// 出处与取舍见 multi-minute-model.ts。格子数与列数由面板尺寸定（gridFor）：所有格子均分面板的高，放得下就一屏全看见，放不下（格子矮过 MIN_ROW）才在面板里滚。
// 没有连接是空态，不放样本品种（决策记录 0009）。

/** 一格最矮多少像素（报价头三行加一条能看出走势的线）；放不下时面板里滚。起步值，待定（测量票 #2242）。 */
const MIN_ROW = 128

export function MultiMinuteBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const { refs, hidden } = cellRefs(list, String(ctx.settings.section ?? ''))
  const directory = useDirectory(connections)
  const live = useLiveQuotes(refs, connections)
  const on = anyConnected(connections)
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  // 量面板的宽高算几列：拖面板、开关设置栏时重算。
  useLayoutEffect(() => {
    const node = frame.current
    if (!node) return
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [on, refs.length])

  const name = watchlistName(list)
  if (!on) return <PanelState title={t`连上行情后显示多股分时`} />
  if (refs.length === 0) return <PanelState title={t`「${name}」里没有可看的品种`} />

  const grid = gridFor(refs.length, size.width, size.height, columnChoice(ctx.settings.columns))
  const style = {
    '--kc-mm-columns': grid.columns,
    '--kc-mm-rows': grid.rows,
    '--kc-mm-min-row': `${MIN_ROW}px`,
  } as CSSProperties
  return (
    <div className="kc-mm" ref={frame} role="region" aria-label={t`多股分时：${name}`}>
      <div className="kc-mm-grid" style={style}>
        {refs.map((ref) => (
          <MultiMinuteCell
            key={ref}
            symbolRef={ref}
            instrument={directory?.byRef.get(ref)}
            quote={live.get(ref) ?? directory?.quotes.get(ref) ?? null}
            source={sourceFor(ref, connections)}
            current={ref === ctx.instance.symbol}
            onPick={(next) => ctx.dispatch({ type: 'symbol', symbol: next })}
          />
        ))}
      </div>
      {hidden > 0 && (
        <p className="kc-mm-note" role="status">
          {plural(hidden, { other: `还有 # 只没画（一屏最多 ${MAX_CELLS} 只），在工具条里选一个分组再看` })}
        </p>
      )}
    </div>
  )
}
