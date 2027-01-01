// SPDX-License-Identifier: AGPL-3.0-only
// 账户管理器和台账之间的口子，各家交易所共用：管理器把「交易所现在说了什么」交进来，网关写台账。
import type { ExchangeIdentity, VenueIncrement, VenueSnapshot } from '@katanaview/execution'
import type { DirectExchange, Order, VenueFundingCursor } from '@katanaview/ledger'
import type { ExchangeDirect } from './direct.ts'

/** 交易模块给账户管理器的接口：写入是同步的，调用方不等结果（台账没准备好时由交易模块排队）。 */
export type ExchangeLedgerSink = {
  link(identity: ExchangeIdentity, state: 'connected' | 'disconnected', hedge: boolean): void
  snapshot(identity: ExchangeIdentity, data: VenueSnapshot): void
  update(identity: ExchangeIdentity, data: VenueIncrement): void
  /**
   * 读成交以前先问：核全到哪一刻（没核全过是 null）、定没定过期初仓位、还有没有没读回来的、keys 里哪几笔已经入账。台账不可用、还没有这个账户是 null。
   * 等台账准备好、前面交的都写完才答：重启后抢在它前面问，会当成没核全过。
   */
  fillsState(identity: ExchangeIdentity, keys?: readonly string[]): Promise<FillsState | null>
  /** 连上以后先调：把「从已核全那一刻起没核全」存下来。没存进去是 false，这次不算连好。 */
  begin(identity: ExchangeIdentity, hedge: boolean, at: number): Promise<boolean>
  /**
   * 这批增量里还没有 actualSide 的括号单算法单客户端号（要去 order-algo 查的）；台账还没准备好或不可用是空。
   * 排在前面已经交出去的写入之后才答（和它们走同一条队），所以答的是它们写完以后的样子（#2341）。
   */
  unresolvedSides(identity: ExchangeIdentity, data: Pick<VenueIncrement, 'orders' | 'fills'>): Promise<string[]>
  /** 同 unresolvedSides，马上答：先把已经交出去的写完。handOver 里用。 */
  unresolvedNow(identity: ExchangeIdentity, data: Pick<VenueIncrement, 'orders' | 'fills'>): string[]
  /** 自己排着回报的账户管理器在这里登记；收到推送就直接交的不用。 */
  addSource(source: ReportSource): void
}

export type ReportSource = {
  /** 哪家交易所：账户号（<provider>:<uid>:<env>）开头是它的才归这里答，别家的账户绝不应答。 */
  readonly provider: DirectExchange
  /** 台账这边要动手（下单、关服务……）之前叫：手里还排着的回报当场全部交出来，不许等下一轮。返回交出来东西没有。 */
  handOver(): boolean
  /** 有回报没写进台账：过一会儿把挂单、仓位和成交重新报一份。 */
  reread(): void
  /** 直接问交易所、直接撤单平仓的口子；ref 不是接着的这个账户是 null。连没连着都给。 */
  direct(ref: string): ExchangeDirect | null
  /** 正常下单的路现在通不通：账户通道连着、品种目录也读到了。ref 是问哪个台账账户；不给就是问全部连着的。 */
  ready(ref?: string): boolean
}

/** 台账里还挂着、已经发给交易所的一张；clientId 空的是别处下的单。 */
export type OpenInLedger = { clientId: string; order: Order }

export type FillsState = {
  checkedTo: number | null
  fundingCheckedTo: number | null
  fundingCursor: VenueFundingCursor | null
  transferCheckedTo: number | null
  transferCursor: VenueFundingCursor | null
  baselined: boolean
  unread: boolean
  booked: string[]
  /** 台账里这个账户下过单的品种，live 是还挂着单的。有的交易所历史委托和成交只能一个品种一个品种地问，靠它知道问谁。 */
  instruments: { live: string[]; all: string[]; open: OpenInLedger[] }
}

/** 数字写成不带指数的十进制字符串（台账只认普通十进制写法）。 */
export function decimalOf(value: number): string {
  const text = String(value)
  // 带指数、小数超过 20 位的才要它来写：toLocaleString 每次都新建格式器，成交成批到时光它就要几百毫秒
  return /e|\.\d{21}/.test(text)
    ? value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })
    : text
}
