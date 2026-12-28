// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { canon, dec, type Account, type Order, type Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { knownInstrument } from '../../connections/sources/data-sources'
import { useMemo } from 'react'
import { usePanelHost, type PanelHost } from '../kit/host'
import { sellableOf, readFills } from './book-sellable'
import { readAccounts, readLiveOrders } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// A 股股票不能卖空：下单入口（票据、图上买卖条与菜单、盘口）按「现在能卖几股」决定给不给卖出。
// 规则以网关为准（allowShort、T+1 可卖），这里只是不把做不了的入口摆出来。

/** 为什么一股都卖不了：没有持仓；持仓都是今天买的（T+1）；能卖的被挂着的卖单占住了。 */
export type NoSellReason = 'none' | 't1' | 'reserved'

/** 现在能卖几股；blocked 只在一股都卖不了时有。 */
export type Sellable = { qty: string; blocked: NoSellReason | null }

type AccountRef = Pick<Account, 'id' | 'source' | 'paper'>

const isAsharePaper = (account: AccountRef | null | undefined): account is AccountRef =>
  account?.source === 'paper' && account.paper?.market === 'ashare'

/**
 * A 股模拟盘账户在这个品种上现在能卖几股（T+1 当天买的、挂着的卖单占的都扣掉）；别的账户返回 null，不设限。
 * held：这个品种的持仓（没有是 null）；品种目录里认不得时按它减挂单算。
 */
export function ashareSellableOf(input: {
  account: AccountRef | null | undefined
  instrument: string
  fills: readonly Trade[]
  liveOrders: readonly Order[]
  instrumentOf: (ref: string) => Instrument | undefined
  held: string | null
  now: number
}): Sellable | null {
  const { account, instrument, fills, liveOrders, instrumentOf, held, now } = input
  if (!isAsharePaper(account)) return null
  const position = { accountId: account.id, instrument, qty: held ?? '0' }
  const breakdown = sellableOf(fills, liveOrders, instrumentOf, now)(position)
  if (breakdown) {
    const free = dec(breakdown.available).minus(dec(breakdown.reserved))
    if (free.gt(0)) return { qty: canon(free), blocked: null }
    // 有隔日的股却卖不了，只能是挂单占的；没有隔日的，看是不是今天刚买
    const blocked = dec(breakdown.available).gt(0) ? 'reserved' : dec(breakdown.t1Locked).gt(0) ? 't1' : 'none'
    return { qty: '0', blocked }
  }
  const left = liveOrders
    .filter((order) => order.side === 'sell' && order.accountId === account.id && order.instrument === instrument)
    .reduce((sum, order) => sum.minus(dec(order.qty).minus(dec(order.filledQty))), dec(position.qty))
  if (left.gt(0)) return { qty: canon(left), blocked: null }
  return { qty: '0', blocked: dec(position.qty).gt(0) ? 'reserved' : 'none' }
}

/** 卖出入口灰着或点了没反应时写的原因。 */
export const noSellableNote = (reason: NoSellReason): string =>
  reason === 'reserved'
    ? t`持仓都被挂着的卖单占住了：先撤单再卖`
    : reason === 't1'
      ? t`今天买的股下一个交易日才能卖（A 股 T+1）`
      : t`没有可卖的股：A 股不能卖空`

// 台账与持仓接到判据上：账户已经认定是 A 股模拟盘。
const sellableFrom = (
  host: PanelHost,
  account: AccountRef,
  instrument: string,
  fills: readonly Trade[],
  liveOrders: readonly Order[],
  now = Date.now(),
): Sellable | null =>
  ashareSellableOf({
    account,
    instrument,
    fills,
    liveOrders,
    instrumentOf: knownInstrument,
    held: host.execution.positions(account.id).find((row) => row.instrument === instrument)?.qty ?? null,
    now,
  })

/** 点下去那一刻读（快捷键、菜单用）。 */
export function ashareSellableNow(host: PanelHost, accountId: string, instrument: string): Sellable | null {
  const account = readAccounts(host.ledger).find((item) => item.id === accountId)
  if (!isAsharePaper(account)) return null
  return sellableFrom(host, account, instrument, readFills(host.ledger), readLiveOrders(host.ledger))
}

const noFills = (): Trade[] => []
const noOrders = (): Order[] => []

/** 同上，台账变了跟着重画。行情每动一下调用方都重画，所以只用订阅的那份快照，不是 A 股模拟盘的账户不读成交。 */
export function useAshareSellable(
  accountId: string | null | undefined,
  instrument: string | null | undefined,
  now?: number,
): Sellable | null {
  const host = usePanelHost()
  const account = useLedgerRead(readAccounts).find((item) => item.id === accountId)
  const ashare = isAsharePaper(account)
  const fills = useLedgerRead(ashare ? readFills : noFills)
  const liveOrders = useLedgerRead(ashare ? readLiveOrders : noOrders)
  const own = useMemo(
    () => fills.filter((trade) => trade.accountId === accountId && trade.instrument === instrument),
    [fills, accountId, instrument],
  )
  if (!ashare || !instrument) return null
  return sellableFrom(host, account, instrument, own, liveOrders, now)
}
