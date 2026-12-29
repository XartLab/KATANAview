// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { dec, exitLegOf, type Account, type Order, type Side, type Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { now as clockNow } from '../../connections/clock'
import { knownInstrument } from '../../connections/sources/data-sources'
import { useMemo } from 'react'
import type { PanelHost } from '../kit/host'
import { sellableOf, readFills } from './book-sellable'
import { readAccounts, readLiveOrders } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// A 股股票不能卖空：下单入口（票据、图上买卖条与菜单、盘口）按「现在能卖几股」决定给不给卖出。
// 规则以网关为准（allowShort、T+1 可卖），这里只是不把做不了的入口摆出来。

/** 为什么一股都卖不了：没有持仓；持仓都是今天买的（T+1）；能卖的被挂着的卖单占住了；品种目录里没有它，T+1 锁了多少算不出。 */
export type NoSellReason = 'none' | 't1' | 'reserved' | 'unknown'

/** 现在能卖几股；blocked 只在一股都卖不了时有。t1：持仓里有今天买的，全平不了（挂单撤掉也卖不了这部分）。 */
export type Sellable = { qty: string; blocked: NoSellReason | null; t1: boolean }

type AccountRef = Pick<Account, 'id' | 'source' | 'paper'>

const isAsharePaper = (account: AccountRef | null | undefined): account is AccountRef =>
  account?.source === 'paper' && account.paper?.market === 'ashare'

/**
 * A 股模拟盘账户在这个品种上现在能卖几股（T+1 当天买的、挂着的卖单占的都扣掉）；别的账户返回 null，不设限。
 * 品种目录里认不得时一股都不给卖：按总持仓算会把今天买的也算成能卖。now 是要卖的那一刻（次日开盘单给开盘的时刻）。
 */
export function ashareSellableOf(input: {
  account: AccountRef | null | undefined
  instrument: string
  fills: readonly Trade[]
  liveOrders: readonly Order[]
  instrumentOf: (ref: string) => Instrument | undefined
  now: number
}): Sellable | null {
  const { account, instrument, fills, liveOrders, instrumentOf, now } = input
  if (!isAsharePaper(account)) return null
  // 可卖从成交逐批算，不看 qty
  const breakdown = sellableOf(fills, liveOrders, instrumentOf, now)({ accountId: account.id, instrument, qty: '0' })
  if (!breakdown) return { qty: '0', blocked: 'unknown', t1: false }
  const t1 = dec(breakdown.t1Locked).gt(0)
  if (dec(breakdown.sellable).gt(0)) return { qty: breakdown.sellable, blocked: null, t1 }
  // 有隔日的股却卖不了，只能是挂单占的；没有隔日的，看是不是今天刚买
  const blocked = dec(breakdown.available).gt(0) ? 'reserved' : t1 ? 't1' : 'none'
  return { qty: '0', blocked, t1 }
}

/** 卖出入口灰着或点了没反应时写的原因。 */
export const noSellableNote = (reason: NoSellReason): string =>
  reason === 'reserved'
    ? t`持仓都被挂着的卖单占住了：先撤单再卖`
    : reason === 't1'
      ? t`今天买的股下一个交易日才能卖（A 股 T+1）`
      : reason === 'unknown'
        ? t`品种目录里没有它，算不出能卖几股`
        : t`没有可卖的股：A 股不能卖空`

// 品种目录接到判据上：账户已经认定是 A 股模拟盘。
const sellableFrom = (
  account: AccountRef,
  instrument: string,
  fills: readonly Trade[],
  liveOrders: readonly Order[],
  now = clockNow(),
): Sellable | null =>
  ashareSellableOf({
    account,
    instrument,
    fills,
    liveOrders,
    instrumentOf: knownInstrument,
    now,
  })

/** 点下去那一刻读（快捷键、菜单用）。counts 挑哪些挂单算占用，默认全算。 */
export function ashareSellableNow(
  host: Pick<PanelHost, 'ledger'>,
  accountId: string,
  instrument: string,
  now?: number,
  counts: (order: Order) => boolean = () => true,
): Sellable | null {
  const account = readAccounts(host.ledger).find((item) => item.id === accountId)
  if (!isAsharePaper(account)) return null
  return sellableFrom(account, instrument, readFills(host.ledger), readLiveOrders(host.ledger).filter(counts), now)
}

/**
 * 卖单发出去之前再问一次：一股都卖不了时返回要显示的拒绝，能卖、买单、别的账户是 null。
 * 只减仓的单不在这里判：它不跟仓位自己的止损抢额度，占多少只有网关算得准。
 * 菜单、确认框开着的时候可卖数会变（另一张卖单占满了），所以点下去和确认下单各问一次，不用摆出来那一刻的结果。
 */
export function sellRejection(
  host: Pick<PanelHost, 'ledger'>,
  order: { account: string; instrument: string; side: Side; reduceOnly?: boolean },
  now?: number,
): { ok: false; code: 'position'; message: string } | null {
  if (order.side !== 'sell' || order.reduceOnly) return null
  const blocked = ashareSellableNow(host, order.account, order.instrument, now)?.blocked
  return blocked ? { ok: false, code: 'position', message: noSellableNote(blocked) } : null
}

/**
 * 平仓入口为什么灰着；能点是 null。被挂单占住的不灰：全平会先撤挂单，部分平仓不跟仓位自己的止损抢额度，都由网关判。
 */
export const closeBlocked = (sellable: Sellable | null): string | null =>
  sellable?.blocked && sellable.blocked !== 'reserved' ? noSellableNote(sellable.blocked) : null

/** 全平为什么不能发；能发是 null。全平卖的是整个持仓，有一股是今天买的就平不了，这时还能部分平仓。 */
export const fullCloseBlocked = (sellable: Sellable | null): string | null =>
  closeBlocked(sellable) ??
  (sellable?.t1 ? t`持仓里有今天买的，下一个交易日才能全平（A 股 T+1）；以前买的可以部分平仓` : null)

/**
 * 肯定占着额度的卖单：普通的限价、竞价单。止损和跟着仓位的止盈止损，部分平仓不跟它们抢（网关的 guardsOf），不算。
 */
const holdsShares = (order: Order): boolean =>
  (order.type === 'limit' || order.type === 'market') && exitLegOf(order) === null

/** 平仓框点确认时再查一次。部分平仓不撤挂单，普通卖单占满时也拦；数量够不够由网关下单时判。 */
export function closeConfirmBlocked(
  host: Pick<PanelHost, 'ledger'>,
  leg: { accountId: string; instrument: string },
  partial: boolean,
): string | null {
  if (!partial) return fullCloseBlocked(ashareSellableNow(host, leg.accountId, leg.instrument))
  const blocked = ashareSellableNow(host, leg.accountId, leg.instrument, undefined, holdsShares)?.blocked
  return blocked ? noSellableNote(blocked) : null
}

const noFills = (): Trade[] => []
const noOrders = (): Order[] => []

/** 同上，台账变了跟着重画。行情每动一下调用方都重画，所以只用订阅的那份快照，不是 A 股模拟盘的账户不读成交。 */
export function useAshareSellable(
  accountId: string | null | undefined,
  instrument: string | null | undefined,
  now?: number,
): Sellable | null {
  const account = useLedgerRead(readAccounts).find((item) => item.id === accountId)
  const ashare = isAsharePaper(account)
  const fills = useLedgerRead(ashare ? readFills : noFills)
  const liveOrders = useLedgerRead(ashare ? readLiveOrders : noOrders)
  const own = useMemo(
    () => fills.filter((trade) => trade.accountId === accountId && trade.instrument === instrument),
    [fills, accountId, instrument],
  )
  if (!ashare || !instrument) return null
  return sellableFrom(account, instrument, own, liveOrders, now)
}
