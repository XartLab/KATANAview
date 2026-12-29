// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { pineMarket, type PineMarket } from '../../../analysis/pine/security'
import { PINE_RUN_TIMEOUT } from '../../../analysis/pine/client'
import { openSourceIds } from '../../../connections/connect/connection'
import { liveSourceFor, sourceFor } from '../../../connections/sources/sources'
import { now } from '../../../connections/clock'
import { usePanelHost } from '../../kit/host'

/** 图上 Pine 脚本的 `request.security` 从哪取其他品种：这个面板现在连着的数据源（回放时是回放那一份）。 */
export function usePineMarket(
  panelId: string,
  symbol: string | null,
  /** 只取实时历史：固定区间的回测跟主品种一样不随图表回放走。 */
  liveOnly = false,
): PineMarket | undefined {
  const host = usePanelHost()
  return useMemo(() => {
    if (symbol === null) return undefined
    return pineMarket(`${panelId}|${symbol}`, symbol, (ref) => {
      // 用到的那一刻再读：连接、回放随时会变。
      const connections = openSourceIds(host.store.get().prefs.connections)
      const source = liveOnly ? liveSourceFor(ref, connections) : sourceFor(ref, connections, panelId)
      if (!source) return null
      return {
        id: source.id,
        now: () => source.now?.() ?? now(),
        getBars: (request) => source.feed().getBars({ ...request, signal: AbortSignal.timeout(PINE_RUN_TIMEOUT) }),
      }
    })
  }, [host, panelId, symbol, liveOnly])
}
