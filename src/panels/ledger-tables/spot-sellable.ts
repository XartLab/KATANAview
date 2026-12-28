// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { canon, dec, type Account, type InstrumentSpec, type Order, type Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { knownInstrument } from '../../connections/sources/data-sources'
import { usePanelHost, type PanelHost } from '../kit/host'
import { canShort } from '../kit/order/can-short'
import { sellableOf, readFills } from './book-sellable'
import { readAccounts, readLiveOrders, readSpecs } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// 现货和股票不能卖空，衍生品能：下单入口（票据、图上买卖条与菜单、盘口）都按这一处判「能否开空」，不能开空的
// 按「现在能卖多少」决定给不给卖出。规则以网关为准（allowShort、T+1 可卖），这里只是不把做不了的入口摆出来。

/**
 * 模拟盘账户在这个不能开空的品种上现在能卖多少（T+1 当天买的、挂着的卖单占的都扣掉）；能开空、别的账户返回 null，不设限。
 * held：这个品种的持仓（没有是 null）；没有交收规则（加密现货）、品种目录认不得时按它减挂单算。
 */
export function spotSellableOf(input: {
  account: Pick<Account, 'id' | 'source' | 'paper'> | null | undefined
  instrument: string
  spec?: Pick<InstrumentSpec, 'allowShort'> | undefined
  fills: readonly Trade[]
  liveOrders: readonly Order[]
  instrumentOf: (ref: string) => Instrument | undefined
  held: string | null
  now: number
}): string | null {
  const { account, instrument, spec, fills, liveOrders, instrumentOf, held, now } = input
  const market = account?.source === 'paper' ? account.paper?.market : undefined
  if (!account || !market || canShort(market, spec, instrumentOf(instrument))) return null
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
export const noSellableNote = () => t`没有可卖的持仓：现货和股票不能卖空（A 股当天买的下一个交易日才能卖）`

/** 点下去那一刻读（快捷键、菜单用）。 */
export function spotSellableNow(
  host: PanelHost,
  accountId: string,
  instrument: string,
  now = Date.now(),
): string | null {
  return spotSellableOf({
    account: readAccounts(host.ledger).find((item) => item.id === accountId),
    instrument,
    spec: readSpecs(host.ledger).get(instrument),
    fills: readFills(host.ledger),
    liveOrders: readLiveOrders(host.ledger),
    instrumentOf: knownInstrument,
    held: host.execution.positions(accountId).find((row) => row.instrument === instrument)?.qty ?? null,
    now,
  })
}

/** 同上，台账变了跟着重画。 */
export function useSpotSellable(
  accountId: string | null | undefined,
  instrument: string | null | undefined,
  now?: number,
): string | null {
  const host = usePanelHost()
  useLedgerRead(readAccounts)
  useLedgerRead(readFills)
  useLedgerRead(readLiveOrders)
  useLedgerRead(readSpecs)
  return accountId && instrument ? spotSellableNow(host, accountId, instrument, now) : null
}
