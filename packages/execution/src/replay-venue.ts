// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  D,
  exitLegOf,
  ZERO,
  type Dec,
  type Account,
  type OrderState,
  slipPrice,
  type PriceLimits,
  type Side,
  type TradePricing,
} from '@katanaview/ledger'
import {
  barMatcher,
  matchBar,
  matchPrint,
  remaining,
  roleOf,
  type BarPrint,
  type EngineFill,
  type EngineOrder,
  type MatchRules,
  type Print,
} from './matching.ts'
import {
  AUCTION_PRINT_WINDOW_MS,
  auctionNotes,
  auctionOutcome,
  isAuctionTif,
  type AuctionKind,
  type AuctionTif,
} from './paper-orders.ts'
import {
  DEFAULT_VENUE_CONFIG,
  type AccountVenueConfig,
  type RawBar,
  type RawPrint,
  type ReplayFeedState,
  type ReplayFidelity,
  type PaperFeed,
  type PaperRules,
  type ReplayPort,
  type Tif,
  type Venue,
  type VenueFill,
  type VenueLookup,
  type VenueOrderChange,
  type VenueOrderIn,
  type VenueUpdate,
} from './types.ts'
import { FRESH_PRICE_MS } from './fresh-price.ts'

// 回放场所（决策记录 0016）：一段回放里，用回放到的真实逐笔成交撮合委托；账户定成按 K 线估算的（这一段没有逐笔，#394、决策记录 0032），
// 改用回放到的已收盘的最细 K 线估算。撮合规则在 matching.ts；这里管在场的委托、
// 括号单（入场单 + 止盈 + 止损，出场单二选一）、回放结束时过期、把每一批撮合的结果交给 Gateway 写进台账。
// 只有 Gateway 能建、能调它（依赖规则 execution-venues-only-via-gateway）。
// 账户绑定一段回放：账户的 external 是 { provider: 'replay', ref: '<页面标记>:<第几段>' }。页面标记每次打开页面重新生成，
// 所以刷新页面以后上一次留在台账里的回放账户认不出来（它绑的那一段已经不在了），不会被新一段回放（编号又从 1 数起）误认。

const LIVE: readonly OrderState[] = ['working', 'partial']

/** 最近一笔带的买一卖一与标记价。 */
type Book = { bid: Dec | null; ask: Dec | null; mark: Dec | null; oldMark: Dec | null }
const NO_BOOK: Book = { bid: null, ask: null, mark: null, oldMark: null }

type Slot = {
  order: EngineOrder
  /** 模拟盘挂上时还没对上交易所时间：先记本机时间，对上以后换算成 activeFrom。 */
  localFrom?: number
  accountId: string
  instrument: string
  session: number
  parentId: string | null
  link: 'bracket' | 'oco' | null
  state: OrderState
  /** 价格 × 数量 的累计，算均价用。 */
  cost: Dec
  fills: number
  endedAt: number | null
  comment: string | undefined
  /** 下单时没价、保证金没预检过：第一笔撮合前要过 fillGuard。 */
  fillCheck: boolean
  /** 反手的市价单。 */
  flips: boolean
  /** 只减仓的挂单：每次撮合前按当时的仓位复核，数量压到仓位以内，没仓位就撤。 */
  reduceOnly: boolean
  /** 加密模拟盘持仓保护和随单保护共用净仓额度。 */
  paperExit: boolean
  /** 数量被压过：回报里带上新的数量。 */
  capped: boolean
  /**
   * 模拟盘的集合竞价单（#3044）：等哪一次集合竞价（target），已经顺延几次，场所最后一次看到行情的时刻（seen：要亲眼看到越过 target 那一刻，
   * 才把那一笔当成集合竞价价；没看到就是错过了）。顺延一次记一条 deferNote，回报里带上。不是集合竞价单是 null。
   */
  auction: {
    tif: AuctionTif
    deferrals: number
    seen: number
    target: { day: string; at: number; from?: number } | null
    deferNote?: string
  } | null
}

const isLive = (slot: Slot) => LIVE.includes(slot.state)
const num = (value: number): Dec => dec(String(value))

const toBar = (raw: RawBar): BarPrint => ({
  time: raw.time,
  end: raw.end,
  open: num(raw.open),
  high: num(raw.high),
  low: num(raw.low),
  close: num(raw.close),
  volume: num(raw.volume),
})

function toPrint(raw: RawPrint): Print {
  return {
    id: raw.id,
    time: raw.time,
    price: num(raw.price),
    amount: num(raw.amount),
    side: raw.side,
    bid: raw.bid === undefined ? null : num(raw.bid),
    ask: raw.ask === undefined ? null : num(raw.ask),
    mark: raw.mark === undefined ? null : num(raw.mark),
    oldMark: raw.oldMark === undefined ? null : num(raw.oldMark),
  }
}

/** 网关给的强平（#3260）：什么时候到线、平哪些、写什么都由网关定，场所只管在价走到的那一刻叫它。 */
export type LiquidationHook = {
  /** 这个品种是永续。 */
  applies: (instrument: string) => boolean
  /** 有这个品种仓位的模拟盘账户（回放场所只管自己那一个账户，不问）。 */
  holders: (instrument: string) => string[]
  /** 仓位表显示的那个强平价，没取整；always 是解不出价、已经到线。没有仓位、价格走不到是 null。 */
  line: (accountId: string, instrument: string) => { long: boolean; price: Dec | null; always: boolean } | null
  /** 按这个价平掉这么多（算上手续费），钱还够：够就让先碰到的止损成交，不够按强平处理。 */
  affords: (accountId: string, instrument: string, qty: Dec, price: Dec) => boolean
  /** 重算一遍，已经到线、价又是现在的就强平；动过手是 true。 */
  run: (
    accountId: string,
    at: { instrument: string; time: number; gap: boolean },
    emit: (update: VenueUpdate) => void,
  ) => boolean
}

export type ReplayVenueDeps = {
  port: ReplayPort
  /** 品种的最小价位与数量步长（"0" 是不取整）；认不得的品种返回 null。 */
  /** longOnly：不能做空的品种，卖出最多卖到没有仓位。 */
  specOf: (instrument: string) => { tickSize: string; qtyStep: string; longOnly?: boolean } | null
  /** 页面标记：账户绑定的回放必须带它。 */
  token: string
  /** 收下一张单：它排队的号（回放）、是吃单还是挂着，存进台账，接回来时照旧。 */
  onAccepted?: (orderId: string, patch: { queue?: number; crossing?: boolean }) => void
  /** 带 fillCheck 的委托在第一笔撮合前问一次：返回不通过的理由就撤掉这张单，null 放行。此时品种的最新价已经是这一笔逐笔的价。 */
  fillGuard?: (order: {
    accountId: string
    orderId: string
    instrument: string
    side: Side
    qty: string
  }) => string | null
  /**
   * 模拟盘（#1108）：同一套撮合接在实时行情上。没有「段」：账户来源是 paper，服务时钟就是时间；规则（A 股的 T+1、涨跌停、封板排队）由服务交进来。
   * 不给就是回放场所。
   */
  paper?: { rules: PaperRules; lookup: VenueLookup; exchange?: PaperFeed['exchange'] }
  /** 只减仓的挂单撮合前问：这个方向现在最多还能减多少（台账里的仓位）；认不得的账户返回 null，放行。 */
  reduceRoom?: (order: { accountId: string; instrument: string; side: Side }) => Dec | null
  /** 模拟盘集合竞价单成交前问（#3044）：这个账户现在的可用资金（不算这张单自己占的）；不知道是 null，不查。 */
  /** orderIds：这几张单自己占的钱不算（这一张，和这一批里已经成交、还没写进台账的），#3047 评审。 */
  paperCash?: (order: { accountId: string; orderIds: readonly string[] }) => Dec | null
  /** 下单前预估的副本不给。 */
  liquidation?: LiquidationHook
}

export function createReplayVenue({
  port,
  specOf,
  token,
  fillGuard,
  onAccepted,
  paper,
  reduceRoom,
  paperCash,
  liquidation,
}: ReplayVenueDeps): Venue & {
  /** 现在这一段回放对应的账户绑定串；没在回放是 null。 */
  bindRef: () => string | null
  /** 撮合这个账户的这个品种用的行情现在怎么样；null 是跟得上（或没在收）。 */
  feed: (account: Account, instrument: string) => ReplayFeedState
  /** 这个回放账户每个品种已经撮合到哪一刻（这一段里收过行情的品种）；没收过是 null。 */
  matchedTo: (account: Account) => Record<string, number> | null
} {
  const slots = new Map<string, Slot>()
  const configs = new Map<string, AccountVenueConfig>()
  const tapes = new Map<
    string,
    {
      stop: () => void
      instrument: string
      last: Dec | null
      at: number
      down: boolean
      late: boolean
      oldTrades: boolean
      /** 估值用的那个价自己的时间；不是新价是 null（fresh-price.ts），不拿来强平。 */
      priceAt: number | null
      /** 收到过真的行情（不是只作参考的价）。 */
      real: boolean
      /** 断过、或者服务刚起来，还没收到第一笔现在的价。 */
      gap: boolean
      book: Book
      feed: ReplayFeedState
    }
  >()
  const listeners = new Set<(update: VenueUpdate) => void>()
  const priceListeners = new Set<(instrument: string) => void>()
  /** 每个回放账户每个品种已经撮合到哪一刻（含）：行情按它接着取，吃完才往前推（决策记录 0032）。 */
  const matched = new Map<string, Record<string, number>>()
  /** 每一段回放里场所最后见到的逐笔的时刻（暂停会话时记到账户上）。 */
  const lastSeen = new Map<number, number>()
  let seq = 0

  const fidelityOf = (accountId: string): ReplayFidelity => (configs.get(accountId) ?? DEFAULT_VENUE_CONFIG).fidelity
  /** 回放账户各收各的行情（各有各的「已撮合到哪一刻」）；模拟盘是实时行情，同一个品种的账户共用一路。 */
  const tapeKey = (session: number, instrument: string, accountId: string) =>
    paper ? `${session}|${instrument}` : `${session}|${instrument}|${accountId}`
  const tapeOf = (session: number, instrument: string, accountId: string) =>
    tapes.get(tapeKey(session, instrument, accountId))
  type Tape = NonNullable<ReturnType<typeof tapeOf>>
  const exchangeTime = (instrument: string) =>
    paper?.exchange?.(instrument) ?? { now: port.current()?.time ?? null, off: false }
  /** 从哪一刻起的成交才轮到刚挂上的单：成交的时间是交易所的，对上了就用交易所时间。 */
  const startNow = (instrument: string, local: number): number => exchangeTime(instrument).now ?? local
  const localFrom = (instrument: string, local: number): { localFrom?: number } =>
    paper && exchangeTime(instrument).now === null ? { localFrom: local } : {}
  /** 估值用的那个价是不是连上以后的新价（MarketNow.live）。 */
  const liveNow = (tape: Tape): boolean =>
    paper ? !tape.down && tape.priceAt !== null && exchangeTime(tape.instrument).now !== null : tape.real
  /** 那个价不是刚来的（MarketNow.aged）。 */
  const agedNow = (tape: Tape): boolean =>
    paper !== undefined &&
    tape.priceAt !== null &&
    (exchangeTime(tape.instrument).now ?? Infinity) - tape.priceAt > FRESH_PRICE_MS
  const sessionOf = (account: Account): number | null => {
    if (paper) return account.source === 'paper' ? 1 : null
    const external = account.external
    if (account.source !== 'replay' || external?.provider !== 'replay') return null
    const prefix = `${token}:`
    return external.ref.startsWith(prefix) ? Number(external.ref.slice(prefix.length)) : null
  }
  const rulesFor = (accountId: string, instrument: string): MatchRules | null => {
    const spec = specOf(instrument)
    if (!spec) return null
    const config = configs.get(accountId) ?? DEFAULT_VENUE_CONFIG
    return {
      tickSize: dec(spec.tickSize),
      qtyStep: dec(spec.qtyStep),
      slippageTicks: config.slippageTicks,
      limitTouchFills: config.limitTouchFills,
    }
  }

  const changeOf = (slot: Slot, extra: Partial<VenueOrderChange> = {}): VenueOrderChange => {
    const deferred = slot.auction?.deferNote
    if (slot.auction) delete slot.auction.deferNote
    return {
      orderId: slot.order.id,
      state: slot.state,
      filledQty: canon(slot.order.filled),
      avgPrice: slot.order.filled.gt(0) ? canon(slot.cost.div(slot.order.filled)) : null,
      endedAt: slot.endedAt,
      ...(slot.comment !== undefined ? { comment: slot.comment } : {}),
      ...(slot.capped ? { qty: canon(slot.order.qty) } : {}),
      ...(deferred ? { deferred } : {}),
      ...(slot.order.triggered && isLive(slot) ? { triggered: true as const } : {}),
      ...(slot.order.role ? { crossing: isLive(slot) && slot.order.role !== 'maker' } : {}),
      ...extra,
    }
  }

  const end = (slot: Slot, state: OrderState, time: number, comment: string) => {
    slot.state = state
    slot.endedAt = time
    slot.comment = comment
  }

  /** 括号单：出场单能成交的量 = 入场单已成交的量 − 同一组出场单已成交的量；没成交的入场单，出场单睡着。 */
  const pool = (parentId: string): Dec => {
    const parent = slots.get(parentId)
    if (!parent) return ZERO
    let left = parent.order.filled
    for (const slot of slots.values()) if (slot.parentId === parentId) left = left.minus(slot.order.filled)
    return left
  }
  const room = (order: EngineOrder): Dec => {
    const slot = slots.get(order.id)
    const left = remaining(order)
    if (!slot?.parentId || slot.link !== 'bracket') return left
    const available = pool(slot.parentId)
    return available.lt(left) ? available : left
  }

  /** 与这张委托互斥的委托（按 K 线估算的规则 B6）：同一张括号单的另一张出场单，同一组保护单里的别的。 */
  const rivals = (order: EngineOrder): EngineOrder[] => {
    const slot = slots.get(order.id)
    if (!slot) return []
    const members = (parentId: string) => {
      const children = [...slots.values()].filter((item) => item.parentId === parentId)
      const parent = slots.get(parentId)
      return children.some((child) => child.link === 'oco') && parent ? [parent, ...children] : children
    }
    const group = slot.parentId ? members(slot.parentId) : members(slot.order.id).filter((item) => item.link === 'oco')
    return group.filter((item) => item !== slot && isLive(item)).map((item) => item.order)
  }

  /**
   * 一批撮合之后收拾括号单和保护单。括号单（bracket）：有一张出场单成交完，另一张撤掉；入场单已经结束而且没有可平的量，出场单也撤掉。
   * 保护单（oco）：组里任何一张成交完，别的撤掉。
   */
  function settleBrackets(time: number, touched: Set<Slot>) {
    const parents = new Set<string>()
    for (const slot of slots.values()) if (slot.parentId) parents.add(slot.parentId)
    for (const parentId of parents) {
      const parent = slots.get(parentId)
      const children = [...slots.values()].filter((slot) => slot.parentId === parentId)
      const oco = children.some((child) => child.link === 'oco')
      const members = oco && parent ? [parent, ...children] : children
      const live = members.filter(isLive)
      if (live.length === 0) continue
      const done = members.find((member) => member.state === 'filled')
      if (done) {
        for (const member of live) {
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 写进订单备注的存档文字，不随界面语言变
          end(member, 'canceled', time, 'OCO：另一边已成交')
          touched.add(member)
        }
      } else if (!oco && (!parent || !isLive(parent)) && pool(parentId).lte(0)) {
        for (const child of live) {
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          end(child, 'canceled', time, '入场单已结束，没有可平的仓位')
          touched.add(child)
        }
      }
    }
  }

  /** 这一段回放里这个品种、这种撮合口径的在场委托，按账户分。 */
  function liveByAccount(session: number, instrument: string, owner: string) {
    const byAccount = new Map<string, Slot[]>()
    for (const slot of slots.values()) {
      if (slot.session !== session || slot.instrument !== instrument || !isLive(slot)) continue
      if (!paper && slot.accountId !== owner) continue
      byAccount.set(slot.accountId, [...(byAccount.get(slot.accountId) ?? []), slot])
    }
    return byAccount
  }

  /**
   * 只减仓的挂单成交前复核：按这一刻的仓位（台账里的，加上这一批前几笔已经成交、还没写进台账的）压数量，一点也减不了就撤。
   * 一批里有几笔行情，结果和一笔一笔来一样。
   * 几张只减仓单加起来比仓位大时都留着：没成交的那张不能把别的止损挤掉；同一笔里谁先成交谁占仓位，由 paperRoom 卡住。
   */
  function reduceChecked(accountId: string, all: Slot[], balances: Map<string, Dec>, time: number, touched: Set<Slot>) {
    return all.filter((slot) => {
      if (!slot.reduceOnly || !reduceRoom) return true
      const net = netFor(accountId, slot.instrument, [slot], balances)
      if (net === null) return true
      return capTo(slot, slot.order.side === 'sell' ? net : net.negated(), time, touched)
    })
  }

  /** 数量压到还能减的量 left；一点也减不了就撤，返回 false。 */
  function capTo(slot: Slot, left: Dec, time: number, touched: Set<Slot>): boolean {
    if (left.lte(0)) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
      end(slot, 'canceled', time, '只减仓：已经没有可减的仓位')
      touched.add(slot)
      return false
    }
    if (remaining(slot.order).gt(left)) {
      slot.order.qty = slot.order.filled.plus(left)
      slot.capped = true
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      slot.comment = `只减仓：仓位只剩 ${canon(left)}，数量压到 ${canon(slot.order.qty)}`
      touched.add(slot)
    }
    return true
  }

  /** 带 fillCheck 的委托在第一次撮合前补检保证金（下单时没价没法预检的市价单），不够就撤；返回留下的。 */
  function guarded(accountId: string, instrument: string, all: Slot[], time: number, touched: Set<Slot>) {
    return all.filter((slot) => {
      if (!slot.fillCheck) return true
      slot.fillCheck = false
      const why = fillGuard?.({
        accountId,
        orderId: slot.order.id,
        instrument,
        side: slot.order.side,
        qty: canon(remaining(slot.order)),
      })
      if (!why) return true
      end(slot, 'canceled', time, why)
      touched.add(slot)
      return false
    })
  }

  /** 一批撮合的结果记到委托上，变成场所的成交。 */
  function record(accountId: string, instrument: string, hits: EngineFill[], fills: VenueFill[], touched: Set<Slot>) {
    for (const raw of hits) {
      const slot = slots.get(raw.orderId)!
      const { hit, pricing } = paperPriced(slot, raw)
      slot.cost = slot.cost.plus(hit.price.times(hit.qty))
      slot.fills += 1
      slot.state = remaining(slot.order).lte(0) ? 'filled' : 'partial'
      if (slot.state === 'filled') slot.endedAt = hit.time
      touched.add(slot)
      fills.push({
        accountId,
        orderId: slot.order.id,
        index: slot.fills,
        instrument,
        side: slot.order.side,
        price: canon(hit.price),
        qty: canon(hit.qty),
        time: hit.time,
        liquidity: hit.liquidity,
        ...(pricing ? { pricing } : {}),
      })
    }
  }

  const limitsAt = (instrument: string, time: number): PriceLimits => {
    const limits = paper?.rules.limits?.(instrument, time)
    return limits ? { up: num(limits.up), down: num(limits.down) } : null
  }

  /**
   * 模拟盘的成交价（#3044）：市价、止损（触发后按市价）加账户的比例滑点（slipPrice：A 股按最小价位取整、不越过涨跌停价），
   * 限价、止损限价按撮合出来的价（限价或更好，不加滑点），集合竞价单的价由 auctionStep 算好。每一笔都写明按哪个价成交（pricing）。
   * 回放场所不动。
   */
  function paperPriced(slot: Slot, hit: EngineFill): { hit: EngineFill; pricing: TradePricing | null } {
    if (!paper) return { hit, pricing: null }
    const account = paper.lookup.account(slot.accountId)
    const bps = account?.paper?.slippageBps ?? '0'
    const auction = auctionPrices.get(hit.orderId)
    if (auction) {
      auctionPrices.delete(hit.orderId)
      return { hit, pricing: auction }
    }
    if (slot.order.type === 'limit' || slot.order.type === 'stop_limit')
      return { hit, pricing: { basis: 'limit', raw: canon(hit.price), slippageBps: bps } }
    const tick = dec(specOf(slot.instrument)?.tickSize ?? '0')
    const { price } = slipPrice({
      raw: hit.price,
      side: slot.order.side,
      bps: dec(bps),
      tick,
      limits: limitsAt(slot.instrument, hit.time),
    })
    return { hit: { ...hit, price }, pricing: { basis: 'last', raw: canon(hit.price), slippageBps: bps } }
  }

  /** 集合竞价单这一笔的成交价来历：auctionStep 算好、record 取走。 */
  const auctionPrices = new Map<string, TradePricing>()

  /** 集合竞价单要等的那一次：at_close 没顺延过等当天收盘，顺延过的（和 at_open）等下一个开盘。 */
  const auctionKindOf = (auction: NonNullable<Slot['auction']>): AuctionKind =>
    auction.tif === 'at_close' && auction.deferrals === 0 ? 'close' : 'open'

  /**
   * 一笔行情对一张集合竞价单（#3044）：还没到它等的那一刻，记下看到的时刻；越过那一刻的第一笔就是集合竞价价，按 auctionOutcome 的结论成交、
   * 顺延到下一个开盘，或过期；越过时没亲眼看到（上一次看到的已经在那一刻之后，如服务重启）就是错过了，过期并写原因。
   */
  /** 这一批行情里集合竞价单已经花掉的钱（成交额 + 费用）与成交了的单，按账户记：台账要等整批结束才写（#3047 评审）。 */
  type BatchSpent = Map<string, { spent: Dec; orders: string[] }>

  /** balances 与连续撮合共用：live 是这个账户全部挂着的单。返回后 balances 里是算上这一笔的净仓。 */
  function auctionStep(
    slot: Slot,
    print: Print,
    fills: VenueFill[],
    touched: Set<Slot>,
    batch: BatchSpent,
    live: Slot[],
    balances: Map<string, Dec>,
  ) {
    const auction = slot.auction!
    const target = auction.target
    if (!paper || !target) return
    if (print.time < target.at) {
      auction.seen = print.time
      return
    }
    const kind = auctionKindOf(auction)
    // 认这一笔是集合竞价价要三样都对（#3047 评审）：上一次看到行情在这一刻之前（亲眼看到越过）、在这一次集合竞价开始以后（竞价期间行情没断）、
    // 这一笔离那一刻不超过 AUCTION_PRINT_WINDOW_MS（越过以后没断）。少一样就是错过了：没有那一刻的价，过期并写原因
    const watched = auction.seen < target.at && auction.seen >= (target.from ?? auction.seen)
    if (!watched || print.time >= target.at + AUCTION_PRINT_WINDOW_MS) {
      end(slot, 'expired', print.time, auctionNotes.missed(kind, target.day))
      touched.add(slot)
      return
    }
    auction.seen = print.time
    const meta = paper.lookup.account(slot.accountId)?.paper
    if (!meta) return
    const net = netFor(slot.accountId, slot.instrument, live, balances)
    if (net !== null && exitOnly(slot) && !capTo(slot, paperRoom(live, net)(slot.order), print.time, touched)) return
    const rates = { ...meta, slippageBps: meta.slippageBps ?? '0' }
    const outcome = auctionOutcome(
      { side: slot.order.side, qty: remaining(slot.order), deferrals: auction.deferrals },
      {
        raw: print.price,
        limits: limitsAt(slot.instrument, print.time),
        tick: dec(specOf(slot.instrument)?.tickSize ?? '0'),
      },
      { rates, cash: slot.order.side === 'buy' ? cashFor(slot, batch) : null },
    )
    if (outcome.kind === 'defer') {
      const note = auctionNotes.defer(kind, target.day, outcome.sealed, print.price, outcome.deferrals)
      auction.deferrals = outcome.deferrals
      auction.target = paper.rules.auction?.(slot.instrument, 'open', print.time) ?? null
      auction.deferNote = note
      slot.comment = note
      touched.add(slot)
      return
    }
    if (outcome.kind === 'expire') {
      end(
        slot,
        'expired',
        print.time,
        outcome.reason === 'sealed'
          ? auctionNotes.expireSealed(kind, target.day, outcome.sealed, print.price)
          : auctionNotes.expireCash(kind, target.day, outcome.need, outcome.available),
      )
      touched.add(slot)
      return
    }
    const qty = remaining(slot.order)
    if (slot.order.side === 'buy') {
      const used = batch.get(slot.accountId) ?? { spent: ZERO, orders: [] }
      batch.set(slot.accountId, {
        spent: used.spent.plus(outcome.price.times(qty)).plus(outcome.fees),
        orders: [...used.orders, slot.order.id],
      })
    }
    slot.order.filled = slot.order.filled.plus(qty)
    auctionPrices.set(slot.order.id, {
      basis: kind === 'open' ? 'open_auction' : 'close_auction',
      raw: canon(outcome.raw),
      slippageBps: rates.slippageBps,
    })
    const hits: EngineFill[] = [
      { orderId: slot.order.id, printId: print.id, time: print.time, price: outcome.price, qty, liquidity: 'taker' },
    ]
    record(slot.accountId, slot.instrument, hits, fills, touched)
    if (net !== null) balances.set(slot.accountId, netAfter(hits, net))
  }

  /**
   * 集合竞价买单成交前的可用资金：台账里的可用（不算这张与这一批已成交的单原来占的），再减去这一批已经实际花掉的成交额与费用。
   * 同一笔开盘行情里有几张买单时，后面的单按扣掉前面实际支出以后的钱核，不会合起来超出资金（#3047 评审）。
   */
  function cashFor(slot: Slot, batch: BatchSpent): Dec | null {
    const used = batch.get(slot.accountId)
    const cash = paperCash?.({ accountId: slot.accountId, orderIds: [slot.order.id, ...(used?.orders ?? [])] }) ?? null
    return cash === null ? null : cash.minus(used?.spent ?? ZERO)
  }

  /** 新挂上或接回的集合竞价单：算它等的那一次。 */
  function auctionOf(tif: Tif | undefined, instrument: string, since: number, deferrals: number, seen: number) {
    if (!paper || !isAuctionTif(tif)) return null
    const auction: NonNullable<Slot['auction']> = { tif, deferrals, seen, target: null }
    auction.target = paper.rules.auction?.(instrument, auctionKindOf(auction), since) ?? null
    return auction
  }

  /** 成交不能超过净仓的单：只减仓的、所有出场腿、不能做空的品种的卖单。 */
  const exitOnly = (slot: Slot): boolean =>
    slot.reduceOnly ||
    slot.paperExit ||
    slot.parentId !== null ||
    (slot.order.side === 'sell' && specOf(slot.instrument)?.longOnly === true)

  /** 反手的市价单还在成交：同一笔里别的只平仓的单先不撮合（VenueOrderIn.flips）。 */
  const yielding = (all: Slot[]): Slot[] =>
    all.some((slot) => slot.flips) ? all.filter((slot) => slot.flips || !exitOnly(slot)) : all

  // 一批逐笔结束后才写台账。撮合本笔时还要计入本批前几笔和本笔前面订单已经成交的数量。
  function paperRoom(mine: Slot[], net: Dec) {
    const before = new Map(mine.map(({ order }) => [order.id, order.filled]))
    const newlyFilled = (order: EngineOrder) => order.filled.minus(before.get(order.id) ?? order.filled)
    return (order: EngineOrder): Dec => {
      const slot = slots.get(order.id)!
      let cap = room(order)
      if (!exitOnly(slot)) return cap
      let held = net
      for (const item of mine) {
        const change = newlyFilled(item.order)
        held = item.order.side === 'buy' ? held.plus(change) : held.minus(change)
      }
      // 括号单由 room 扣掉同组已成交量。持仓 OCO 的另一腿同样不能重复平掉本档的数量。
      if (slot.paperExit && slot.link !== 'bracket')
        for (const peer of rivals(order)) cap = cap.minus(newlyFilled(peer))
      return D.min(cap, order.side === 'sell' ? held : held.negated())
    }
  }

  /**
   * 这一批撮合时的净仓（台账里的，加上这一批已经成交的）；在场的单都不看仓位时是 null。
   * live 是全部挂着的单，不只是这一笔参与撮合的：这一笔先让开的止损，后面几笔也要用到它。
   */
  function netFor(accountId: string, instrument: string, live: Slot[], balances: Map<string, Dec>): Dec | null {
    const known = balances.get(accountId)
    if (known) return known
    if (!live.some(exitOnly)) return null
    if (paper) return dec(paper.lookup.net(accountId, instrument))
    const long = reduceRoom?.({ accountId, instrument, side: 'sell' }) ?? null
    const short = reduceRoom?.({ accountId, instrument, side: 'buy' }) ?? null
    return long === null || short === null ? null : long.minus(short)
  }
  const netAfter = (hits: EngineFill[], net: Dec): Dec =>
    hits.reduce(
      (held, hit) => (slots.get(hit.orderId)!.order.side === 'buy' ? held.plus(hit.qty) : held.minus(hit.qty)),
      net,
    )

  function shrinkPeers(hits: EngineFill[], touched: Set<Slot>) {
    for (const hit of hits) {
      const slot = slots.get(hit.orderId)!
      if (!slot.paperExit) continue
      for (const peer of rivals(slot.order)) {
        if (remaining(peer).lte(hit.qty)) continue // 全成时由 settleBrackets 撤另一腿
        const sibling = slots.get(peer.id)!
        peer.qty = peer.qty.minus(hit.qty)
        sibling.capped = true
        touched.add(sibling)
      }
    }
  }

  /**
   * 这一笔成交让仓位归零（或翻到反方向）以后，还护着旧仓位的出场单当场撤掉，不管是哪张单平的：留着的话会去平以后新开的仓。
   * 不撤：入场单还挂着的随单腿、反手的市价单、普通开仓单。
   */
  function dropOrphans(live: Slot[], before: Dec, after: Dec, time: number, touched: Set<Slot>) {
    if (!after.isZero() && !before.times(after).lt(0)) return
    const old: Side = before.gt(0) ? 'sell' : 'buy'
    for (const slot of live) {
      if (!isLive(slot) || slot.flips || (!after.isZero() && slot.order.side !== old)) continue
      const parent = slot.link === 'bracket' && slot.parentId !== null ? slots.get(slot.parentId) : undefined
      if (parent && isLive(parent)) continue
      const stop = slot.order.type === 'stop' || slot.order.type === 'stop_limit'
      if (!slot.reduceOnly && !slot.paperExit && slot.parentId === null && !(stop && exitOnly(slot))) continue
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
      end(slot, 'canceled', time, '仓位已经没了')
      touched.add(slot)
    }
  }
  /** 这一轮撮合过的账户：全部挂着的单、撮合前的净仓。同组二选一的先由 settleBrackets 收，再收剩下的。 */
  type Round = { accountId: string; live: Slot[]; net: Dec | null }
  function settle(rounds: Round[], fills: VenueFill[], balances: Map<string, Dec>, time: number, touched: Set<Slot>) {
    settleBrackets(time, touched)
    for (const { accountId, live, net } of rounds)
      if (net !== null && fills.some((fill) => fill.accountId === accountId))
        dropOrphans(live, net, balances.get(accountId) ?? net, time, touched)
  }

  /** 这一批吃完了：撮合进度推到 to。要在 emit 之前推，网关把它跟这一批的成交一起写进台账。 */
  function advance(accountId: string, instrument: string, to: number | undefined) {
    if (paper || to === undefined) return
    const at = matched.get(accountId)
    if (to > (at?.[instrument] ?? 0)) matched.set(accountId, { ...at, [instrument]: to })
  }
  /** 撮合这几张单，记下哪几张在这里触发了、从吃单变成挂着：要写进台账，接回来不用再判一次。 */
  function noting<T>(mine: Slot[], touched: Set<Slot>, match: () => T): T {
    const before = mine.map(({ order }) => [order.triggered, order.role === 'maker'] as const)
    const hits = match()
    mine.forEach((slot, i) => {
      const [triggered, resting] = before[i]!
      if (slot.order.triggered !== triggered || (slot.order.role === 'maker') !== resting) touched.add(slot)
    })
    return hits
  }

  /**
   * 价格从 from 走到 to，路上在哪个价到强平线：起点就到了是起点，走过去的是越过强平价的第一跳（不越过 to）；没到是 null。
   */
  function lineHit(accountId: string, instrument: string, from: Dec, to: Dec): Dec | null {
    const line = liquidation?.line(accountId, instrument)
    if (!line) return null
    if (line.always) return from
    const { long, price } = line
    if (price === null) return null
    const reached = (at: Dec) => (long ? at.lte(price) : at.gte(price))
    if (reached(from)) return from
    if (!reached(to)) return null
    const tick = dec(specOf(instrument)?.tickSize ?? '0')
    if (!tick.gt(0)) return price
    const past = price
      .div(tick)
      .integerValue(long ? D.ROUND_FLOOR : D.ROUND_CEIL)
      .times(tick)
    return long ? D.max(past, to) : D.min(past, to)
  }

  /** 触发价在强平价前面、按现在的价成交钱还够的止损：价格一路走过来先碰到它。 */
  function stopsAhead(accountId: string, instrument: string, price: Dec): (slot: Slot) => boolean {
    const line = liquidation?.line(accountId, instrument)
    return ({ order }) =>
      line?.price != null &&
      order.stop !== null &&
      (order.type === 'stop' || order.type === 'stop_limit') &&
      order.side === (line.long ? 'sell' : 'buy') &&
      (line.long ? order.stop.gt(line.price) : order.stop.lt(line.price)) &&
      liquidation!.affords(accountId, instrument, room(order), price)
  }

  function onPrints(session: number, instrument: string, owner: string, raws: RawPrint[], through?: number) {
    const tape = tapeOf(session, instrument, owner)
    if (!tape) return
    const clock = port.current()
    const exchange = paper ? exchangeTime(instrument).now : null
    if (clock && exchange !== null)
      for (const slot of slots.values()) {
        if (slot.instrument !== instrument || slot.localFrom === undefined) continue
        slot.order.activeFrom = slot.localFrom + exchange - clock.time
        slot.localFrom = undefined
      }
    const was = { last: tape.last, book: tape.book }
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    const spent: BatchSpent = new Map()
    const watched = liquidation?.applies(instrument) === true
    /** 把这一批到现在为止的动静先写进台账：强平看的是台账里的仓位和余额。 */
    const flush = (time: number) => {
      if (touched.size === 0 && fills.length === 0) return
      advance(owner, instrument, time)
      const update = { fills: fills.splice(0), orders: [...touched].map((slot) => changeOf(slot)) }
      touched.clear()
      balances.clear()
      emit(update)
    }
    /** 撮合这一笔；only 只看这个账户，pick 只看这几张单。 */
    const matchOne = (raw: RawPrint, print: Print, only?: string, pick?: (slot: Slot) => boolean) => {
      const rounds: Round[] = []
      const since = fills.length
      // 每个账户各自看到完整的一笔成交：模拟账户不是行情里的参与者，不互相抢量。
      for (const [accountId, every] of liveByAccount(session, instrument, owner)) {
        if (only !== undefined && accountId !== only) continue
        const own = rulesFor(accountId, instrument)
        if (!own) continue
        // 预估的副本只问这一张单成交以后怎样：别的挂单原样冻结，价走到它的限价就算成交
        const rules = raw.only === undefined ? own : { ...own, limitTouchFills: true }
        rounds.push({ accountId, live: every, net: netFor(accountId, instrument, every, balances) })
        // 集合竞价单（#3044）不进连续撮合：只认它等的那一次集合竞价的价
        for (const slot of every)
          if (slot.auction && raw.only === undefined) auctionStep(slot, print, fills, touched, spent, every, balances)
        const all = yielding(
          every.filter(
            (slot) => !slot.auction && (raw.only === undefined || slot.order.id === raw.only) && (pick?.(slot) ?? true),
          ),
        )
        // 模拟盘：封在涨停的买单、封在跌停的卖单只排队，不成交（真实盘面要等封单打开，行情里看不到队列）
        const sealed = paper?.rules.sealed(instrument, Number(raw.price), print.time) ?? null
        const open =
          sealed === null ? all : all.filter((slot) => slot.order.side !== (sealed === 'up' ? 'buy' : 'sell'))
        // 封板时排在板上的单（限价就是涨跌停价）：对手一出现就成交，开板按开板那一刻的价，不算挂在别的价上等
        if (sealed !== null)
          for (const slot of all) {
            const { order } = slot
            if (open.includes(slot) || order.role !== 'maker' || !order.limit?.eq(print.price)) continue
            order.role = 'taker'
            touched.add(slot)
          }
        const mine = reduceChecked(
          accountId,
          guarded(accountId, instrument, open, print.time, touched),
          balances,
          print.time,
          touched,
        )
        if (mine.length === 0) continue
        const net = netFor(accountId, instrument, every, balances)
        const hits = noting(mine, touched, () =>
          matchPrint(
            mine.map((slot) => slot.order),
            print,
            rules,
            net === null ? room : paperRoom(mine, net),
          ),
        )
        record(accountId, instrument, hits, fills, touched)
        if (net !== null) {
          balances.set(accountId, netAfter(hits, net))
          shrinkPeers(hits, touched)
        }
      }
      settle(rounds, fills.slice(since), balances, print.time, touched)
      // 入场单刚成交，随单的限价腿从这一刻起挂上去：吃单还是挂单按现在的价定
      for (const { live } of rounds)
        for (const slot of live)
          if (slot.link === 'bracket' && isLive(slot) && slot.order.role === undefined && room(slot.order).gt(0)) {
            slot.order.role = roleNow(slot)
            touched.add(slot)
          }
    }
    /**
     * 到线了就强平。撮合这一笔之前看一次（价先到线再轮到挂单），之后再看一次（刚成交的仓位、刚付的手续费）。dealt 是这一笔有成交的
     * 账户：这个品种可能刚平光，账户里别的仓位也要重算。
     */
    const liquidate = (raw: RawPrint, print: Print, first: boolean, dealt: ReadonlySet<string> = new Set()) => {
      if (!watched || raw.only !== undefined || !liveNow(tape) || agedNow(tape)) return
      const seen = tape.book.mark ?? print.price
      const gap = tape.gap
      tape.gap = false
      for (const accountId of new Set([...(paper ? liquidation!.holders(instrument) : [owner]), ...dealt])) {
        if (!dealt.has(accountId) && !lineHit(accountId, instrument, seen, seen)) continue
        flush(print.time)
        advance(owner, instrument, print.time)
        if (first && !raw.reference) {
          matchOne(raw, print, accountId, stopsAhead(accountId, instrument, print.price))
          flush(print.time)
        }
        liquidation!.run(accountId, { instrument, time: print.time, gap }, emit)
        balances.clear()
      }
    }
    for (const raw of raws) {
      const print = toPrint(raw)
      if (raw.late) {
        tape.late = true
        matchOne(raw, print)
        if (watched && fills.length > 0) flush(print.time)
        continue
      }
      tape.late = false
      tape.last = print.price
      tape.at = print.time
      tape.book = { bid: print.bid, ask: print.ask, mark: print.mark ?? null, oldMark: print.oldMark ?? null }
      tape.oldTrades = raw.reference === true && raw.oldTrades === true
      tape.priceAt = raw.priceAt ?? null
      if (!raw.reference) tape.real = true
      if (paper && (raw.mark ? raw.markStopped : raw.oldTrades)) tape.gap = true
      liquidate(raw, print, true)
      if (raw.reference) continue
      lastSeen.set(session, print.time)
      matchOne(raw, print)
      const dealt = new Set(fills.map((fill) => fill.accountId))
      if (watched && fills.length > 0) flush(print.time)
      liquidate(raw, print, false, dealt)
    }
    advance(owner, instrument, through ?? raws.filter((raw) => !raw.reference).at(-1)?.time)
    if (touched.size > 0 || fills.length > 0) emit({ fills, orders: [...touched].map((slot) => changeOf(slot)) })
    // 成交先进台账再说价变了：听的人这时算的是成交以后的账户
    if (tape.last !== was.last || tape.book !== was.book) for (const listener of priceListeners) listener(instrument)
  }

  /**
   * 永续账户的一根 K 线：撮合还是 matching.ts 那几条规则，多做两件事——一段路上几张单按价格走到的先后成交，走到强平价的那一刻强平
   * （#3260）。成交一笔写一笔台账：强平价跟着仓位变。
   */
  function walkBar(session: number, instrument: string, accountId: string, bar: BarPrint, tape: Tape) {
    const every = liveByAccount(session, instrument, accountId).get(accountId) ?? []
    const rules = rulesFor(accountId, instrument)
    if (!rules || (every.length === 0 && !liquidation!.line(accountId, instrument))) return
    // 这一根从头到尾同步走完，中间每一次写台账都带上「撮合到这一根收盘」
    advance(accountId, instrument, bar.end)
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    const mine = reduceChecked(
      accountId,
      guarded(accountId, instrument, yielding(every), bar.time, touched),
      balances,
      bar.time,
      touched,
    )
    const matcher = barMatcher(bar, rules)
    const queue = matcher.queueOf(
      mine.map((slot) => slot.order),
      rivals,
    )
    const hits: EngineFill[] = []
    let net = netFor(accountId, instrument, every, balances)
    let left = net === null ? room : paperRoom(mine, net)
    /** 价格现在走到哪儿。 */
    let cursor = bar.open
    const flush = (time: number) => {
      tape.last = cursor
      if (hits.length > 0) {
        const before = net
        if (net !== null) balances.set(accountId, netAfter(hits, net))
        record(accountId, instrument, hits.splice(0), fills, touched)
        settle([{ accountId, live: every, net: before }], fills, balances, time, touched)
      }
      if (touched.size === 0 && fills.length === 0) return
      const update = { fills: fills.splice(0), orders: [...touched].map((slot) => changeOf(slot)) }
      touched.clear()
      balances.clear()
      emit(update)
      net = netFor(accountId, instrument, every, balances)
      left = net === null ? room : paperRoom(mine, net)
    }
    /** 从 from 走到这张单的价有多远；这一段走不到的排最后。 */
    const distance = (order: EngineOrder, from: Dec, to: Dec): number => {
      const waiting = (order.type === 'stop' || order.type === 'stop_limit') && !order.triggered
      const at = waiting ? order.stop! : order.type === 'limit' || order.type === 'stop_limit' ? order.limit! : to
      const ahead = to.gte(from) ? at.minus(from) : from.minus(at)
      // 起点就已经越过的（止损在后面、限价在有利的一侧）算立刻
      return D.max(ahead, ZERO).toNumber()
    }
    matcher.legs.forEach((leg, k) => {
      const to = leg.price
      if (k === 0) cursor = to
      /** 没能强平（别的全仓仓位没有现在的价）：这一段不再试。 */
      let skip = false
      for (let turn = 0; turn < 100; turn += 1) {
        // 一开盘就两个都越过了：路上先碰到的止损先走；钱不够的直接强平
        tape.last = cursor
        const pick =
          skip || !lineHit(accountId, instrument, cursor, cursor) ? null : stopsAhead(accountId, instrument, cursor)
        const from = cursor
        let hit: Dec | null = null
        const round = queue
          .filter((order) => isLive(slots.get(order.id)!) && (pick === null || pick(slots.get(order.id)!)))
          .map((order) => [distance(order, from, to), order] as const)
          .sort(([a], [b]) => a - b)
          .map(([, order]) => order)
        noting(mine, touched, () =>
          matcher.step(k, round, {
            roles: true,
            room: (order) => (isLive(slots.get(order.id)!) ? left(order) : ZERO),
            onFill: (fill) => hits.push(fill),
            before: (point) => {
              flush(leg.time)
              hit = skip || pick ? null : lineHit(accountId, instrument, cursor, point)
              if (hit) return false
              cursor = point
              return true
            },
          }),
        )
        flush(leg.time)
        hit ??= skip ? null : lineHit(accountId, instrument, cursor, pick ? cursor : to)
        if (!hit) {
          if (pick) continue
          break
        }
        cursor = hit
        tape.last = hit
        skip = !liquidation!.run(accountId, { instrument, time: leg.time, gap: false }, emit)
        balances.clear()
        net = netFor(accountId, instrument, every, balances)
        left = net === null ? room : paperRoom(mine, net)
      }
      cursor = to
    })
    tape.last = bar.close
    settle([{ accountId, live: every, net }], [], balances, bar.end - 1, touched)
    flush(bar.end - 1)
    tape.last = bar.close
  }

  /** 按 K 线估算的账户：每根已收盘的最细 K 线按估算路径撮合（matching.ts 的 matchBar）。 */
  function onBars(session: number, instrument: string, owner: string, raws: RawBar[], through?: number) {
    const tape = tapeOf(session, instrument, owner)
    if (!tape) return
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    for (const raw of raws) {
      const bar = toBar(raw)
      tape.last = bar.close
      if (raw.reference) continue
      tape.real = true
      lastSeen.set(session, bar.end - 1)
      if (liquidation?.applies(instrument)) {
        walkBar(session, instrument, owner, bar, tape)
        continue
      }
      const rounds: Round[] = []
      const since = fills.length
      for (const [accountId, every] of liveByAccount(session, instrument, owner)) {
        const all = yielding(every)
        const rules = rulesFor(accountId, instrument)
        if (!rules) continue
        const mine = reduceChecked(
          accountId,
          guarded(accountId, instrument, all, bar.time, touched),
          balances,
          bar.time,
          touched,
        )
        if (mine.length === 0) continue
        const net = netFor(accountId, instrument, every, balances)
        const hits = noting(mine, touched, () =>
          matchBar(
            mine.map((slot) => slot.order),
            bar,
            rules,
            net === null ? room : paperRoom(mine, net),
            rivals,
          ),
        )
        rounds.push({ accountId, live: every, net })
        if (net !== null) balances.set(accountId, netAfter(hits, net))
        record(accountId, instrument, hits, fills, touched)
      }
      settle(rounds, fills.slice(since), balances, bar.end - 1, touched)
    }
    advance(owner, instrument, through ?? raws.filter((raw) => !raw.reference).at(-1)?.end)
    if (touched.size > 0 || fills.length > 0) emit({ fills, orders: [...touched].map((slot) => changeOf(slot)) })
    if (raws.length > 0) for (const listener of priceListeners) listener(instrument)
  }

  const emit = (update: VenueUpdate) => {
    for (const listener of listeners) listener(update)
  }

  /** 回放账户的这个品种上次撮合到哪一刻。 */
  const startOf = (account: Account, instrument: string): number | null =>
    matched.get(account.id)?.[instrument] ?? account.replay?.matchedTo?.[instrument] ?? account.replay?.lastTime ?? null

  /** 开始收 after 之后的行情。没有挂单时从当下起就行：没有单，之前的行情撮合不出什么。 */
  function ensureTape(session: number, account: Account, instrument: string, after: number) {
    const key = tapeKey(session, instrument, account.id)
    if (tapes.has(key)) return
    const entry = {
      stop: () => {},
      last: null as Dec | null,
      instrument,
      at: 0,
      down: false,
      /** 最近一笔是迟到的：手上的价停在它前面那个新价。 */
      late: false,
      oldTrades: false,
      priceAt: null as number | null,
      real: false,
      gap: paper !== undefined,
      book: NO_BOOK,
      feed: (paper ? null : { state: 'loading' }) as ReplayFeedState,
    }
    tapes.set(key, entry)
    const onState = (state: ReplayFeedState) => {
      if (paper) {
        // 模拟盘的行情断了还照旧撮合（没有新的成交价就不撮合），只把手上的价标成「停在那一刻」
        if (entry.down === (state !== null)) return
        entry.down = state !== null
        entry.priceAt = null
        entry.gap = true
        for (const listener of priceListeners) listener(instrument)
        return
      }
      if (JSON.stringify(entry.feed) === JSON.stringify(state)) return
      entry.feed = state
      emit({ fills: [], orders: [] })
    }
    entry.stop =
      fidelityOf(account.id) === 'bar'
        ? port.bars(
            session,
            instrument,
            (raws, to) => onBars(session, instrument, account.id, raws, to),
            onState,
            after,
          )
        : port.tape(
            session,
            instrument,
            (raws, to) => onPrints(session, instrument, account.id, raws, to),
            onState,
            after,
          )
  }

  /**
   * 回放变了：绑着已经不在的那一段的委托撤出场所（不在这里改台账：暂停的会话里挂单留着，接着继续时 restore 接回；
   * 要不要过期由 Gateway 在结束回放交易时定），那一段的逐笔订阅撤掉。
   */
  function onReplayChanged() {
    const current = port.current()
    for (const [id, slot] of slots) if (slot.session !== current?.session) slots.delete(id)
    for (const [key, tape] of tapes) {
      if (current && key.startsWith(`${current.session}|`)) continue
      tape.stop()
      tapes.delete(key)
    }
  }
  const stopWatching = port.subscribe(onReplayChanged)

  /**
   * 限价单挂出去的那一刻是吃单还是挂单，提交、改价时就定死，跟着单子落盘：能立刻成交的才是吃单；那一刻没有现在的价
   * （还没有行情、行情断着、按 K 线估算只知道已收盘的）就是挂单，以后遇到什么价都不重判。
   * 只有到价才挂出的（止损限价、按标记价触发、等入场单的随单腿）返回 undefined，轮到它挂出时再定。
   */
  const roleNow = (slot: Slot): EngineOrder['role'] => {
    const { order } = slot
    if (order.type !== 'limit' || order.limit === null || order.triggerOn === 'mark') return undefined
    if (slot.link === 'bracket' && !room(order).gt(0)) return undefined
    if (fidelityOf(slot.accountId) === 'bar' || port.barCopy) return 'maker'
    const tape = tapeOf(slot.session, slot.instrument, slot.accountId)
    if (!tape || tape.down || tape.oldTrades) return 'maker'
    return roleOf(order.side, order.limit, { ...tape.book, last: tape.last }) ?? 'maker'
  }

  const feedOf = (session: number, instrument: string, accountId: string): ReplayFeedState =>
    tapeOf(session, instrument, accountId)?.feed ?? null

  const common = paper
    ? {
        id: 'paper',
        source: 'paper' as const,
        // 次日开盘、今日收盘（#3044）：只有 A 股模拟盘、只有市价单（按集合竞价价成交，没有限价）
        tifs: ['GTC', 'at_open', 'at_close'] as Tif[],
        validate: (order: { instrument: string; type?: string; tif?: Tif }, account: Account) => {
          const market = paper.rules.market(order.instrument)
          if (
            isAuctionTif(order.tif) &&
            (market !== 'ashare' || account.paper?.market !== 'ashare' || !paper.rules.auction)
          )
            return {
              ok: false as const,
              code: 'invalid' as const,
              message: /*i18n*/ {
                id: 'execution.paper.auctionAshareOnly',
                message: '次日开盘单、今日收盘单只有 A 股模拟盘能下（按交易所的集合竞价价成交）',
              },
            }
          if (isAuctionTif(order.tif) && order.type !== 'market')
            return {
              ok: false as const,
              code: 'invalid' as const,
              message: /*i18n*/ {
                id: 'execution.paper.auctionMarketOnly',
                message: '次日开盘单、今日收盘单按集合竞价价成交，是市价单，不带限价或触发价',
              },
            }
          // 今日收盘单只在交易时段收（A 股规则的时段判断），所以它等的一定是当天的收盘
          if (market !== null && market === account.paper?.market) return { ok: true as const }
          return {
            ok: false as const,
            code: 'invalid' as const,
            message:
              account.paper?.market === 'ashare'
                ? /*i18n*/ {
                    id: 'execution.paper.wrongMarketAshare',
                    message: '模拟盘账户「{name}」是 A 股账户，不能交易 {instrument}',
                    values: { name: account.name, instrument: order.instrument },
                  }
                : /*i18n*/ {
                    id: 'execution.paper.wrongMarketCrypto',
                    message: '模拟盘账户「{name}」是加密账户，不能交易 {instrument}',
                    values: { name: account.name, instrument: order.instrument },
                  },
          }
        },
        ashare: (account: Account, instrument: string, tif?: Tif, exempt?: ReadonlySet<string>) => {
          if (account.paper?.market !== 'ashare') return { ok: true as const, context: null }
          const current = port.current()?.time ?? Date.now()
          // 次日开盘单按它要成交的那一刻判（#3044）：收单时段按开盘那一刻、T+1 可卖按那一天（今天买的明天开盘能卖）
          const now = tif === 'at_open' ? (paper.rules.auction?.(instrument, 'open', current)?.at ?? current) : current
          // 挂着的卖单占可卖：可卖由服务按台账包的 sellableOfTrades 算，跟仓位表同一个函数
          const pendingSells = [...slots.values()]
            .filter(
              (slot) =>
                slot.accountId === account.id &&
                slot.instrument === instrument &&
                isLive(slot) &&
                !exempt?.has(slot.order.id) &&
                slot.order.side === 'sell',
            )
            .map((slot) => canon(remaining(slot.order)))
          const verdict = paper.rules.ashare({
            instrument,
            now,
            held: Math.max(0, Number(paper.lookup.net(account.id, instrument))),
            fills: paper.lookup.fills(account.id, instrument),
            pendingSells,
          })
          return verdict.ok ? { ok: true as const, context: { ...verdict.context, localOrders: true } } : verdict
        },
      }
    : { id: 'replay', source: 'replay' as const }

  return {
    ...common,
    reduceOnly: true,
    // 标记价：逐笔上有就看它，没有按最新价（RawPrint.mark）；没有指数价
    triggerPxTypes: ['last', 'mark'] as const,
    bindRef: () => {
      const current = port.current()
      return current ? `${token}:${current.session}` : null
    },
    check(account) {
      if (paper)
        return account.source === 'paper'
          ? { ok: true }
          : {
              ok: false,
              code: 'venue',
              message: /*i18n*/ {
                id: 'execution.venue.notPaperAccount',
                message: '账户「{name}」不是模拟盘账户，模拟盘场所不接',
                values: { name: account.name },
              },
            }
      if (account.source !== 'replay' || account.external?.provider !== 'replay')
        return {
          ok: false,
          code: 'venue',
          message: /*i18n*/ {
            id: 'execution.venue.notReplayAccount',
            message: '账户「{name}」不是回放账户，回放场所不接',
            values: { name: account.name },
          },
        }
      const session = sessionOf(account)
      const current = port.current()
      if (session === null || !current || current.session !== session)
        return {
          ok: false,
          code: 'ended',
          message: /*i18n*/ {
            id: 'execution.venue.replayBoundEnded',
            message: '账户「{name}」绑定的那一段回放已经结束，不能再下单',
            values: { name: account.name },
          },
        }
      return { ok: true }
    },
    now: (account) => {
      const session = sessionOf(account)
      const current = port.current()
      return session !== null && current?.session === session ? current.time : null
    },
    configure: (accountId, config) => void configs.set(accountId, { ...config }),
    submit(order: VenueOrderIn, account) {
      const session = sessionOf(account)
      const current = port.current()
      if (session === null || !current || current.session !== session)
        return {
          ok: false,
          code: 'ended',
          message: /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' },
        }
      if (slots.has(order.id))
        return {
          ok: false,
          code: 'invalid',
          message: /*i18n*/ { id: 'execution.venue.duplicateOrder', message: '重复的订单' },
        }
      if (!specOf(order.instrument))
        return {
          ok: false,
          code: 'unknown',
          message: /*i18n*/ { id: 'execution.venue.unknownInstrument', message: '场所不认得这个品种' },
        }
      // 没有成交数据的地方收了也是一直挂着：当场拒，说清怎么办（模拟盘行情断不断由它自己的规则管）。
      if (!paper) ensureTape(session, account, order.instrument, current.time)
      const feed = paper ? null : feedOf(session, order.instrument, order.accountId)
      if (feed?.state === 'loading')
        return {
          ok: false,
          code: 'venue',
          message: /*i18n*/ {
            id: 'execution.venue.replayDataLoading',
            message: '正在取这一段的成交数据，还不知道单能不能成交：取到了再下',
          },
        }
      if (feed?.state === 'none')
        return {
          ok: false,
          code: 'venue',
          message: /*i18n*/ {
            id: 'execution.venue.noReplayData',
            message: '这段没有成交数据，单不会成交：往前放到有 K 线的地方，或点回放条上的「重选起点」换一段',
          },
        }
      if (feed?.state === 'failed')
        return {
          ok: false,
          code: 'venue',
          message: /*i18n*/ {
            id: 'execution.venue.replayDataFailed',
            message: '这段的成交数据取不到，单不会成交：{detail}。检查网络后再下，取到了会自动恢复',
            values: { detail: feed.detail },
          },
        }
      seq += 1
      const row = paper && account.paper?.market === 'crypto' ? paper.lookup.order(order.id) : undefined
      slots.set(order.id, {
        order: {
          id: order.id,
          side: order.side,
          type: order.type,
          qty: dec(order.qty),
          filled: ZERO,
          limit: order.price === null ? null : dec(order.price),
          stop: order.stopPrice === null ? null : dec(order.stopPrice),
          triggered: false,
          ...(order.triggerPxType === 'mark' ? { triggerOn: 'mark' as const } : {}),
          activeFrom: startNow(order.instrument, current.time),
          seq,
        },
        ...localFrom(order.instrument, current.time),
        accountId: order.accountId,
        instrument: order.instrument,
        session,
        parentId: order.parentId,
        link: order.parentId === null ? null : order.link,
        state: 'working',
        cost: ZERO,
        fills: 0,
        endedAt: null,
        comment: undefined,
        fillCheck: order.fillCheck === true && !isAuctionTif(order.tif),
        // 没仓位时撤掉的只有这些；随单的腿等着入场单，不撤，成交时按净仓卡住（exitOnly）
        reduceOnly: order.reduceOnly === true && (order.parentId === null || (order.link === 'oco' && !row)),
        flips: order.flips === true,
        paperExit: !!row && (order.parentId !== null || exitLegOf(row)?.protection === true),
        capped: false,
        auction: auctionOf(order.tif, order.instrument, current.time, 0, current.time),
      })
      ensureTape(session, account, order.instrument, current.time)
      const slot = slots.get(order.id)!
      slot.order.role = roleNow(slot)
      const { role } = slot.order
      if (!paper || role)
        onAccepted?.(order.id, { ...(paper ? {} : { queue: seq }), ...(role ? { crossing: role === 'taker' } : {}) })
      return { ok: true }
    },
    amend(orderId, patch) {
      const slot = slots.get(orderId)
      if (!slot || !isLive(slot))
        return {
          ok: false,
          code: 'unknown',
          message: /*i18n*/ { id: 'execution.venue.orderNotLive', message: '这张订单不在场上' },
        }
      const current = port.current()
      if (!current || current.session !== slot.session)
        return {
          ok: false,
          code: 'ended',
          message: /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' },
        }
      const { order } = slot
      const extra: Partial<VenueOrderChange> = {}
      if (patch.qty !== undefined) {
        const qty = dec(patch.qty)
        if (qty.lt(order.filled) || qty.lte(0))
          return {
            ok: false,
            code: 'invalid',
            message: /*i18n*/ { id: 'execution.venue.qtyBelowFilled', message: '新数量不能小于已成交的量' },
          }
        order.qty = qty
        extra.qty = canon(qty)
      }
      let reset = false
      if (patch.triggerPxType !== undefined) {
        if (order.triggered && order.type !== 'limit')
          return {
            ok: false,
            code: 'invalid',
            message: /*i18n*/ { id: 'execution.venue.alreadyTriggered', message: '已经触发了，不能再改触发价' },
          }
        if (patch.triggerPxType === 'mark') order.triggerOn = 'mark'
        else delete order.triggerOn
        if (order.type === 'limit') order.triggered = false
        extra.triggerPxType = patch.triggerPxType
      }
      if (patch.price !== undefined) {
        if (order.type !== 'limit' && order.type !== 'stop_limit')
          return {
            ok: false,
            code: 'invalid',
            message: /*i18n*/ { id: 'execution.venue.noLimitPrice', message: '这张订单没有限价' },
          }
        order.limit = dec(patch.price)
        if (order.type === 'limit' && order.triggerOn === 'mark') order.triggered = false
        extra.price = canon(order.limit)
        reset = true
      }
      if (patch.stopPrice !== undefined) {
        if (order.type !== 'stop' && order.type !== 'stop_limit')
          return {
            ok: false,
            code: 'invalid',
            message: /*i18n*/ { id: 'execution.venue.noTriggerPrice', message: '这张订单没有触发价' },
          }
        if (order.triggered)
          return {
            ok: false,
            code: 'invalid',
            message: /*i18n*/ { id: 'execution.venue.alreadyTriggered', message: '已经触发了，不能再改触发价' },
          }
        order.stop = dec(patch.stopPrice)
        extra.stopPrice = canon(order.stop)
        reset = true
      }
      // 改价等于重新排队：之后的逐笔才参与，排在同价委托的后面（交易所通用做法，具体到 ATAS、TradingView 待核对）。
      if (reset) {
        seq += 1
        order.seq = seq
        order.activeFrom = startNow(slot.instrument, current.time)
        slot.localFrom = localFrom(slot.instrument, current.time).localFrom
        // 改了价重新判是吃单还是挂单
        order.role = roleNow(slot)
        if (order.type === 'limit' && !order.role) extra.crossing = null
        if (!paper) Object.assign(extra, { activeFrom: current.time, queue: seq })
      }
      slot.state = order.filled.gt(0) ? 'partial' : 'working'
      return { ok: true, update: { fills: [], orders: [changeOf(slot, extra)] } }
    },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，默认的撤单备注
    cancel(orderId, why = '已撤销') {
      const slot = slots.get(orderId)
      if (!slot) return null
      if (!isLive(slot))
        return {
          ok: false,
          code: 'ended',
          message: /*i18n*/ { id: 'execution.venue.orderEnded', message: '这张订单已经结束' },
        }
      const time = port.current()?.time ?? Date.now()
      const touched = new Set<Slot>([slot])
      end(slot, 'canceled', time, why)
      settleBrackets(time, touched)
      return { ok: true, update: { fills: [], orders: [...touched].map((item) => changeOf(item)) } }
    },
    restore(orders, account) {
      const session = sessionOf(account)
      const current = port.current()
      if (session === null || !current || current.session !== session)
        return {
          ok: false,
          code: 'ended',
          message: /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' },
        }
      for (const order of orders) {
        if (slots.has(order.id)) continue
        if (!specOf(order.instrument))
          return {
            ok: false,
            code: 'unknown',
            message: /*i18n*/ { id: 'execution.venue.unknownInstrument', message: '场所不认得这个品种' },
          }
        const filled = dec(order.filledQty)
        const row = paper && account.paper?.market === 'crypto' ? paper.lookup.order(order.id) : undefined
        // 接着台账里的号往后排：新单、再改价的单都排在接回来的后面
        seq = Math.max(seq + 1, order.queue ?? 0)
        slots.set(order.id, {
          order: {
            id: order.id,
            side: order.side,
            type: order.type,
            qty: dec(order.qty),
            filled,
            limit: order.price === null ? null : dec(order.price),
            stop: order.stopPrice === null ? null : dec(order.stopPrice),
            // 限价止盈没有触发这回事（按标记价触发的除外），部分成交了也还在等价：当成触发的话会占满仓位，后面的平仓被当成没有可减的撤掉。
            // 触发过没有看台账记的；成交过的止损单一定触发过（早先的单没记）。
            triggered:
              order.triggered === true || (filled.gt(0) && (order.type !== 'limit' || order.triggerPxType === 'mark')),
            // 吃单还是挂单提交时已经定了，接回来照旧；还没触发的等触发那一刻再定
            // 旧单没记：已经挂着的，不拿接回来以后的第一笔价重判
            ...(order.crossing !== undefined
              ? { role: order.crossing ? ('taker' as const) : ('maker' as const) }
              : order.type === 'limit' && order.triggerPxType !== 'mark' && order.link !== 'bracket'
                ? { role: 'maker' as const }
                : {}),
            ...(order.triggerPxType === 'mark' ? { triggerOn: 'mark' as const } : {}),
            activeFrom: order.activeFrom ?? startNow(order.instrument, current.time),
            seq,
          },
          ...localFrom(order.instrument, current.time),
          accountId: order.accountId,
          instrument: order.instrument,
          session,
          parentId: order.parentId,
          link: order.parentId === null ? null : order.link,
          state: order.state,
          cost: order.avgPrice === null ? ZERO : filled.times(dec(order.avgPrice)),
          fills: order.fills,
          endedAt: null,
          comment: undefined,
          fillCheck: false,
          // 只减仓从下单意图接回（#3047 评审）：撮合前照旧按仓位复核，仓位没了就撤，不开反向仓位
          // 没仓位时撤掉的只有这些；随单的腿等着入场单，不撤，成交时按净仓卡住（exitOnly）
          reduceOnly: order.reduceOnly === true && (order.parentId === null || (order.link === 'oco' && !row)),
          paperExit: !!row && (order.parentId !== null || exitLegOf(row)?.protection === true),
          flips: order.flips === true,
          capped: false,
          auction: auctionOf(
            order.tif,
            order.instrument,
            order.auctionSince ?? current.time,
            order.deferrals ?? 0,
            current.time,
          ),
        })
      }
      // 入场单已经成交过的随单腿：早就挂着了，没记身份的也是挂单
      for (const order of orders) {
        const slot = slots.get(order.id)
        if (slot?.link !== 'bracket' || slot.order.type !== 'limit' || slot.order.triggerOn === 'mark') continue
        if (slot.order.role === undefined && room(slot.order).gt(0)) slot.order.role = 'maker'
      }
      // 单都接回了才开始收行情：退出期间那一段要拿全部挂单来撮合
      for (const order of orders)
        if (LIVE.includes(order.state))
          ensureTape(session, account, order.instrument, startOf(account, order.instrument) ?? current.time)
      // 接回的集合竞价单（#3044）：它等的那一刻已经在停机期间过去了，没有那一刻的价，过期并写原因
      const missed = new Set<Slot>()
      for (const order of orders) {
        const slot = slots.get(order.id)
        const target = slot?.auction?.target
        if (!slot || !target || !isLive(slot) || target.at > current.time) continue
        end(slot, 'expired', current.time, auctionNotes.missed(auctionKindOf(slot.auction!), target.day))
        missed.add(slot)
      }
      if (missed.size > 0) emit({ fills: [], orders: [...missed].map((slot) => changeOf(slot)) })
      return { ok: true }
    },
    feed(account, instrument) {
      const session = sessionOf(account)
      return session === null ? null : feedOf(session, instrument, account.id)
    },
    lastTime(account) {
      const session = sessionOf(account)
      return session === null ? null : (lastSeen.get(session) ?? null)
    },
    matchedTo: (account) => matched.get(account.id) ?? null,
    knows: (orderId) => slots.has(orderId),
    watch(account, instrument) {
      const session = sessionOf(account)
      const now = port.current()?.time
      // 回放接着继续：有仓位的品种从上次撮合到的那一刻补起，退出那一段也要看有没有到强平线
      const from = paper || !liquidation?.line(account.id, instrument) ? null : startOf(account, instrument)
      if (session !== null && now !== undefined) ensureTape(session, account, instrument, from ?? now)
    },
    lastPrice: (account, instrument) => {
      const session = sessionOf(account)
      const last = session === null ? null : tapeOf(session, instrument, account.id)?.last
      return last ? canon(last) : null
    },
    marketNow: (account, instrument) => {
      const session = sessionOf(account)
      const tape = session === null ? undefined : tapeOf(session, instrument, account.id)
      if (!tape?.last) return null
      const text = (value: Dec | null) => (value === null ? null : canon(value))
      const { bid, ask, mark, oldMark } = tape.book
      const stoppedAt = tape.down || tape.late ? tape.at : null
      return {
        last: canon(tape.last),
        bid: text(bid),
        ask: text(ask),
        mark: text(mark),
        oldMark: text(oldMark),
        oldTrades: tape.oldTrades,
        stoppedAt,
        live: liveNow(tape),
        aged: agedNow(tape),
        clockOff: paper !== undefined && exchangeTime(instrument).off,
      }
    },
    onPrice(listener) {
      priceListeners.add(listener)
      return () => void priceListeners.delete(listener)
    },
    // 回放到的逐笔就是这一刻的最新成交价，数据时间戳取场所此刻（回放时钟），回放里行情没有「过期」的说法；没有盘口、没有标记价
    quote: (account, instrument) => {
      const session = sessionOf(account)
      const current = port.current()
      const last = session === null ? null : tapeOf(session, instrument, account.id)?.last
      if (!last || session === null || !current || current.session !== session) return null
      return { book: null, last: { price: canon(last), time: current.time }, mark: null }
    },
    onUpdate(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    dispose() {
      stopWatching()
      for (const tape of tapes.values()) tape.stop()
      tapes.clear()
      listeners.clear()
      priceListeners.clear()
    },
  }
}
