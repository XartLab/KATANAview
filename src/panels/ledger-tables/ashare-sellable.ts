// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { canon, dec, type Account, type Order, type Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { knownInstrument } from '../../connections/sources/data-sources'
import { usePanelHost, type PanelHost } from '../kit/host'
import { sellableOf, readFills } from './book-sellable'
import { readAccounts, readLiveOrders } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// A 股股票不能卖空：下单入口（票据、图上买卖条与菜单、盘口）按「现在能卖几股」决定给不给卖出。
// 规则以网关为准（allowShort、T+1 可卖），这里只是不把做不了的入口摆出来。

/**
 * A 股模拟盘账户在这个品种上现在能卖几股（T+1 当天买的、挂着的卖单占的都扣掉）；别的账户返回 null，不设限。
 * held：这个品种的持仓（没有是 null）；品种目录里认不得时按它减挂单算。
 */
export function ashareSellableOf(input: {
  account: Pick<Account, 'id' | 'source' | 'paper'> | null | undefined
  instrument: string
  fills: readonly Trade[]
  liveOrders: readonly Order[]
  instrumentOf: (ref: string) => Instrument | undefined
  held: string | null
  now: number
}): string | null {
  const { account, instrument, fills, liveOrders, instrumentOf, held, now } = input
  if (account?.source !== 'paper' || account.paper?.market !== 'ashare') return null
  const position = { accountId: account.id, instrument, qty: held ?? '0' }
  const breakdown = sellableOf(fills, liveOrders, instrumentOf, now)(position)
  if (breakdown) {
    const free = dec(breakdown.available).minus(dec(breakdown.reserved))
    return free.gt(0) ? canon(free) : '0'
  }
  const left = liveOrders
    .filter((order) => order.side === 'sell' && order.accountId === account.id && order.instrument === instrument)
    .reduce((sum, order) => sum.minus(dec(order.qty).minus(dec(order.filledQty))), dec(held ?? '0'))
  return left.gt(0) ? canon(left) : '0'
}

/** 卖出入口灰着或点了没反应时写的原因。 */
export const noSellableNote = () => t`没有可卖的股：A 股不能卖空，当天买的下一个交易日才能卖`

/** 点下去那一刻读（快捷键、菜单用）。 */
export function ashareSellableNow(
  host: PanelHost,
  accountId: string,
  instrument: string,
  now = Date.now(),
): string | null {
  return ashareSellableOf({
    account: readAccounts(host.ledger).find((item) => item.id === accountId),
    instrument,
    fills: readFills(host.ledger),
    liveOrders: readLiveOrders(host.ledger),
    instrumentOf: knownInstrument,
    held: host.execution.positions(accountId).find((row) => row.instrument === instrument)?.qty ?? null,
    now,
  })
}

/** 同上，台账变了跟着重画。 */
export function useAshareSellable(
  accountId: string | null | undefined,
  instrument: string | null | undefined,
  now?: number,
): string | null {
  const host = usePanelHost()
  useLedgerRead(readAccounts)
  useLedgerRead(readFills)
  useLedgerRead(readLiveOrders)
  return accountId && instrument ? ashareSellableNow(host, accountId, instrument, now) : null
}
