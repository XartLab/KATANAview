import { useSelector } from '@tanstack/react-store'
import type { Quote24h } from '@katanaview/market'
import { useDirectory, useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { useReplayMode } from './replay-mode'

/**
 * 这张图的品种的 24 小时行情与价格精度，给图表头的价格、统计块用。取法跟自选一致：实时的优先，没收到回到目录里那份；
 * 数据源断开了留着的旧价不算；没选品种、没连接是 null。
 * 回放模式开着时也是 null：图停在过去的某一刻，头上摆着现在的价格与 24 小时统计，两个数对不上（2026-10-17 浏览器里看到价差 2000 多）。
 */
export function useHeaderQuote(ctx: PanelContext): { quote: Quote24h | null; precision: number | null } {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const directory = useDirectory(connections)
  const live = useLiveQuotes(symbol ? [symbol] : [], connections)
  const replaying = useReplayMode() !== null
  if (replaying || !symbol || sourceFor(symbol, connections) === null) return { quote: null, precision: null }
  return {
    quote: live.get(symbol) ?? directory?.quotes.get(symbol) ?? null,
    precision: directory?.byRef.get(symbol)?.precision ?? null,
  }
}
