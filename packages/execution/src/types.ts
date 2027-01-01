// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Account,
  AutoStop,
  ExitMark,
  AccountSource,
  Dec,
  InstrumentSpec,
  MarginMode,
  Order,
  SliceMethod,
  OrderState,
  OrderType,
  SellableTrade,
  Side,
  TradePricing,
  TriggerPxType,
} from '@katanaview/ledger'
import type { JudgePrices } from './judge-price.ts'
import type { MarkSource } from './margin.ts'
import type { Amendment, BracketChange, Checked } from './order-rules.ts'

// Execution Gateway 与场所（venue）的公共类型（决策记录 0016）。

/** 下单请求。数量、价格都是十进制字符串（同台账，决策记录 0014）。 */
export type OrderRequest = {
  slice?: SliceMethod | undefined
  account: string
  /** 可选：写了就必须是账户绑定的场所（回放账户只能是 replay），对不上就拒。 */
  venue?: string
  instrument: string
  side: Side
  type: OrderType
  qty: string
  /** limit、stop_limit 的限价。 */
  price?: string | null
  /** stop、stop_limit 的触发价。 */
  stopPrice?: string | null
  /**
   * 括号单：随这张入场单一起挂的止盈（限价）与止损（止损市价），方向与入场相反，数量跟着入场单已成交的量走，二选一（OCO）。
   * 跟挂着以后再挂（网关的 setBrackets）是同一套腿：同样的备注、parentId、按场所选的接法。
   */
  takeProfit?: string | null
  stopLoss?: string | null
  autoStop?: AutoStop | undefined
  /** 止盈、止损的触发价看哪种价（场所有哪几种见 Venue.triggerPxTypes）；不给是最新价。 */
  takeProfitTrigger?: TriggerPxType | null
  stopLossTrigger?: TriggerPxType | null
  /** 有效期（#407 第 7 条）；不给是 GTC。能选哪几种由账户绑的场所给出（Venue.tifs），回放场所只有 GTC。 */
  tif?: Tif
  /**
   * 只减仓（下单面板的「平仓」页签）：网关按台账里的持仓判，这张单会加仓或开出反向仓位就拒；放行后场所照只减仓发（OKX 的 reduceOnly）。
   * 不能带止盈止损。
   */
  reduceOnly?: boolean
  /** 任意委托互撤组编号（ATAS #843 OCO 组）：同账户同组任一单全部成交时自动撤掉其余同组活跃单。 */
  ocoGroupId?: string | null
  /** 触发即平仓（ATAS #843 Close-on-Trigger）：以净仓为上限平仓并在触发成交时撤掉同品种竞争性非保护挂单。 */
  closeOnTrigger?: boolean
  comment?: string
}

/**
 * 有效期：GTC 撤销前有效、IOC 立即成交否则撤、FOK 全部成交否则撤、post_only 只做 maker（会吃单就撤）；
 * at_open 次日开盘、at_close 今日收盘（#3044，只有 A 股模拟盘的市价单能选：按集合竞价价成交，见 paper-orders.ts）。
 */
export type Tif = 'GTC' | 'DAY' | 'IOC' | 'FOK' | 'post_only' | 'at_open' | 'at_close'
export const TIFS: readonly Tif[] = ['GTC', 'DAY', 'IOC', 'FOK', 'post_only', 'at_open', 'at_close']

/** 拒绝的原因，界面与测试按它分；message 是给人看的。 */
export type RejectCode =
  | 'locked'
  | 'actor'
  | 'account'
  | 'venue'
  | 'ended'
  | 'invalid'
  | 'position'
  | 'unknown'
  | 'ledger'
  | 'risk'
  /** 引擎来的单没有实例编号、实例不存在，或实例的状态不许这张单（#1490）。 */
  | 'instance'
  /** 超过实例额度：最大仓位或单笔名义（#1490）。 */
  | 'budget'
  /** 保证金不够（开仓、降杠杆），或算不出（缺最新价）；决策记录 0026。 */
  | 'margin'

/**
 * 给用户看的文字的消息描述符（#1537、#1540）：包不引 Lingui 运行时，文字写成带 i18n 注释（行内块注释，内容是 i18n）的 `{ id, message }`，
 * Lingui 的抽取器照样抽进文案目录，应用里渲染时用 `i18n._(描述符)` 翻。id 以 `execution.` 开头，必须是字符串字面量；message 是中文源文，占位符写 `{名字}`。
 * values 的值可以又是一条消息（如风控拦下的原因嵌在「风控拦下：…」里），应用侧先翻里层再填进外层。
 * 形状同 `@katanaview/ledger` 的 Message，台账返回的消息可以直接放进网关的结果。
 */
export type Message = {
  readonly id: string
  readonly message: string
  readonly values?: Readonly<Record<string, string | number | Message>>
}

export type GatewayResult =
  | {
      ok: true
      message?: Message
      pending?: true
      id?: string
      ids?: string[]
      /** 全撤（order.cancelAll）：已撤、发给交易所还没确认、没撤成、锁着时留下的保护单，各几张。 */
      counts?: { canceled: number; requested: number; failed: number; kept: number }
    }
  /** ids：几份仓位只办成一部分时，已经发出去的那几张。 */
  | {
      ok: false
      message: Message
      code: RejectCode
      rule?: string
      ids?: string[]
      partial?: { live: string[]; unknown: string[]; unrestored: string[] }
    }

export const reject = (code: RejectCode, message: Message, rule?: string): Extract<GatewayResult, { ok: false }> =>
  rule === undefined ? { ok: false, code, message } : { ok: false, code, message, rule }

// ---- 回放的数据来源 ----

/** 回放到的一笔真实逐笔成交（形状取自图表包的 Trade，价格与数量是数据源给的数字）。 */
export type MatchingBook = {
  match: (
    account: string,
    limits: { id: string; side: 'buy' | 'sell'; price: number; qty: number; seq: number }[],
    available: number,
    fill: (id: string, qty: number) => number,
  ) => void
  sweep: (
    account: string,
    side: 'buy' | 'sell',
    limit: number | null,
    qty: number,
    fill: (price: number, amount: number) => number,
  ) => void
}
export type QueueOrders = () => Map<string, Parameters<MatchingBook['match']>[1]>
export type RawPrint = {
  mbo?: MatchingBook
  id: string
  time: number
  price: number
  amount: number
  side: 'buy' | 'sell' | 'unknown'
  /** 这笔成交前的买一、卖一价。 */
  bid?: number
  ask?: number
  /** 这笔成交时的标记价（数据源有才给）；止盈止损选标记价触发时用，没有就按最新价。 */
  mark?: number
  /** 断开前最后一条标记价，新的一条还没到：不拿来估值，只在算可用保证金、日亏时比谁亏得多。 */
  oldMark?: number
  /** 只跟 reference 一起：成交逐笔断开过、新的一笔还没来，这个最新价和买卖一不是现在的。 */
  oldTrades?: true
  /** 只当最新价看，不撮合：不是当天的、停牌的报价；回放里是订阅那一刻图上看到的价。 */
  reference?: true
  /** 只给下单前预估的副本（account-copy.ts）用：这一笔只撮合这一张单。 */
  only?: string
}

/** 回放到的一根已收盘的最细 K 线（按 K 线估算时撮合用，#394）：time 开盘时刻，end 收盘时刻（不含）。 */
export type RawBar = {
  /** 只当最新价看，不撮合：订阅那一刻图上看到的价。 */
  reference?: true
  time: number
  end: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * 回放撮合的保真度（#394，决策记录 0032）：tick 按真实逐笔撮合；bar 这一段没有逐笔，按已收盘的最细 K 线估算。
 * 一次回放交易开账户时定下来，整段不变（中途切换会让同一个账户的成交口径不一致）。
 */
export type ReplayFidelity = 'tick' | 'bar'

/**
 * 撮合用的行情现在怎么样（null 是跟得上）：loading 第一次取数还没回来、不知道有没有；none 回放时刻这里没有成交数据；
 * failed 取不到，detail 是原因；behind 还在取、落后于回放时刻。
 */
export type ReplayFeedState = { state: 'loading' | 'none' | 'behind' } | { state: 'failed'; detail: string } | null

/**
 * 回放场所向外要的东西：现在回放到哪一刻、回放变了通知我、某品种这一段回放能按什么撮合、回放到的逐笔成交或已收盘的 K 线。
 * 不认回放的界面与时钟的实现（#251 会改它们）；应用里的接法在 replay-port.ts。
 */
export type ReplayPort = {
  /** 现在的这一段回放与它回放到的时刻（毫秒）；没在回放是 null。 */
  current: () => { session: number; time: number } | null
  /** 回放开始、停止、换段、放完时通知；返回取消订阅函数。 */
  subscribe: (listener: () => void) => () => void
  /** 第 session 段回放里某品种在回放到的这一刻有没有逐笔：有是 tick，没有（数据源取不到这么早的）是 bar。 */
  fidelity: (session: number, instrument: string) => ReplayFidelity
  /** 只给下单前预估的副本：真账户按 K 线估算，限价单提交时不知道现在的价，都是挂单。 */
  barCopy?: true
  /**
   * 第 session 段回放里某品种的逐笔成交：交 (after, 当下的回放时刻] 之间的，按批推，批内升序，不重不漏。
   * through 是这一批以后已经交到哪一刻（这一批可以是空的）；只有参考价的那一批不给。返回取消订阅函数。
   */
  tape: (
    session: number,
    instrument: string,
    onPrints: (prints: RawPrint[], through?: number) => void,
    onState: (state: ReplayFeedState) => void,
    after: number,
    resting?: QueueOrders,
  ) => () => void
  /** 同 tape，交的是已收盘的最细 K 线（按 K 线估算用）：收盘时刻在 (after, 当下的回放时刻] 之间的。 */
  bars: (
    session: number,
    instrument: string,
    onBars: (bars: RawBar[], through?: number) => void,
    onState: (state: ReplayFeedState) => void,
    after: number,
  ) => () => void
}

// ---- 场所 ----

export type VenueOrderIn = {
  slice?: NonNullable<Order['slice']>
  /** 台账里这张委托的 id。 */
  id: string
  accountId: string
  instrument: string
  side: Side
  type: OrderType
  qty: string
  price: string | null
  stopPrice: string | null
  /** 止盈止损腿的触发价看哪种价；不给是最新价。 */
  triggerPxType?: TriggerPxType
  /** 括号单的出场单指着它的入场单；保护单（持仓上的止盈止损）二选一，后加的指着组里的第一张。 */
  parentId: string | null
  /** bracket：出场额度受入场单已成交量限制，一边成交完另一边撤；oco：二选一，谁成交完另一张撤，额度就是自己的量。 */
  link: 'bracket' | 'oco' | null
  /** 有效期，不给是 GTC。 */
  tif?: Tif
  /**
   * 只减仓（#407 第 5 条）：网关按台账里的持仓判出来的，这张单只会减少已有的仓位。交易所场所照原样发给交易所（OKX 的 reduceOnly），
   * 不让它在持仓已经变了（比如被止损打掉）时反向开仓。
   */
  reduceOnly?: boolean
  /** 任意委托互撤组编号（ATAS #843 OCO 组）。 */
  ocoGroupId?: string
  /** 触发即平仓（ATAS #843 Close-on-Trigger）。 */
  closeOnTrigger?: boolean
  /**
   * 反手的市价单（模拟盘、回放）：它还在成交时，原来的止盈止损不参与撮合。两边挤在同一笔里都成交的话会多开一份反向仓；
   * 反手被撤掉以后止盈止损接着生效。
   */
  flips?: boolean
  /**
   * 交易所现货把撤掉的止盈止损按原样挂回：这张单不单独下，和里面写的一起是一项条件单（两边都有就是二选一）。这张单自己是其中一边。
   */
  oco?: NonNullable<VenueOrderIn['bracket']>
  /**
   * 双向持仓账户里这张单作用在哪条腿上（开多 = buy + long，平多 = sell + long，开空 = sell + short，平空 = buy + short）。
   * 净持仓账户和回放账户是 null / 不给。
   */
  posSide?: 'long' | 'short' | null
  /** 平仓、反手：这份仓位押在哪种保证金下（同一个合约的全仓、逐仓是两份）。不给就照账户记着的设置。 */
  marginMode?: MarginMode
  /**
   * 括号单的止盈止损随入场单一起发给交易所（OKX 的 attachAlgoOrds，#407 第 6 条），只在场所声明 nativeBracket 时给：
   * 出场两张单的台账委托号在这里，场所不再对它们单独 submit。
   */
  bracket?: {
    takeProfit?: { id: string; price: string; triggerPxType?: TriggerPxType }
    stopLoss?: { id: string; stopPrice: string; triggerPxType?: TriggerPxType }
  }
}

/** 恢复一段留在台账里的挂单（接着上次的回放交易继续）：场所按这些重建委托。 */
export type VenueRestoreIn = VenueOrderIn & {
  /** DAY 委托按原始创建日过期，改价和服务重启不顺延。 */
  createdAt?: number
  /** 括号单的入场单已经结束时也要交给场所（出场额度要看它成交了多少），这时它不在场上。 */
  state: OrderState
  filledQty: string
  /** 逐笔累计的成交金额。均价已经舍入，不能用它恢复金额。 */
  cost: Dec
  /** 已经成交过几笔（成交号接着数）。 */
  fills: number
  /** 集合竞价单（#3044）：已经顺延了几次（过程里 deferred 的条数），从哪一刻起算它等的下一次（最后一次顺延或下单的时刻）。 */
  deferrals?: number
  auctionSince?: number
  /** 从哪一刻之后的行情起撮合它（下单、最后一次改价的时刻）：接回来补退出期间的行情时，早于它的不吃。只有回放给。 */
  activeFrom?: number
  /** 同价时的先后（见 Order.queue）。只有回放给。 */
  queue?: number
  /** 限价单是吃单还是挂着，提交（或改价）时定的（见 Order.crossing）；没有是还没定。 */
  crossing?: boolean
  /** 接回时判断不了是不是只减仓（顶层的单，找不到下单意图）：false。接回的调用方据此不接、撤掉（#3047 评审）。 */
  reduceOnlyKnown?: boolean
}

export type VenueFill = {
  accountId: string
  orderId: string
  /** 这张委托的第几笔成交，从 1 数；和委托 id 一起当成交号。 */
  index: number
  instrument: string
  side: Side
  price: string
  qty: string
  time: number
  liquidity: 'maker' | 'taker'
  /** 成交价的来历（模拟盘给，#3044）：按哪个价成交、滑点前的价、当时的比例滑点。 */
  pricing?: TradePricing
  /** 强平费（强平的成交才有，#3260）。 */
  liquidationFee?: string
}

export type VenueOrderChange = {
  slice?: NonNullable<Order['slice']>
  orderId: string
  state: OrderState
  filledQty: string
  avgPrice: string | null
  /** 结束了（成交完、撤了、过期）才有。 */
  endedAt: number | null
  comment?: string
  /** 改过价或量时带上。 */
  qty?: string
  price?: string | null
  stopPrice?: string | null
  triggerPxType?: TriggerPxType
  exit?: ExitMark
  /** 交易所给的委托号（场所收到交易所的回执时带上）。 */
  exchangeOrderId?: string
  /** 改价以后重新排队的时刻（只有回放给，见 Order.activeFrom）。 */
  activeFrom?: number
  /** 重新排队后的号（只有回放给，见 Order.queue）。 */
  queue?: number
  /** 限价单现在是吃单还是挂着（见 Order.crossing）；null 是改了价、还没定。回放、模拟盘的限价单才有。 */
  crossing?: boolean | null
  /** 场所把这张单顺延了一次（#3044）：原因，记进委托的过程（deferred）。 */
  deferred?: string
}

/**
 * 场所的一批动静：这些成交，以及这些委托的状态变了。Gateway 负责把它写进台账。
 * 异步场所（交易所，网络请求）另有两项：unverified 这些委托发出后没有收到回话，标「待核实」（不自动重发）；
 * settled 这些委托的请求有了结果（回执、被拒、核实完），在途记录可以清了。回放场所不用这两项。
 */
export type VenueUpdate = {
  fills: VenueFill[]
  orders: VenueOrderChange[]
  /** 本机永续已经逐张写入成交，这里合并回报委托变化和成交事件。 */
  tradesRecorded?: true
  unverified?: string[]
  settled?: string[]
  /** 自动改单已确认或核实完毕。 */
  amended?: string[]
  /** 没改成（被拒，或核实后没生效）的改单和已确认结果的原生括号修改，均用入场单或独立单编号。 */
  amendRejected?: string
  bracketSettled?: string
  /** 撤单没成的原因：live 是查过了确实还挂着，不写是不知道还在不在、或者不是我们撤掉的。交易所说已经成交的不算，等它的回报。 */
  cancelFailed?: { orderId: string; why: string; live?: boolean }[]
  /** 我们发的撤单成了，又查过一次：交易所说这些单确实撤掉了，没有触发、一点没成交。 */
  cancelConfirmed?: string[]
}

/** 场所手上一个品种现在的价：最新价、最近一笔带的买一卖一与标记价；没有的是 null。 */
export type MarketNow = {
  last: string
  bid: string | null
  ask: string | null
  mark: string | null
  /** 断线后作废的标记价（RawPrint.oldMark）。 */
  oldMark?: string | null
  /** 最新价和买卖一不是现在的（RawPrint.oldTrades）。 */
  oldTrades?: boolean
  /** 行情断开了：这个价停在哪一刻；还在走是 null。 */
  stoppedAt?: number | null
}

export type AccountVenueConfig = {
  /** 市价单与止损单成交价上加的跳数（买加卖减），第一版默认 0。 */
  slippageTicks: number
  /** 成交价刚好在限价上算不算成交，默认不算（要穿过）。 */
  limitTouchFills: boolean
  /** 按逐笔撮合还是按 K 线估算（#394）。 */
  fidelity: ReplayFidelity
}

export const DEFAULT_VENUE_CONFIG: AccountVenueConfig = { slippageTicks: 0, limitTouchFills: false, fidelity: 'tick' }

/**
 * ok 只表示「场所收下了」。pending 为真是异步场所：请求已经发出去、还没有回话，结果以后经 onUpdate 回来，
 * 在途记录要等 VenueUpdate.settled 才清（回放场所同步撮合，没有这一项）。
 */
export type VenueResult = { ok: true; pending?: true } | { ok: false; code: RejectCode; message: Message }

// ---- 模拟盘（#1108）----

/**
 * 模拟盘场所要的实时行情：现在几点（服务的时钟）、某品种的逐笔成交（没有逐笔的品种由服务用实时行情的最新价合成）。
 * 撮合复用回放场所（matching.ts），回放的「段」在这里恒是 1，时间就是服务时钟。
 */
export type PaperFeed = {
  bookQuote?: (instrument: string, account: string) => { bid: number | null; ask: number | null } | undefined
  now: () => number
  /** 判强平用的价（judge-price.ts）；不给就不强平。 */
  judge?: JudgePrices
  /** 按批推，批内升序，从订阅那一刻起不重不漏；行情断开、恢复时 onState 说一声；返回取消订阅函数。 */
  tape: (
    instrument: string,
    onPrints: (prints: RawPrint[]) => void,
    onState?: (up: boolean) => void,
    resting?: QueueOrders,
  ) => () => void
}

/**
 * 模拟盘的 A 股规则与品种归属（规则表在市场包，执行包不引它，所以由服务交进来）。
 * ashare：A 股账户下单前要的情形（held、fills、reserved 由场所按台账与挂单交进来，可卖由服务用台账包的 sellableOfTrades 算，
 * 跟仓位表读同一个函数）；拿不到（行情还没到）返回原因。
 * sealed：这个价上品种是不是封在涨停（买单只排队）或跌停（卖单只排队）；不是 A 股、没有涨跌停是 null。
 * market：这个品种属于哪个市场，认不得是 null（账户只能交易自己市场的品种）。
 */
export type PaperRules = {
  market: (instrument: string) => 'ashare' | 'crypto' | null
  ashare: (input: {
    instrument: string
    now: number
    held: number
    needLimits?: boolean
    /** 这个账户在这个品种上的全部成交，按先后排好（批次按买入交易日记、卖出按 FIFO 消耗）。 */
    fills: readonly SellableTrade[]
    /** 还挂着的卖单的未成交数量。 */
    reserved: string
  }) => { ok: true; context: AshareContext } | { ok: false; code: RejectCode; message: Message }
  /**
   * now 那个交易日能卖的数量（T+1：当天买的不算，不减挂单占用）；没有这条限制是 null。
   * 撮合用它封卖单：今天买的股当天到了止盈止损价也不触发（#3490）。
   */
  settled: (
    instrument: string,
    now: number,
    fills: readonly SellableTrade[],
  ) => { qty: string; /** now 是哪个交易日（YYYY-MM-DD）。 */ day: string } | null
  sealed: (instrument: string, price: number, now: number) => 'up' | 'down' | null
  /** 这一刻的涨跌停价（#3044：滑点封顶、集合竞价判一字板用）；不是 A 股、没有涨跌幅、还没有昨收是 null。不给就不封顶。 */
  limits?: (instrument: string, now: number) => { up: number; down: number } | null
  /**
   * 下一次集合竞价（#3044）：after 这一刻之后（不含）的第一个开盘（kind open，连续竞价开始的 9:30）或收盘（close，收盘集合竞价结束的 15:00），
   * day 是那个交易日（交易所当地 YYYY-MM-DD），at 是那一刻。不是 A 股是 null。不给就不收集合竞价单。
   */
  auction?: (
    instrument: string,
    kind: 'open' | 'close',
    after: number,
  ) => { day: string; at: number; /** 这一次集合竞价开始的时刻；不给当成 at。 */ from?: number } | null
}

/** 场所读台账的只读句柄（场所不能写台账：写只有网关经适配器写入口）。 */
export type VenueLookup = {
  /** 台账委托号对应的交易所客户端委托号（clOrdId，`client-order-id.ts`）：算法在网关这边，场所不自己引网关。 */
  clientId: (orderId: string) => string
  order: (orderId: string) => Order | undefined
  /** 这个账户在这个品种上的净持仓数量（十进制字符串，空仓 "0"）。 */
  net: (accountId: string, instrument: string) => string
  /** 这个账户在这个品种上的成交，按先后排好（模拟盘算 T+1 可卖用）。 */
  fills: (accountId: string, instrument: string) => SellableTrade[]
  account: (accountId: string) => Account | undefined
  /** 这个账户里还没结束的委托（场所对账、重连后核实用）。 */
  liveOrders: (accountId: string) => Order[]
  /** 计算挂卖占用时还要读取已结束的买单和部分成交后撤销的腿。 */
  ordersOf: (accountId: string) => Order[]
  /** 括号单的出场单：同一张入场单挂出来的全部止盈止损子单，含已结束的（传其中任何一张的号）；不是括号单的子单是空数组。 */
  legsOf: (orderId: string) => Order[]
  /** 待核实的委托（发出后没收到回话、还没结束），所有账户；重启后留下的与这次运行里超时的都在。 */
  unverified: () => Order[]
}

/** 场所的装配口：网关造场所时调它，把读台账的句柄交进去（场所只被网关建，single-entrance.test.ts 守着）。 */
export type VenueFactory = (lookup: VenueLookup) => Venue

/**
 * 场所提供 A 股规则所需的情形，网关统一交给 order-rules.ts 判断。
 * 规则表在市场包（rules-cn.ts，出处写在那里），执行包不引市场包，所以由服务里的场所把用到的几项交进来。
 */
export type AshareContext = {
  /** 申报数量：最少 min，超过 min 的部分按 step 递增，单笔最多 max（不写不限）；单位股。 */
  lot: { min: number; step: number; max?: number }
  /** 最小变动价位。 */
  tickSize: string
  /** 现在在交易日的哪一段；不收单的段（午休、盘后固定价格交易、休市）由规则拒。 */
  phase: 'open_auction' | 'continuous' | 'break' | 'close_auction' | 'after_hours' | 'closed'
  /** T+1：当天买入的当天不能卖；T+0 不限。 */
  settlement: 'T+0' | 'T+1'
  /** 当天的涨停价与跌停价（券商柜台给的，不是自己按前收盘算的）。 */
  limits: { up: string; down: string }
  /** 场所自己撮合（模拟盘）：市价单、止损单也收，不止限价单；QMT 只发限价单所以不设。 */
  localOrders?: boolean
  /** 账户在这个品种上的持仓与可用数量（T+1 下当天买入的不在可用里；已经挂着的卖单占的量也扣掉）。 */
  held: string
  /** 其他有效挂卖的待成交量，不含今日买入的交收限制。 */
  reserved: string
  sellable: string
}

/**
 * 执行场所：一种地方的撮合与账户（回放场所；以后的实盘接同一个接口，界面不改）。
 * 只有 Gateway 能调用它（依赖规则 execution-venues-only-via-gateway）。
 */
export type VenueQuote = {
  /** 盘口（买一、卖一）。 */
  book: { bid: string; ask: string; time: number } | null
  /** 最新成交价。 */
  last: { price: string; time: number } | null
  /** 标记价。 */
  mark: { price: string; time: number } | null
}

export type Venue = {
  readonly id: string
  /** 账户的 external.provider 要对上才用这个场所（QMT 是 'qmt'）；不给是回放与 OKX 这类按来源认的场所。 */
  readonly provider?: string
  /** 这种场所服务哪种来源的账户（回放场所服务 replay 账户）。 */
  readonly source: AccountSource
  /** 本地撮合事务失败后，返回该场所的停机原因。 */
  stopped?(): Message | null
  /** 这个场所支持的有效期（#407 第 7 条）；不给只有 GTC。 */
  readonly tifs?: readonly Tif[]
  /** 能不能原地改单（改价、改量）；不给按能算。QMT 只能撤了重下，声明 false；界面据此决定拖单改价走改单还是撤了重下（#1702）。 */
  readonly amendInPlace?: boolean
  /** 括号单的止盈止损由交易所侧挂（随入场单的 bracket 一起发），网关不对出场单单独 submit。回放场所自己模拟，不声明。 */
  readonly nativeBracket?: boolean
  /** 单上的 reduceOnly 这个场所真的会执行（触发时最多平到没有仓位）。不声明的，急停不能说它的单只减仓（#1991）。 */
  readonly reduceOnly?: boolean
  /**
   * 挂着的入场单后挂止盈止损（setBrackets）这个场所怎么接：不给是场所自己认 parentId + link: 'bracket'（回放、模拟盘），
   * 或声明了 nativeBracket 的走 amendBracket；emulate 由网关代管（腿先留在台账，入场单成交才按成交量发只减仓单，二选一由网关收）；
   * none 不能挂（QMT：柜台没有条件单，T+1 当天也平不了）。
   */
  readonly brackets?: 'emulate' | 'none'
  /** 止盈止损的触发价能看哪几种价；不给只有最新价。模拟盘：最新价与标记价（没有标记价按最新价）；OKX：最新价、标记价、指数价。 */
  readonly triggerPxTypes?: readonly TriggerPxType[]
  /**
   * 改随入场单挂在交易所侧的那一对止盈止损（OKX amend-order 的 attachAlgoOrds）：给价是加或改那一边，null 是删那一边，不给不动。
   * 只对下单时就带了 bracket 的入场单可用（OKX 51538：下单时没带 attachAlgoOrds 的单不能再带），没带过的网关代管。
   */
  amendBracket?: (entryId: string, legs: Checked<BracketChange, 'bracket'>) => VenueResult & { update?: VenueUpdate }
  /** 这个账户现在能不能在这里下单；不能返回原因（来源对不上、绑定的回放已经结束……）。 */
  check: (account: Account) => { ok: true } | { ok: false; code: RejectCode; message: Message }
  /** 场所的当前时刻（毫秒）；没有返回 null。 */
  now: (account: Account) => number | null
  /**
   * 下单前（网关校验之后、写台账之前）场所自己的数量与价格规则，不合法就拒并说明（OKX 永续的张数要是 lotSz 的整数倍，#407）。
   * 不给就没有额外规则。
   */
  validate?: (
    order: { instrument: string; side: Side; type: OrderType; qty: string; price: string | null; tif: Tif },
    account: Account,
    amendment?: { quantityChanged: boolean },
  ) => { ok: true } | { ok: false; code: RejectCode; message: Message }
  /** 这个账户自己的数量步长与最小量（基础币）：同一个品种，交易所的模拟盘与实盘可以不同（#3546）。不给或 null 就用台账里那份。 */
  lot?: (account: Account, instrument: string) => Pick<InstrumentSpec, 'qtyStep' | 'minQty'> | null
  /**
   * A 股通道（#1697）：给下单前的 A 股规则判断要的情形。不给就不判（回放、OKX）。
   * 拿不到（涨跌停价还没取到、品种不认得）返回原因，网关拒单并说明，不猜。
   */
  ashare?: (
    account: Account,
    instrument: string,
    /** 下单的有效期：at_open 的单按它要成交的那一刻（下一个开盘）判时段与 T+1 可卖（#3044）。 */
    tif?: Tif,
    /** 不算进可卖占用的挂单：平仓时仓位自己的止盈止损（平掉以后才撤）。 */
    exempt?: ReadonlySet<string>,
    needLimits?: boolean,
  ) => { ok: true; context: AshareContext | null } | { ok: false; code: RejectCode; message: Message }
  configure: (accountId: string, config: AccountVenueConfig) => void
  /** 场所不接受独立保护腿之间的二选一联动时，预检直接返回该原因。 */
  readonly unsupportedOcoLink?: Message
  /**
   * 这个品种不能随单带止盈止损、也不能同时挂一对：返回原因，能就是 null。
   * 币安现货是这样：手续费从买到的币里扣，按成交量挂的卖单不够卖；一对各冻结一份余额，也挂不上第二张。
   */
  readonly noLinkedExits?: (instrument: string) => Message | null
  submit: (order: Checked<VenueOrderIn, 'submit'>, account: Account) => VenueResult
  /** 这张算法单是否正在改价或核实回执（包括同组另一条腿）。 */
  amending?: (orderId: string) => boolean
  amend: (orderId: string, patch: Checked<Amendment, 'amend'>) => VenueResult & { update?: VenueUpdate }
  /** 本机同步操作的撤销日志。结束前不接收撮合回报。 */
  beginPlan?: () => (commit: boolean) => void
  cancel: (orderId: string, why?: string) => (VenueResult & { update?: VenueUpdate }) | null
  /** 场所是否认得这张委托（刷新页面后上一段留在台账里的挂单它不认得）。 */
  knows: (orderId: string) => boolean
  /** 把一段留在台账里的挂单接回场所（账户已经绑到现在这一段回放上）；之后的逐笔才参与，按原来的先后排队。 */
  restore: (orders: Checked<VenueRestoreIn[], 'restore'>, account: Account) => VenueResult
  /** 这个账户绑的那一段回放，场所最后见到的逐笔的时刻；没见过是 null。 */
  lastTime: (account: Account) => number | null
  /** 开始收这个品种的逐笔（没有委托也收），最新价和场所时刻才跟着走；重复调用无妨。 */
  watch: (account: Account, instrument: string) => void
  /** 最新价（来自回放到的逐笔）；还没收到逐笔就是 null，不猜。 */
  lastPrice: (account: Account, instrument: string) => string | null
  /** 手上现在的价（回放、模拟盘给）：标记价有就给，仓位风险先用标记价；交易所场所的 lastPrice 已经是标记价，不给这个。 */
  marketNow?: (account: Account, instrument: string) => MarketNow | null
  /** 判强平用的价（#3260），跟上面显示的不是一回事；没有就先不判。 */
  judgedPrice?: (account: Account, instrument: string) => { mark: string | null; markSource: MarkSource }
  /** 有品种的价变了（这一批成交已经报过以后才通知）；返回取消订阅函数。 */
  onPrice?: (
    listener: (
      instrument: string,
      prices: { last: string | null; mark: string | null },
      /** 这份价归哪些账户用（模拟盘和实盘各有各的价）；不给就是都归。 */
      applies?: (account: Account) => boolean,
    ) => void,
  ) => () => void
  /**
   * 到达价用的行情快照（#1992）：每一种价各带自己的数据时间戳（收到的时刻，毫秒）；没有的是 null。
   * 与 lastPrice 分开：lastPrice 是风控与保证金估算用的参考价（交易所场所可以是标记价），到达价要如实说是哪一种价。
   * 不实现的场所没有到达价（滑点算不出），不拿 lastPrice 顶替。
   */
  quote?: (account: Account, instrument: string) => VenueQuote | null
  /** 立即向交易所核实待核实的委托（重连或换止损恢复撤单前调用）。 */
  verify?: () => void
  onUpdate: (listener: (update: VenueUpdate) => void) => () => void
  dispose: () => void
}
