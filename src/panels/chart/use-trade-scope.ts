// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { useSelector } from '@tanstack/react-store'
import { useReplay } from '../../connections/data-sources'
import { replayFollows } from '../../connections/replay'
import { usePanelHost, type PanelHost } from '../kit/host'
import { manualTradingBlocked } from '../kit/manual-trading'
import { pickTradeAccount, tradableAccounts } from '../kit/trade-accounts'
import { readAccounts } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { useLastClose } from './last-close'
import type { PanelContext } from '../kit/types'
import { useTrading, type TradingState } from '../kit/use-trading'
import type { TradeScope } from './trade-actions'

// 这张图正在回放交易吗（#253）：回放跟着这张图走、回放账户开着、账户交易的就是这张图现在的品种。是就给账户与品种（图上才画交易线、
// 才有买卖条），不是 null。useTrading 随服务推来的最新价重渲（每一笔逐笔一次），所以用它的组件要自己单独成一个，别放进大组件里。

export const tradeScopeOf = (
  accountId: string | null,
  instrument: string | null,
  following: boolean,
  symbol: string | null,
): TradeScope | null =>
  accountId !== null && instrument !== null && instrument === symbol && following ? { accountId, instrument } : null

/**
 * 这张图下单的账户与品种：回放交易优先（回放账户 + 回放跟着这张图）；不在回放时，用 `picked`（当前交易账户里图上能直接下单的那一种，
 * 账户不绑品种，交易的就是图上现在的品种）。回放的规则不变，只是把「谁来下单」收成一个入口，别处别各写一份。
 */
export const chartScopeOf = (input: {
  replayAccount: Account | undefined
  following: boolean
  symbol: string | null
  picked: Account | null
}): TradeScope | null => {
  // A 股不做手动交易（#2396）：图上没有买卖条、「+」菜单、委托线与拖线改价，也不出右键里的下单项
  if (manualTradingBlocked(input.symbol)) return null
  const replay = tradeScopeOf(
    input.replayAccount?.id ?? null,
    input.replayAccount?.replay?.instrument ?? null,
    input.following,
    input.symbol,
  )
  if (replay || input.picked === null || input.symbol === null) return replay
  return { accountId: input.picked.id, instrument: input.symbol }
}

/** 图上能直接下单的当前交易账户：现在只有模拟盘（账户不绑品种，交易的就是图上的品种）；交易所账户走图上的只读持仓线与它自己的入口。 */
export const chartPickedAccount = (host: PanelHost, accounts: readonly Account[], picked: unknown): Account | null => {
  const account = pickTradeAccount(tradableAccounts(host, accounts), picked)
  return account?.source === 'paper' ? account : null
}

export function useTradeScope(ctx: PanelContext): { host: PanelHost; trading: TradingState; scope: TradeScope | null } {
  const host = usePanelHost()
  const trading = useTrading(host)
  const replay = useReplay()
  const accounts = useLedgerRead(readAccounts)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  const close = useLastClose(ctx.instance.id)
  const scope = chartScopeOf({
    replayAccount: trading.account ?? undefined,
    following: replayFollows(replay, ctx.instance.id),
    symbol: ctx.instance.symbol,
    picked: chartPickedAccount(host, accounts, tradeAccount),
  })
  // 模拟盘没有回放到的最新价：图上最后一根的收盘价就是参考价（成交价由撮合定）
  const paper = scope !== null && scope.accountId !== trading.account?.id
  return { host, trading: paper ? { ...trading, last: close ? String(close.close) : null } : trading, scope }
}
