// SPDX-License-Identifier: AGPL-3.0-only
// 急停、平仓直接问交易所的口子，各家交易所共用：交易模块只认这里的形状，怎么读、怎么撤由各家自己写。
import type { MarginMode } from '@katanaview/ledger'
import type { Text } from '@katanaview/market/wire/message'
import type { ExchangeUnreadPart } from '@katanaview/market/wire/trading'

export type TradeOutcome<T> =
  | { kind: 'ok'; data: T }
  /** 交易所明确拒了：code 是 sCode（没有就是顶层 code），message 是它的原话（已脱敏）。 */
  | { kind: 'rejected'; code: string; message: string }
  /** 没有回话：不知道成没成。 */
  | { kind: 'unknown'; message: string }

/** 急停要读全的几样。 */
export type DirectPart = ExchangeUnreadPart

export type DirectOrder = {
  /** 交易所的委托号或算法单号。 */
  id: string
  /** 我们给的客户端号；别的程序下的是空。 */
  clientId: string
  /** 品种；认不得的写交易所的编号。 */
  instrument: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit' | 'stop'
  /** 是条件单、随单的止盈止损，不是普通委托。 */
  algo: boolean
  qty: string
  filledQty: string
  price: string | null
  /** 合约单押在哪种保证金下（tdMode）。 */
  marginMode?: MarginMode
  /** 数量是张数：合约面值没读到。 */
  contracts?: true
}
export type DirectPosition = {
  instId: string
  instrument: string
  leg: 'net' | 'long' | 'short'
  /** 带符号的张数。 */
  size: string
  /** 带符号的基础币数量；合约面值没读到是 null。 */
  qty: string | null
  avgPrice: string | null
  marginMode: MarginMode
}
export type DirectClear = {
  /** 最后一遍没读到的几样；空的才算确认过，不然下面只是已知的。 */
  missed: DirectPart[]
  /** 交易所上已经没有了的。 */
  canceled: DirectOrder[]
  /** 撤单到的时候已经成交、已经结束的。 */
  closed: (DirectOrder & { state: string })[]
  /** 撤单收下了，没能再读一遍。 */
  requested: DirectOrder[]
  /** reverse：照这时的仓位成交后最多反向（没有仓位时新开）多少。 */
  kept: (DirectOrder & { reduceOnly: boolean; reverse: string })[]
  failed: (DirectOrder & { reason: Text })[]
  positions: DirectPosition[]
}

/** 挂着的一张，和它属于哪一份仓位。 */
export type DirectPending = DirectOrder & {
  key: string
  ocoId?: string
  instId: string
  leg: 'net' | 'long' | 'short'
  /** 等触发的止盈止损，正护着仓位：平掉以后才撤，平仓没成时保护还在。 */
  guards: boolean
  /** 止盈止损是一张单时的止盈触发价；price 是止损的。 */
  takeProfit?: string
  /** 属于哪一类挂单：这一类没读到时不能说它没了。 */
  part: DirectPart
  /** 交易所自己那边认这张单要的东西，只给造它的那一家用。 */
  live: unknown
}
export type DirectLook = {
  /** 没读到的几类挂单。 */
  missed: DirectPart[]
  orders: DirectPending[]
  /** 读不到是 null。 */
  positions: DirectPosition[] | null
}

export type ExchangeDirect = {
  /** 挂着的全部单和仓位，叫它以后才读的；同时来的几个合成一次读。 */
  look(): Promise<DirectLook>
  /** 撤这几张，挂单列表里没有了才返回；撤不掉的试 ROUNDS 次、过 DROP_MS 也返回，再 look 一次就知道。 */
  drop(orders: readonly DirectPending[]): Promise<void>
  /** 这几张里还挂着的；没读到的算还挂着。只读它们所在的那几类：全读一遍要问好几次，平一次仓就会超过限速（#3636）。 */
  hanging(orders: readonly DirectPending[]): Promise<DirectPending[]>
  /**
   * 撤会开仓、加仓的单，留护着仓位的；inFlight：等还在路上的下单有结果，路上有过是 true。
   * seen 只传本次急停在同一账户读到的客户端号，推送尚未入账也能确认已送达。
   * localAlgos：网关已经在撤的算法父单（委托号或客户端号），它和它派生的单不再重复撤。
   */
  clear(
    inFlight: (seen?: ReadonlySet<string>) => Promise<boolean>,
    localAlgos?: ReadonlySet<string>,
  ): Promise<DirectClear>
  /** 只凭台账撤一张普通单（交易所读不到的时候）；撤成了是 null，没撤成是原因。 */
  cancel(order: { instrument: string; clientId: string; exchangeId: string | null }): Promise<Text | null>
  /** 现在的仓位；读不到是 null。 */
  positions(): Promise<DirectPosition[] | null>
  /** 不经台账发一张只减仓的市价单：账户通道没连着时平仓用。 */
  /** 照刚读到的这份仓位发只减仓的市价单；qty 是只平其中多少（基础币），不给是全平。 */
  close(position: DirectPosition, qty?: string): Promise<TradeOutcome<{ ordId: string }>>
  /** 直接发的这张单有结果了吗（成交、撤掉、被拒）；没问到是 false。 */
  ended(instId: string, orderId: string): Promise<boolean>
  /** 现货：这个币现在有多少（余额里分不出哪些是买来的）；读不到是 null。 */
  spot(instrument: string): Promise<{ ccy: string; available: string; total: string } | null>
}
