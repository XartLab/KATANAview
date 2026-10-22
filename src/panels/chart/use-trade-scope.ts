// SPDX-License-Identifier: AGPL-3.0-only
import { useReplay } from '../../connections/data-sources'
import { replayFollows } from '../../connections/replay'
import { usePanelHost, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { useTrading, type TradingState } from '../kit/use-trading'
import type { TradeScope } from './trade-actions'

// 这张图正在回放交易吗（#253）：回放跟着这张图走、回放账户开着、账户交易的就是这张图现在的品种。是就给账户与品种（图上才画交易线、
// 才有买卖条），不是 null。useTrading 在回放交易开着时每 250ms 重读最新价，所以用它的组件要自己单独成一个，别放进大组件里。

export const tradeScopeOf = (
  accountId: string | null,
  instrument: string | null,
  following: boolean,
  symbol: string | null,
): TradeScope | null =>
  accountId !== null && instrument !== null && instrument === symbol && following ? { accountId, instrument } : null

export function useTradeScope(ctx: PanelContext): { host: PanelHost; trading: TradingState; scope: TradeScope | null } {
  const host = usePanelHost()
  const trading = useTrading(host)
  const replay = useReplay()
  const account = trading.account
  const scope = tradeScopeOf(
    account?.id ?? null,
    account?.replay?.instrument ?? null,
    replayFollows(replay, ctx.instance.id),
    ctx.instance.symbol,
  )
  return { host, trading, scope }
}
