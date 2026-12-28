// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { D, dec, parseDec, type Account, type Dec, type PositionMode, type Side } from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { Text } from '../../i18n/text'
import type { TopOfBook } from '../kit/order/order-ticket-offset'

// 下单面板照 OKX 网页交易页右侧下单区（用户 2026-12-18：「DOM 梯子、下单面板建议跟 OKX 做结合」「TradingView 容易下错单」）：
// 开仓 | 平仓两个页签，底下开多 / 开空（平仓页是平空 / 平多）两颗按钮并排，按钮上直接写方向和数量，不先选方向再提交。
// 出处（2026-12-18 读）：OKX 帮助中心 Basic Order Types（只减仓、高级限价 Post Only / FOK / IOC，「持仓页的止盈止损、平仓、全平默认只减仓」）、
// How do I modify TP/SL（触发价按最新价或标记价）、Futures margin calculation rules（按成本 = 填初始保证金，单向持仓不支持）。
// 对手价 / 排队价的口径照 Binance 帮助中心 BBO：对手价是对面一档（买看卖一、卖看买一），排队价是自己这边一档；OKX 自己的页只写了「BBO」，待核对。

/** 开仓页下新仓位（可以带止盈止损）；平仓页只减仓（网关拒会加仓或开反向的单）。 */
export type TicketAction = 'open' | 'close'

export const ACTIONS: readonly (readonly [TicketAction, Text])[] = [
  ['open', msg({ message: '开仓', context: 'ticket action' })],
  ['close', msg({ message: '平仓', context: 'ticket action' })],
]
export const isAction = (value: unknown): value is TicketAction => value === 'open' || value === 'close'

/**
 * 按账户的持仓模式排版（OKX：开平仓模式有开仓 | 平仓页签，单向持仓是买入 / 卖出加「只减仓」勾选）：
 * hedge（双向持仓）= tabs；净持仓的合约 = reduce；现货、股票两样都没有。模式读账户（OKX 账户由回报同步，模拟盘默认净持仓）。
 */
export type TicketLayout = 'tabs' | 'reduce' | 'plain'
export const layoutOf = (margin: boolean, mode: PositionMode): TicketLayout =>
  !margin ? 'plain' : mode === 'hedge' ? 'tabs' : 'reduce'

/** 只减仓的单这一边下不下得了：没有那一边的仓位、超过能减的量，返回原因类别；放行是 null。 */
export function reduceBlock(room: Dec, qty: Dec | null): 'none' | 'over' | null {
  if (room.isZero()) return 'none'
  return qty && qty.gt(room) ? 'over' : null
}

/** 价格快选：最新价填进框；对手价、排队价是「跟盘口走」的模式，两颗按钮各取自己那一边，框里不写死一个数。 */
export type BboMode = 'counter' | 'queue'
export type PricePick = 'last' | 'mid' | BboMode

export const PRICE_PICKS: readonly (readonly [PricePick, Text])[] = [
  ['last', msg({ message: '最新', context: 'price pick' })],
  ['mid', msg`中间价`],
  ['counter', msg({ message: '对手价', context: 'price pick' })],
  ['queue', msg({ message: '排队价', context: 'price pick' })],
]

/** 点击时取一次买卖中间价，不跟价。按品种最小跳动取最近一档，恰好半跳照订单面板 ticksFrom 四舍五入。 */
export function midpointPrice(book: TopOfBook | null, tick: string): string | null {
  const bid = book?.bid
  const ask = book?.ask
  const step = parseDec(tick)
  if (
    bid == null ||
    ask == null ||
    !Number.isFinite(bid) ||
    !Number.isFinite(ask) ||
    bid <= 0 ||
    ask < bid ||
    !step?.gt(0)
  )
    return null
  const value = dec(String(bid)).plus(String(ask)).div(2).div(step).integerValue(D.ROUND_HALF_UP).times(step)
  return value.gt(0) ? value.toFixed() : null
}

/** 对手价 / 排队价落到这一边的价：对手价买看卖一、卖看买一；排队价买看买一、卖看卖一。那一档没有是 null。 */
export function bboPrice(mode: BboMode, side: Side, book: TopOfBook | null): string | null {
  const ask = mode === 'counter' ? side === 'buy' : side === 'sell'
  const quote = ask ? book?.ask : book?.bid
  return quote !== null && quote !== undefined && quote > 0 ? String(quote) : null
}

/**
 * 按钮上的方向名：永续开仓「开多 / 开空」、平仓「平多 / 平空」（照 OKX），现货是「买入 / 卖出」。
 * 平多是卖、平空是买：平仓页的卖钮是平多。
 */
export function actionName(action: TicketAction, side: Side, margin: boolean): Text {
  if (!margin) return side === 'buy' ? msg`买入` : msg`卖出`
  if (action === 'open') return side === 'buy' ? msg`开多` : msg`开空`
  return side === 'sell' ? msg`平多` : msg`平空`
}

/** 表单里的确认、价格、提示只属于这一账户和品种；盘口更新不参与标识。 */
export const ticketKey = (account: string, instrument: string) => JSON.stringify([account, instrument])

/** 交易所 DEMO 的可用额只从本账户的币种快照读取，网关的本机保证金估算不提供它。 */
export function demoMarginAvailable(
  account: Pick<Account, 'currency' | 'external' | 'venue' | 'source'>,
  instrument: { venue: string; quote: string },
): string | null {
  if (
    account.source !== 'sim' ||
    account.venue?.link !== 'connected' ||
    !account.venue.baselined ||
    account.external?.provider.toUpperCase() !== instrument.venue ||
    account.currency !== instrument.quote
  )
    return null
  return account.venue.balances?.items.find((item) => item.ccy === account.currency)?.available ?? null
}

/** 账户保证金已扣掉持仓与挂单占用。缺读数时不以余额或旧单估算代替。 */
export function paperMarginAvailable(
  account: Pick<Account, 'id' | 'currency'>,
  snapshot: Pick<AccountMarginView, 'accountId' | 'currency' | 'fundsKnown' | 'available'> | null,
): string | null {
  if (!snapshot?.fundsKnown || snapshot.accountId !== account.id || snapshot.currency !== account.currency) return null
  return snapshot.available
}

/**
 * 加密模拟盘现货票据的钱：free 是服务算的、买入真能花的（合约押着的不能花）。KatanaUI 的票据买卖共用一个可用数，
 * 手里有这个币时压低它会挡住卖出，那时仍给余额。capped 是比余额少时要另外写出来的数。
 */
export function paperSpotFunds(
  balance: string | null,
  free: string | null,
  held: boolean,
): { available: string | null; capped: string | null } {
  return {
    available: held ? balance : free,
    capped: free !== null && balance !== null && dec(free).lt(dec(balance)) ? free : null,
  }
}

/** 平仓页这一颗按钮能平多少：卖钮平多头、买钮平空头；没有那一边的仓位是 0。held 是净持仓（多正空负）。 */
export function closable(side: Side, held: Dec | null): Dec {
  if (!held) return dec('0')
  if (side === 'sell') return held.gt(0) ? held : dec('0')
  return held.lt(0) ? held.abs() : dec('0')
}
