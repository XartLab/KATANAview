// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { useCallback, useMemo } from 'react'
import { isStock } from '../../analysis/stock-rail-model'
import { usePanelHost } from '../kit/host'
import { watchlistSymbols } from '../kit/symbol/watchlists'

// 「今天盯的」：就是一张自选列表，id 固定。存档、撤销、在自选面板里改，都跟别的列表一样。

export const DESK_LIST = 'w-desk'

export function useDeskPicks() {
  const host = usePanelHost()
  const list = useSelector(host.store, (state) => state.prefs.watchlists.find((item) => item.id === DESK_LIST))
  const symbols = useMemo(() => (list ? watchlistSymbols(list).filter(isStock) : []), [list])
  const has = useCallback((symbol: string) => symbols.includes(symbol), [symbols])
  const toggle = useCallback(
    (symbol: string) => {
      if (symbols.includes(symbol)) {
        host.watchlistAction({ type: 'remove', list: DESK_LIST, symbols: [symbol] })
        return
      }
      if (!list)
        host.watchlistAction({ type: 'put', list: { id: DESK_LIST, name: t`今天盯的`, items: [], sort: null } })
      host.watchlistAction({ type: 'add', list: DESK_LIST, symbols: [symbol] })
    },
    [host, list, symbols],
  )
  return { symbols, has, toggle }
}
