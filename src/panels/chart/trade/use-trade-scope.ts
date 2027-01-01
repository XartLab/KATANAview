// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { isCnVenue, parseSymbolRef } from '@katanaview/market/catalog'
import { useSelector } from '@tanstack/react-store'
import { useReplay } from '../../../connections/sources/data-sources'
import { replayFollows } from '../../../connections/sources/replay'
import { usePanelHost, type PanelHost } from '../../kit/host'
import { clickHold, holdText, pickClickAccount, tradableAccounts } from '../../kit/order/trade-accounts'
import { readAccounts } from '../../ledger-tables/ledger-view'
import { useLedgerRead } from '../../ledger-tables/use-ledger'
import { useLastClose } from '../hud/last-close'
import type { PanelContext } from '../../kit/types'
import { useTrading, type TradingState } from '../../kit/order/use-trading'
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
  const replay = tradeScopeOf(
    input.replayAccount?.id ?? null,
    input.replayAccount?.replay?.instrument ?? null,
    input.following,
    input.symbol,
  )
  if (replay || input.picked === null || input.symbol === null) return replay
  return { accountId: input.picked.id, instrument: input.symbol }
}

/** 交易所账户只交易它那一家的品种：币安的图上不摆 OKX 账户的下单入口，免得点了才被拒。QMT 管沪深北。 */
const tradesHere = (account: Account, symbol: string): boolean => {
  if (account.source === 'paper') return true
  const venue = parseSymbolRef(symbol).venue?.id ?? ''
  const provider = account.external?.provider
  return provider === 'qmt' ? isCnVenue(venue) : provider?.toUpperCase() === venue
}

/** 图上能直接下单的当前交易账户：跟市场深度一样，场所报了能下单的都行（模拟盘、交易所的模拟与实盘账户）；回放账户另走 chartScopeOf 的回放那一支。 */
const chartAccount = (account: Account | null, symbol: string | null): Account | null =>
  account && symbol !== null && account.source !== 'replay' && tradesHere(account, symbol) ? account : null
export const chartPickedAccount = (
  host: Pick<PanelHost, 'execution'>,
  accounts: readonly Account[],
  picked: unknown,
  symbol: string | null,
): Account | null => chartAccount(pickClickAccount(tradableAccounts(host, accounts), accounts, picked), symbol)

/** 草稿只改票据，交易所模拟盘净仓可以在开仓前预览。 */
export const draftAccountOf = (
  picked: Pick<Account, 'id' | 'source' | 'positionMode'> | null,
  following: boolean,
  scope: TradeScope | null,
): string | null => {
  if (!picked) return null
  if (following) return picked.source === 'replay' && scope?.accountId === picked.id ? picked.id : null
  if (picked.source === 'sim' && picked.positionMode === 'netting') return picked.id
  return picked.source === 'paper' && scope?.accountId === picked.id ? picked.id : null
}

export function useTradeScope(ctx: PanelContext): {
  host: PanelHost
  trading: TradingState
  scope: TradeScope | null
  draftAccount: string | null
  /** 图上先不给下单的原因（选中的账户断了、要先选账户）；别的情况是 null。 */
  hold: string | null
  /** 下单账户的名字，确认框里写。 */
  /** 下单落到的账户：条上和确认框写它的名字与来源。 */
  account: Account | null
} {
  const host = usePanelHost()
  const trading = useTrading(host)
  const replay = useReplay()
  const accounts = useLedgerRead(readAccounts)
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  const close = useLastClose(ctx.instance.id, ctx.instance.symbol)
  const choices = tradableAccounts(host, accounts)
  const picked = pickClickAccount(choices, accounts, tradeAccount)
  const symbol = ctx.instance.symbol
  const hold = clickHold(choices, accounts, tradeAccount)
  const following = replayFollows(replay, ctx.instance.id)
  const scope = chartScopeOf({
    replayAccount: trading.account ?? undefined,
    following,
    symbol: ctx.instance.symbol,
    picked: chartAccount(picked, ctx.instance.symbol),
  })
  // 不在回放就没有回放到的最新价：图上最后一根的收盘价就是参考价（成交价由撮合或交易所定）
  const live = scope !== null && scope.accountId !== trading.account?.id
  return {
    host,
    trading: live ? { ...trading, last: close ? String(close.close) : null } : trading,
    scope,
    draftAccount: draftAccountOf(picked, following, scope),
    hold:
      scope || !hold || symbol === null || (hold.why === 'offline' && !tradesHere(hold.account, symbol))
        ? null
        : holdText(hold),
    account: accounts.find((account) => account.id === scope?.accountId) ?? null,
  }
}
