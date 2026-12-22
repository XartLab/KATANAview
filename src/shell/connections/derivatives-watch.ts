// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, PERP_SUFFIX } from '@katanaview/market/catalog'
import { watchDerivatives } from '@katanaview/market/wire/remote'
import { useEffect, useSyncExternalStore } from 'react'
import { useSelector } from '@tanstack/react-store'
import { serviceLink } from '../../connections/sources/service-sources'
import { watchlistSymbols } from '../../panels/kit/symbol/watchlists'
import type { ConsoleController, ConsoleState } from '../../workspace/store'
import { useServiceLink } from './LocalServiceStatus'

// 强平的常驻订阅（#1995）：币安、OKX 没有强平历史，只有从订阅起累积；所以界面把「自选与所有工作区的面板里出现过的永续品种」
// 交给本机服务（derivatives.watch），服务常驻订阅并存档，面板关了、界面关了也在攒。列表是全量，变了才再发；服务重连后再发一次。

/** 与 protocol.ts 里 derivatives.watch 的 symbols 上限一致。 */
const MAX_SYMBOLS = 500

const isPerp = (ref: string): boolean => {
  const dot = ref.lastIndexOf('.')
  return dot > 0 && ref.slice(0, dot).endsWith(PERP_SUFFIX) && parseSymbolRef(ref).venue !== null
}

/** 自选里的与所有工作区所有面板上的永续品种，去重、按出现顺序（自选在前）。 */
export function watchedPerps(state: Pick<ConsoleState, 'workspace' | 'prefs'>): string[] {
  const refs: string[] = []
  for (const list of state.prefs.watchlists) refs.push(...watchlistSymbols(list))
  for (const workspace of state.workspace.workspaces)
    for (const pane of workspace.layout.panes)
      for (const widget of pane.widgets) if (widget.symbol) refs.push(widget.symbol)
  return [...new Set(refs.filter(isPerp))]
}

/** 常驻订阅的最近一次结果：total 是自选与面板里的永续个数，watching 是服务实际订上的个数；差额里的强平没开着图时不记。 */
export type WatchNotice = { watching: number; total: number }
let notice: WatchNotice | null = null
const listeners = new Set<() => void>()
const setNotice = (next: WatchNotice | null) => {
  if (notice?.watching === next?.watching && notice?.total === next?.total) return
  notice = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
/** 有永续没订上时才有值（超出上限、截断、暂时订不上）；全订上了是 null。 */
export const useWatchNotice = (): WatchNotice | null =>
  useSyncExternalStore(
    subscribe,
    () => notice,
    () => notice,
  )

/** 把永续品种列表交给本机服务；服务连上了才发，列表变了或重连了再发。 */
export function useDerivativesWatch(controller: ConsoleController): void {
  const key = useSelector(controller.store, (state) => watchedPerps(state).join('\n'))
  const up = useServiceLink().status === 'up'
  useEffect(() => {
    if (!up) return setNotice(null)
    const all = key ? key.split('\n') : []
    let live = true
    watchDerivatives(serviceLink.link, all.slice(0, MAX_SYMBOLS)).then(
      (result) =>
        live && setNotice(result.watching < all.length ? { watching: result.watching, total: all.length } : null),
      () => live && setNotice(null),
    )
    return () => {
      live = false
    }
  }, [key, up])
}
