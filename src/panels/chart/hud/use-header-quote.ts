// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import type { Quote24h } from '@katanaview/market/instruments'
import { useDirectory, useLiveQuotes } from '../../../connections/sources/data-sources'
import { sourceFor } from '../../../connections/sources/sources'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { rescaledPrices } from '../appearance/adjust-mode'
import { useLastClose, type LastClose } from './last-close'
import { useReplayMode } from '../../kit/replay/replay-mode'

export type HeaderQuote = {
  /** 24 小时行情（涨跌幅的基准、成交额、持仓量、资金费率）；没有是 null。 */
  quote: Quote24h | null
  /** 计价币（USDT），统计块的数写在它前面。 */
  quoteCurrency: string | null
  /** 图上最后一根的收盘：头上的最新价用它，跟轴、图例同一个数。 */
  close: LastClose | null
  /** 图上的价乘了复权因子（后复权）：头上的涨跌幅不能拿图上的收盘跟 24 小时行情比。前复权的最后一根就是真实价，不算。 */
  rescaled: boolean
}

/**
 * 这张图的品种的 24 小时行情，给图表头的价格、统计块用。取法跟自选一致：实时的优先，没收到回到目录里那份；
 * 数据源断开了留着的旧价不算；没选品种、没连接是空。
 * 回放模式开着时也是空：图停在过去的某一刻，头上摆着现在的价格与 24 小时统计，两个数对不上（2026-10-17 浏览器里看到价差 2000 多）。
 */
export function useHeaderQuote(ctx: PanelContext): HeaderQuote {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const symbol = ctx.instance.symbol
  const directory = useDirectory(connections)
  const live = useLiveQuotes(symbol ? [symbol] : [], connections)
  const close = useLastClose(ctx.instance.id, ctx.instance.symbol)
  const replaying = useReplayMode() !== null
  const source = symbol ? sourceFor(symbol, connections) : null
  if (replaying || !symbol || source === null) return { quote: null, quoteCurrency: null, close: null, rescaled: false }
  return {
    rescaled: rescaledPrices(ctx.settings, source, ctx.instance.config.layers),
    quote: live.get(symbol) ?? directory?.quotes.get(symbol) ?? null,
    quoteCurrency: directory?.byRef.get(symbol)?.quote ?? null,
    close,
  }
}
