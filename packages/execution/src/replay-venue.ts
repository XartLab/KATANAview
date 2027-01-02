// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  D,
  sellReservation,
  exitLegOf,
  strategyLeg,
  type StrategyReduction,
  ZERO,
  type Dec,
  type Account,
  type OrderState,
  type PendingLiquidation,
  slipPrice,
  type PriceLimits,
  type Side,
  type TradePricing,
} from '@katanaview/ledger'
import {
  barMatcher,
  barPath,
  matchBar,
  matchPrint,
  MarketVolume,
  remaining,
  roleOf,
  triggerReached,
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
  reject,
  type AccountVenueConfig,
  type GatewayResult,
  type RawBar,
  type RawPrint,
  type QueueOrders,
  type ReplayFeedState,
  type ReplayFidelity,
  type PaperFeed,
  type PaperRules,
  type ReplayPort,
  type Tif,
  type Message,
  type Venue,
  type VenueFill,
  type VenueLookup,
  type VenueOrderChange,
  type VenueOrderIn,
  type VenueRestoreIn,
  type VenueUpdate,
} from './types.ts'
import type { JudgePrices } from './judge-price.ts'
import type { MarkSource } from './margin.ts'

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

import { simulation } from './slice.ts'
type Slot = {
  algo?: ReturnType<typeof simulation>
  order: EngineOrder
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
  /** 反手的市价单。 */
  flips: boolean
  /** 只减仓的挂单：每次撮合前按当时的仓位复核，数量压到仓位以内，没仓位就撤。 */
  reduceOnly: boolean
  /** 加密模拟盘持仓保护和随单保护共用净仓额度。 */
  paperExit: boolean
  /** 有效期（ATAS #843 支持 DAY 当日有效）。 */
  tif: Tif
  /** 委托创建时的 UTC 自然日，用于 DAY 单跨日自动过期。 */
  createdDay: number
  /** 任意委托互撤组编号（ATAS #843 OCO 组）。 */
  ocoGroupId: string | null
  /** 触发即平仓标志（ATAS #843 Close-on-Trigger）。 */
  closeOnTrigger: boolean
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
/** UTC 自然日，DAY 委托按此过期。 */
const utcDayKey = (time: number) => Math.floor(time / 86_400_000)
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
    volume: new MarketVolume(num(raw.amount)),
    side: raw.side,
    bid: raw.bid === undefined ? null : num(raw.bid),
    ask: raw.ask === undefined ? null : num(raw.ask),
    mark: raw.mark === undefined ? null : num(raw.mark),
    oldMark: raw.oldMark === undefined ? null : num(raw.oldMark),
  }
}

/** 本机永续的结算和强平由网关负责。场所按队列递交候选成交，只消耗实际成交的量。 */
export type LiquidationHook = {
  /** 这个品种是永续。 */
  applies: (instrument: string) => boolean
  batch: <T>(run: () => T, stop: () => Message, command: boolean) => T | Extract<GatewayResult, { ok: false }>
  execute: (fill: VenueFill) => { qty: Dec; cost: Dec; reason: string | undefined }
  bracketRoom: (parentId: string) => Dec
  /** 有这个品种仓位的模拟盘账户（回放场所只管自己那一个账户，不问）。 */
  holders: (instrument: string) => string[]
  /** 仓位表显示的那个强平价，没取整；always 是解不出价、已经到线。没有仓位、价格走不到是 null。 */
  line: (accountId: string, instrument: string) => { long: boolean; price: Dec | null; always: boolean } | null
  /** 按这个价平掉这么多（算上手续费），钱还够：够就让先碰到的止损成交，不够按强平处理。 */
  affords: (accountId: string, instrument: string, qty: Dec, price: Dec) => boolean
  /** 只消费已经判定的强平目标，不检查这笔成交价有没有越线。 */
  resume: (accountId: string, instrument: string, time: number, emit: (update: VenueUpdate) => void) => void
  /** 重算一遍，已经到线、价又是现在的就强平；动过手是 true。 */
  run: (
    accountId: string,
    at: { time: number; gap: boolean; pending?: PendingLiquidation },
    emit: (update: VenueUpdate) => void,
    before?: (accountId: string) => void,
  ) => boolean
}

export type ReplayVenueDeps = {
  port: ReplayPort
  /** 品种的最小价位与数量步长（"0" 是不取整）；认不得的品种返回 null。 */
  /** longOnly：不能做空的品种，卖出最多卖到没有仓位。 */
  specOf: (
    instrument: string,
  ) => { tickSize: string; qtyStep: string; minQty?: string | undefined; longOnly?: boolean } | null
  /** 页面标记：账户绑定的回放必须带它。 */
  token: string
  triggered: (id: string) => boolean
  moveStop?: (id: string, seen: Dec, tick: Dec, parentCost: Dec | null) => Dec | null
  /** triggeredDay 见 Order.triggeredDay。 */
  trigger: (id: string, triggered: boolean, triggeredDay?: string) => void
  /** 收下一张单：它排队的号（回放）、是吃单还是挂着，存进台账，接回来时照旧。 */
  onAccepted?: (orderId: string, patch: { queue?: number; crossing?: boolean }) => void
  /**
   * 模拟盘（#1108）：同一套撮合接在实时行情上。没有「段」：账户来源是 paper，服务时钟就是时间；规则（A 股的 T+1、涨跌停、封板排队）由服务交进来。
   * 不给就是回放场所。
   */
  paper?: {
    rules: PaperRules
    lookup: VenueLookup
    judge?: JudgePrices
    bookQuote?: PaperFeed['bookQuote']
    reduction?: (id: string) => StrategyReduction | null
  }
  /** 只减仓的挂单撮合前问：这个方向现在最多还能减多少（台账里的仓位）；认不得的账户返回 null，放行。 */
  reduceRoom?: (order: { accountId: string; instrument: string; side: Side }) => Dec | null
  /** 模拟盘集合竞价单成交前问（#3044）：这个账户现在的可用资金（不算这张单自己占的）；不知道是 null，不查。 */
  /** orderIds：这几张单自己占的钱不算（这一张，和这一批里已经成交、还没写进台账的），#3047 评审。 */
  paperCash?: (order: { accountId: string; orderIds: readonly string[] }) => Dec | null
  /** 下单前预估的副本不给。 */
  liquidation?: LiquidationHook
}

type ReplayVenue = Venue & {
  restrictOrder: (id: string) => void
  command: <T>(run: () => T) => T | Extract<GatewayResult, { ok: false }>
  take: (account: Account, instrument: string, want: Dec) => Dec
  /** 现在这一段回放对应的账户绑定串；没在回放是 null。 */
  bindRef: () => string | null
  /** 撮合这个账户的这个品种用的行情现在怎么样；null 是跟得上（或没在收）。 */
  feed: (account: Account, instrument: string) => ReplayFeedState
  /** 这个回放账户每个品种已经撮合到哪一刻（这一段里收过行情的品种）；没收过是 null。 */
  matchedTo: (account: Account) => Record<string, number> | null
  limitRole: (accountId: string, instrument: string, side: Side, limit: Dec) => 'maker' | 'taker'
}

export function createReplayVenue({
  port,
  specOf,
  token,
  triggered,
  moveStop,
  trigger,
  onAccepted,
  paper,
  reduceRoom,
  paperCash,
  liquidation,
}: ReplayVenueDeps): ReplayVenue {
  let stopped: Message | null = null
  const slots = new Map<string, Slot>()
  function follow(order: EngineOrder, seen: Dec, tick: Dec) {
    if (!moveStop || order.type !== 'stop') return
    const slot = slots.get(order.id)
    const parent = slot?.link === 'bracket' && slot.parentId ? slots.get(slot.parentId) : null
    const cost = parent?.cost.gt(0) && parent.order.filled.gt(0) ? parent.cost.div(parent.order.filled) : null
    const next = moveStop(order.id, seen, tick, cost)
    if (next) order.stop = next
  }
  const configs = new Map<string, AccountVenueConfig>()
  const tapes = new Map<
    string,
    {
      stop: () => void
      /** 独立标记价不改变最新成交价。 */
      readonly last: Dec | null
      reference: Dec | null | undefined
      shownAt: number
      down: boolean
      oldTrades: boolean
      /** 真正参与撮合的行情。展示用的参考快照既不推进交易所时间，也不补量。 */
      current: Pick<Print, 'time' | 'price' | 'volume'> | null
      /** 开始收行情时就有仓位（服务重启），还没判过：头一次就越线的写明是断线期间越过的。 */
      gap: boolean
      book: Book
      feed: ReplayFeedState
    }
  >()
  const listeners = new Set<(update: VenueUpdate) => void>()
  const priceListeners = new Set<(instrument: string, prices: { last: string | null; mark: string | null }) => void>()
  function notifyPrice(instrument: string, tape: Tape) {
    if (!priceListeners.size) return
    const prices = { last: tape.last ? canon(tape.last) : null, mark: tape.book.mark ? canon(tape.book.mark) : null }
    for (const listener of priceListeners) listener(instrument, prices)
  }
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
  /** 判强平用的价；没有就先不判。回放没有断线，就是走到的那个价。 */
  const judged = (tape: Tape, instrument: string): { price: Dec; source: MarkSource; gap: boolean } | null => {
    if (!paper) {
      const price = tape.current && (tape.book.mark ?? tape.current.price)
      return price && { price, source: tape.book.mark ? 'mark' : 'last', gap: false }
    }
    const now = paper.judge?.price(instrument)
    return now ? { ...now, price: new D(now.price) } : null
  }
  const sessionOf = (account: Account): number | null => {
    if (paper) return account.source === 'paper' ? 1 : null
    const external = account.external
    if (account.source !== 'replay' || external?.provider !== 'replay' || account.replay?.endedAt != null) return null
    const prefix = `${token}:`
    return external.ref.startsWith(prefix) ? Number(external.ref.slice(prefix.length)) : null
  }
  const rulesFor = (accountId: string, instrument: string): MatchRules | null => {
    const spec = specOf(instrument)
    if (!spec) return null
    const config = configs.get(accountId) ?? DEFAULT_VENUE_CONFIG
    return {
      tickSize: dec(spec.tickSize),
      // 目录的申报步长只限制委托；撮合量由逐笔成交量和剩余仓位约束，允许全平零头。
      qtyStep: spec.minQty === undefined ? dec(spec.qtyStep) : ZERO,
      slippageTicks: config.slippageTicks,
      limitTouchFills: config.limitTouchFills,
    }
  }

  const changeOf = (slot: Slot, extra: Partial<VenueOrderChange> = {}): VenueOrderChange => {
    const deferred = slot.auction?.deferNote
    if (slot.auction) delete slot.auction.deferNote
    return {
      orderId: slot.order.id,
      ...(slot.algo ? { slice: slot.algo.snapshot(isLive(slot)) } : {}),
      state: slot.state,
      filledQty: canon(slot.order.filled),
      avgPrice: slot.order.filled.gt(0) ? canon(slot.cost.div(slot.order.filled)) : null,
      endedAt: slot.endedAt,
      ...(slot.comment !== undefined ? { comment: slot.comment } : {}),
      ...(slot.capped ? { qty: canon(slot.order.qty) } : {}),
      ...(deferred ? { deferred } : {}),
      ...(slot.order.role ? { crossing: isLive(slot) && slot.order.role !== 'maker' } : {}),
      ...extra,
    }
  }

  let undo: (() => void)[] | undefined
  const end = (slot: Slot, state: OrderState, time: number, comment: string) => {
    if (undo) {
      const { state, endedAt, comment } = slot
      undo.push(() => Object.assign(slot, { state, endedAt, comment }))
    }
    slot.state = state
    slot.endedAt = time
    slot.comment = comment
  }

  /** 括号单：出场单能成交的量 = 入场单已成交的量 − 同一组出场单已成交的量；没成交的入场单，出场单睡着。 */
  const pool = (parentId: string): Dec => {
    const parent = slots.get(parentId)
    if (!parent) return ZERO
    if (liquidation?.applies(parent.instrument)) return liquidation.bracketRoom(parentId)
    let left = parent.order.filled
    for (const slot of slots.values()) if (slot.parentId === parentId) left = left.minus(slot.order.filled)
    return left
  }
  const room = (order: EngineOrder): Dec => {
    const slot = slots.get(order.id)
    const left = remaining(order)
    if (slot?.algo) return D.min(left, slot.algo.room())
    if (!slot?.parentId || slot.link !== 'bracket') return left
    const available = pool(slot.parentId)
    return available.lt(left) ? available : left
  }

  /** 与这张委托互斥的委托（按 K 线估算的规则 B6 与 ATAS #843 任意 OCO 组）：同括号单另一腿、同保护组或同 ocoGroupId 的活跃单。 */
  const rivals = (order: EngineOrder): EngineOrder[] => {
    const slot = slots.get(order.id)
    if (!slot) return []
    const members = (parentId: string) => {
      const children = [...slots.values()].filter((item) => item.parentId === parentId)
      const parent = slots.get(parentId)
      return children.some((child) => child.link === 'oco') && parent ? [parent, ...children] : children
    }
    const group = slot.parentId ? members(slot.parentId) : members(slot.order.id).filter((item) => item.link === 'oco')
    const peers = new Set<Slot>(group)
    if (slot.ocoGroupId !== null) {
      for (const item of slots.values()) {
        if (item.accountId === slot.accountId && item.ocoGroupId === slot.ocoGroupId) peers.add(item)
      }
    }
    return [...peers].filter((item) => item !== slot && isLive(item)).map((item) => item.order)
  }

  /**
   * 一批撮合之后收拾括号单、保护单。括号单（bracket）：有一张出场单成交完，另一张撤掉；
   * 入场单已经结束而且没有可平的量，出场单也撤掉。保护单：组里任何一张成交完，其余活跃同组单撤掉。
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

  /** 永续逐张入账时就撤掉互斥单，避免同一笔行情又把另一张撮合掉。 */
  function cancelPeers(filled: Slot, time: number, touched: Set<Slot>) {
    const group = filled.state === 'filled' ? filled.ocoGroupId : null
    if (group === null && !filled.closeOnTrigger) return
    for (const peer of slots.values()) {
      if (peer === filled || !isLive(peer) || peer.accountId !== filled.accountId) continue
      if (group !== null && peer.ocoGroupId === group) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托存档备注
        end(peer, 'canceled', time, 'OCO：同组订单已成交')
      } else if (
        filled.closeOnTrigger &&
        peer.instrument === filled.instrument &&
        !peer.paperExit &&
        peer.parentId === null
      ) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托存档备注
        end(peer, 'canceled', time, '触发即平：已自动撤销竞争挂单')
      } else continue
      touched.add(peer)
    }
  }

  function expireDay(slot: Slot, time: number, touched: Set<Slot>) {
    if (slot.tif !== 'DAY' || slot.createdDay >= utcDayKey(time)) return false
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托存档备注
    end(slot, 'expired', time, 'DAY：当日结束自动过期')
    touched.add(slot)
    return true
  }

  function expireDayOrders(live: Slot[], time: number, touched: Set<Slot>) {
    let keep = 0
    for (const slot of live) if (!expireDay(slot, time, touched)) live[keep++] = slot
    live.length = keep
    return live
  }

  function expireThrough(
    session: number,
    owner: string,
    instrument: string,
    through: number | undefined,
    touched: Set<Slot>,
  ) {
    if (paper || through === undefined) return
    for (const slot of slots.values())
      if (slot.session === session && slot.accountId === owner && slot.instrument === instrument && isLive(slot))
        expireDay(slot, through, touched)
  }

  /** 这一段回放里这个品种、这种撮合口径的在场委托，按账户分。 */
  function liveByAccount(session: number, instrument: string, owner: string) {
    const byAccount = new Map<string, Slot[]>()
    for (const slot of slots.values()) {
      if (slot.session !== session || slot.instrument !== instrument || !isLive(slot)) continue
      if (!paper && slot.accountId !== owner) continue
      const live = byAccount.get(slot.accountId)
      if (live) live.push(slot)
      else byAccount.set(slot.accountId, [slot])
    }
    return byAccount
  }

  /** 撮合前按当前仓位缩量。几张只减仓单都保留，实际成交时再按先后扣减。 */
  function reduceChecked(accountId: string, all: Slot[], balances: Map<string, Dec>, time: number, touched: Set<Slot>) {
    return all.filter((slot) => {
      if (!(slot.reduceOnly || slot.closeOnTrigger) || !reduceRoom) return true
      if (paper?.lookup.account(accountId)?.positionMode === 'hedge') {
        const room = reduceRoom({ accountId, instrument: slot.instrument, side: slot.order.side })
        return room === null || capTo(slot, room, time, touched)
      }
      const net = netFor(accountId, slot.instrument, [slot], balances)
      if (net === null) return true
      const left = slot.order.side === 'sell' ? net : net.negated()
      // 触发即平（#843）跟只减仓一样把数量压到仓位；眼下没有可平的仓时留着等，成交仍由 exitOnly 卡住
      if (!slot.reduceOnly && left.lte(0)) return true
      return capTo(slot, left, time, touched)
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

  /** 永续在引擎扣量前按滑点后的价格逐张结算。其他品种的引擎已累计成交量。 */
  function record(raw: EngineFill, fills: VenueFill[], touched: Set<Slot>, perp?: LiquidationHook): Dec {
    const slot = slots.get(raw.orderId)!
    const { hit, pricing } = paperPriced(slot, raw)
    const fill = {
      accountId: slot.accountId,
      orderId: hit.orderId,
      index: slot.fills + 1,
      instrument: slot.instrument,
      side: slot.order.side,
      price: canon(hit.price),
      qty: canon(hit.qty),
      time: hit.time,
      liquidity: hit.liquidity,
      ...(pricing ? { pricing } : {}),
    }
    const result = perp?.execute(fill)
    const qty = result?.qty ?? hit.qty
    touched.add(slot)
    if (result?.reason) end(slot, 'canceled', hit.time, result.reason)
    else {
      slot.state = remaining(slot.order).lte(perp ? qty : ZERO) ? 'filled' : 'partial'
      if (slot.state === 'filled') slot.endedAt = hit.time
    }
    if (qty.gt(0)) {
      slot.algo?.fill(qty)
      slot.cost = slot.cost.plus(result?.cost ?? hit.price.times(qty))
      slot.fills += 1
      fill.qty = canon(qty)
      fills.push(fill)
      cancelPeers(slot, hit.time, touched)
      if (perp && slot.paperExit) shrinkPeers(slot, qty, touched)
    }
    return qty
  }

  function perpRoom(order: EngineOrder): Dec {
    const slot = slots.get(order.id)!
    if (!isLive(slot)) return ZERO
    const left = room(order)
    if (!exitOnly(slot)) return left
    const held = reduceRoom!({ accountId: slot.accountId, instrument: slot.instrument, side: order.side })
    const batch = paper?.reduction?.(order.id)
    return D.min(left, held ?? left, batch?.qty ?? left)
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
    const settled = slot.order.side === 'sell' ? settledFor(slot.accountId, slot.instrument, print.time, fills) : null
    const left = paperRoom(live, net, settled?.qty ?? null)(slot.order)
    if (((net !== null && exitOnly(slot)) || settled !== null) && !capTo(slot, left, print.time, touched)) return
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
    // 集合竞价只在这一刻整单成交，和随后连续撮合的委托共用本笔合成量。
    const want = remaining(slot.order)
    const qty = print.volume.take(want, ZERO, slot.accountId, (size) => (size.eq(want) ? size : ZERO))
    if (qty.isZero()) {
      end(slot, 'expired', print.time, auctionNotes.missed(kind, target.day))
      touched.add(slot)
      return
    }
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
    record(hits[0]!, fills, touched)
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
    slot.closeOnTrigger ||
    slot.paperExit ||
    slot.parentId !== null ||
    (slot.order.side === 'sell' && specOf(slot.instrument)?.longOnly === true)

  /** 反手的市价单还在成交：同一笔里别的只平仓的单先不撮合（VenueOrderIn.flips）。 */
  const yielding = (all: Slot[]): Slot[] =>
    all.some((slot) => slot.flips) ? all.filter((slot) => slot.flips || !exitOnly(slot)) : all

  /**
   * A 股模拟盘这一刻能卖的数量（T+1）与是哪个交易日；没有这条限制是 null。台账要等整批撮合完才记，
   * 所以把这一批已经成交的（fills）接在台账成交后面一起算。
   */
  function settledFor(accountId: string, instrument: string, time: number, fills: readonly VenueFill[]) {
    if (paper?.lookup.account(accountId)?.paper?.market !== 'ashare') return null
    const batch = fills.filter((fill) => fill.accountId === accountId && fill.instrument === instrument)
    const settled = paper.rules.settled(instrument, time, [...paper.lookup.fills(accountId, instrument), ...batch])
    return settled && { qty: dec(settled.qty), day: settled.day }
  }
  const settledLeft = (mine: Slot[], settled: Dec, newlyFilled: (order: EngineOrder) => Dec): Dec =>
    mine.reduce((left, { order }) => (order.side === 'sell' ? left.minus(newlyFilled(order)) : left), settled)

  // 非永续按批入账，撮合时还要计入同批前面已成交的数量。
  function paperRoom(mine: Slot[], net: Dec | null, settled: Dec | null) {
    const before = new Map(mine.map(({ order }) => [order.id, order.filled]))
    const newlyFilled = (order: EngineOrder) => order.filled.minus(before.get(order.id) ?? order.filled)
    return (order: EngineOrder): Dec => {
      const slot = slots.get(order.id)!
      if (!isLive(slot)) return ZERO
      let cap = room(order)
      if (settled !== null && order.side === 'sell') cap = D.min(cap, settledLeft(mine, settled, newlyFilled))
      if (net === null || !exitOnly(slot)) return cap
      const batch = paper?.reduction?.(order.id)
      let available = batch?.qty
      let held = net
      for (const item of mine) {
        const change = newlyFilled(item.order)
        if (available && batch && change.gt(0) && item.order.side === order.side) {
          const used = paper?.reduction?.(item.order.id)
          if (!used || (used.lots === batch.lots && (!used.lot || !batch.lot || used.lot === batch.lot)))
            available = available.minus(change)
        }
        held = item.order.side === 'buy' ? held.plus(change) : held.minus(change)
      }
      // 括号单由 room 扣掉同组已成交量。持仓 OCO 的另一腿同样不能重复平掉本档的数量。
      if (slot.paperExit && slot.link !== 'bracket')
        for (const peer of rivals(order)) cap = cap.minus(newlyFilled(peer))
      return D.min(cap, available ?? cap, order.side === 'sell' ? held : held.negated())
    }
  }

  /**
   * 这一批撮合时的净仓（台账里的，加上这一批已经成交的）；在场的单都不看仓位时是 null。
   * live 是全部挂着的单，不只是这一笔参与撮合的：这一笔先让开的止损，后面几笔也要用到它。
   */
  function netFor(accountId: string, instrument: string, live: Slot[], balances: Map<string, Dec>): Dec | null {
    if (paper?.lookup.account(accountId)?.positionMode === 'hedge') return null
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

  function shrinkPeers(slot: Slot, qty: Dec, touched: Set<Slot>) {
    for (const peer of rivals(slot.order)) {
      const sibling = slots.get(peer.id)!
      if (remaining(peer).lte(qty)) {
        if (slot.state !== 'filled') continue
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单原因写入订单备注
        end(sibling, 'canceled', slot.endedAt!, 'OCO：另一边已成交')
      } else {
        peer.qty = peer.qty.minus(qty)
        sibling.capped = true
      }
      touched.add(sibling)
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
      if (
        !slot.reduceOnly &&
        !slot.closeOnTrigger &&
        !slot.paperExit &&
        slot.parentId === null &&
        !(stop && exitOnly(slot))
      )
        continue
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
        dropOrphans(live, net, netFor(accountId, live[0]!.instrument, live, balances) ?? net, time, touched)
  }

  /** 这一批吃完了：撮合进度推到 to。要在 emit 之前推，网关把它跟这一批的成交一起写进台账。 */
  function advance(accountId: string, instrument: string, to: number | undefined) {
    if (paper || to === undefined) return
    const at = matched.get(accountId)
    if (to > (at?.[instrument] ?? 0)) matched.set(accountId, { ...at, [instrument]: to })
  }
  /** 撮合这几张单，记下哪几张在这里触发了、从吃单变成挂着：要写进台账，接回来不用再判一次。 */
  function advanceOrders(
    mine: Slot[],
    touched: Set<Slot>,
    time: number,
    last: Dec,
    bid: Dec | null = null,
    ask: Dec | null = null,
  ) {
    if (!mine.some((s) => s.algo)) return mine
    return mine.filter((slot) => {
      if (!slot.algo) return true
      const status = slot.algo.advance(time, last, bid, ask)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同 DAY 过期原因，委托存档备注不随界面语言变
      if (status === 'cancel') end(slot, 'canceled', time, '达到最大追价距离')
      if (status === 'cancel' || slot.algo.needsSave()) touched.add(slot)
      return status === 'live'
    })
  }
  function noting<T>(mine: Slot[], touched: Set<Slot>, match: (recorded: Set<Slot>) => T): T {
    const before = mine.map(({ order }) => [order.triggered, order.role === 'maker'] as const)
    // 永续在撮合内就扣量。和普通撮合一样，先回报触发和身份变化，再按成交顺序回报。
    const recorded = new Set<Slot>()
    const hits = match(recorded)
    mine.forEach((slot, i) => {
      const [triggered, resting] = before[i]!
      if (slot.order.triggered !== triggered || (slot.order.role === 'maker') !== resting) touched.add(slot)
    })
    for (const slot of recorded) touched.add(slot)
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
      liquidation!.affords(accountId, instrument, perpRoom(order), price)
  }

  /** 拿着这个品种的账户，按判断价到线了就强平；before 是平之前先做的（写台账、让先碰到的止损成交）。 */
  function forceOut(tape: Tape, instrument: string, owner: string, time: number, before: (accountId: string) => void) {
    const now = judged(tape, instrument)
    if (!now) return
    const gap = tape.gap || now.gap
    tape.gap = false
    for (const accountId of paper ? liquidation!.holders(instrument) : [owner]) {
      if (!lineHit(accountId, instrument, now.price, now.price)) continue
      liquidation!.run(accountId, { time, gap }, emit, before)
    }
  }
  /** 标记价只触发委托，不给它成交量。强平仍按独立标记价当场处理。 */
  const stopMarks = paper?.judge?.onMark((instrument, price, time) => {
    const now = port.current()
    const tape = now && tapeOf(now.session, instrument, '')
    if (!now || !tape || !liquidation?.applies(instrument)) return
    tape.reference = tape.last
    const mark = num(price)
    tape.current = { time, price: mark, volume: new MarketVolume(null) }
    batch(() => {
      // 触发直接写入当前撮合事务，标记价本身不给保护单供量。
      for (const slot of slots.values()) {
        const { order } = slot
        if (slot.session !== now.session || slot.instrument !== instrument || !isLive(slot)) continue
        if (order.triggerOn !== 'mark' || order.triggered || time <= order.activeFrom) continue
        if (perpRoom(order).lte(0)) continue
        follow(order, mark, dec(specOf(instrument)!.tickSize))
        if (!triggerReached(order, mark)) continue
        order.triggered = true
      }
      forceOut(tape, instrument, '', now.time, () => {})
    })
  })

  function onPrints(session: number, instrument: string, owner: string, raws: RawPrint[], through?: number) {
    const tape = tapeOf(session, instrument, owner)
    if (!tape) return
    const was = { last: tape.last, book: tape.book }
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    const spent: BatchSpent = new Map()
    const watched = liquidation?.applies(instrument) === true
    const judge = paper?.judge
    const source = judge?.source(instrument)
    /** 永续在推进下一笔价格前回报，其他品种仍按批回报。 */
    const flush = (time?: number) => {
      advance(owner, instrument, time)
      if (!touched.size && !fills.length) return
      const orders = [...touched].map((slot) => changeOf(slot))
      touched.clear()
      emit({ fills: fills.splice(0), orders, ...(watched ? { tradesRecorded: true } : {}) })
    }
    /** 撮合这一笔；only 只看这个账户，pick 只看这几张单。 */
    const matchOne = (raw: RawPrint, print: Print, only?: string, pick?: (slot: Slot) => boolean) => {
      const rounds: Round[] = []
      const since = fills.length
      // 每个账户各自看到完整的一笔成交：模拟账户不是行情里的参与者，不互相抢量。
      for (const [accountId, rawEvery] of liveByAccount(session, instrument, owner)) {
        if (only !== undefined && accountId !== only) continue
        const every = raw.only === undefined ? expireDayOrders(rawEvery, print.time, touched) : rawEvery
        if (every.length === 0) continue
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
            (slot) =>
              !slot.auction &&
              (source !== 'mark' || slot.order.triggerOn !== 'mark' || slot.order.triggered) &&
              (raw.only === undefined || slot.order.id === raw.only) &&
              (pick?.(slot) ?? true),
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
        const mine = advanceOrders(
          reduceChecked(accountId, open, balances, print.time, touched),
          touched,
          print.time,
          print.price,
          print.bid,
          print.ask,
        )
        if (mine.length === 0) continue
        // 同一笔行情的集合竞价可能已经把仓位平光。
        const net = watched ? null : netFor(accountId, instrument, every, balances)
        // 预估只问这张单成交以后怎样，不受今天能不能卖影响
        const settled =
          raw.only === undefined && mine.some((slot) => slot.order.side === 'sell')
            ? settledFor(accountId, instrument, print.time, fills)
            : null
        // A 股的触发只管当天：换了交易日，没卖完的按这时的价重新判断（#3490）
        const sells = settled === null ? [] : mine.filter((slot) => slot.order.side === 'sell')
        // 吃单还是挂单也按重新触发那一刻的盘口定，不沿用昨天的
        for (const { order } of sells)
          if (order.triggered && paper?.lookup.order(order.id)?.triggeredDay !== settled?.day) {
            order.triggered = false
            order.role = undefined
          }
        const hits = noting(mine, touched, (recorded) =>
          matchPrint(
            mine.map((slot) => slot.order),
            print,
            rules,
            watched ? perpRoom : paperRoom(mine, net, settled?.qty ?? null),
            watched ? (fill) => record(fill, fills, recorded, liquidation) : undefined,
            paper ? accountId : '',
            follow,
            watched ? undefined : (fill) => record(fill, fills, recorded),
            pick || raw.only ? undefined : raw.mbo,
          ),
        )
        for (const slot of sells)
          if (slot.order.triggered && isLive(slot) && !paper?.lookup.order(slot.order.id)?.triggeredDay)
            trigger(slot.order.id, true, settled?.day)
        if (net !== null) {
          balances.set(accountId, netAfter(hits, net))
          for (const hit of hits) {
            const slot = slots.get(hit.orderId)!
            if (slot.paperExit) shrinkPeers(slot, hit.qty, touched)
          }
        }
      }
      settle(rounds, fills.slice(since), balances, print.time, touched)
      // 入场单刚成交，随单的限价腿从这一刻起挂上去：吃单还是挂单按现在的价定
      for (const { live } of rounds)
        for (const slot of live)
          if (slot.link === 'bracket' && isLive(slot) && slot.order.role === undefined && room(slot.order).gt(0)) {
            // 止损腿和按标记价触发的限价腿没有吃单挂单之分：什么都没改就不记，不然台账每笔行情换一次 rev（#3320）
            const role = roleNow(slot)
            if (role === undefined) continue
            slot.order.role = role
            touched.add(slot)
          }
    }
    let lastTrade: number | undefined
    // 已按品种过滤的模拟逐笔不再和批尾比时间，仍在逐笔撮合时才更新判断价。
    for (const raw of raws) {
      if (!source && !raw.reference && tape.current && raw.time < tape.current.time) continue
      const print = toPrint(raw)
      tape.reference = raw.reference ? print.price : undefined
      tape.shownAt = print.time
      tape.book = { bid: print.bid, ask: print.ask, mark: print.mark ?? null, oldMark: print.oldMark ?? null }
      tape.oldTrades = raw.reference === true && raw.oldTrades === true
      if (raw.reference) continue
      tape.current = print
      lastTrade = print.time
      if (source === 'last') judge?.traded(instrument, raw.price)
      lastSeen.set(session, print.time)
      if (!watched || raw.only !== undefined) {
        matchOne(raw, print)
        continue
      }
      advance(owner, instrument, print.time)
      for (const id of paper ? liquidation!.holders(instrument) : [owner])
        liquidation!.resume(id, instrument, print.time, emit)
      if (source !== 'mark') {
        forceOut(tape, instrument, owner, print.time, (accountId) => {
          matchOne(raw, print, accountId, stopsAhead(accountId, instrument, print.price))
          flush(print.time)
        })
      }
      matchOne(raw, print)
      // 回放确认到的时刻随本批一起提交，成交时间仍取各笔的交易所时间。
      flush(through ?? print.time)
    }
    expireThrough(session, owner, instrument, through, touched)
    flush(through ?? lastTrade)
    // 成交先进台账再说价变了：听的人这时算的是成交以后的账户
    if (tape.last !== was.last || tape.book !== was.book) notifyPrice(instrument, tape)
  }

  /** 永续按同一根 K 线的撮合队列走，路径跨过强平线时先处理强平。 */
  function walkBar(session: number, instrument: string, accountId: string, bar: BarPrint, tape: Tape) {
    const live = liveByAccount(session, instrument, accountId).get(accountId) ?? []
    const rules = rulesFor(accountId, instrument)
    if (!rules) return
    const matcher = barMatcher(bar, rules)
    if (live.length === 0 && !liquidation!.line(accountId, instrument)) {
      tape.current = matcher.legs.at(-1)!
      return
    }
    // 这一根从头到尾同步走完，中间每一次写台账都带上「撮合到这一根收盘」
    advance(accountId, instrument, bar.end)
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    const every = expireDayOrders(live, bar.time, touched)
    const mine = advanceOrders(
      reduceChecked(accountId, yielding(every), balances, bar.time, touched),
      touched,
      bar.time,
      bar.open,
    )
    const queue = matcher.queueOf(
      mine.map((slot) => slot.order),
      rivals,
    )
    let net = netFor(accountId, instrument, every, balances)
    const flush = (time: number) => {
      settle([{ accountId, live: every, net }], fills, balances, time, touched)
      if (touched.size === 0 && fills.length === 0) return
      const update = {
        fills: fills.splice(0),
        orders: [...touched].map((slot) => changeOf(slot)),
        tradesRecorded: true as const,
      }
      touched.clear()
      emit(update)
    }
    matcher.legs.forEach((leg, k) => {
      const to = leg.price
      const current = { time: leg.time, price: k === 0 ? bar.open : matcher.legs[k - 1]!.price, volume: leg.volume }
      tape.current = current
      liquidation!.resume(accountId, instrument, leg.time, emit)
      /** 缺价或本点无余量时，这一段不再试。 */
      let skip = false
      for (let turn = 0; turn < 100; turn += 1) {
        // 一开盘就两个都越过了：路上先碰到的止损先走；钱不够的直接强平
        const cursor = current.price
        const pick =
          skip || !lineHit(accountId, instrument, cursor, cursor) ? null : stopsAhead(accountId, instrument, cursor)
        let hit: Dec | null = null
        const round = queue.filter(
          (order) => isLive(slots.get(order.id)!) && (pick === null || pick(slots.get(order.id)!)),
        )
        noting(mine, touched, (recorded) =>
          matcher.step(k, round, {
            roles: true,
            moveStop: follow,
            room: perpRoom,
            execute: (fill) => record(fill, fills, recorded, liquidation),
            before: (point) => {
              hit = skip || pick ? null : lineHit(accountId, instrument, current.price, point)
              if (hit) return false
              current.price = point
              return true
            },
          }),
        )
        hit ??= skip ? null : lineHit(accountId, instrument, current.price, pick ? current.price : to)
        if (!hit) {
          if (pick) continue
          break
        }
        flush(leg.time)
        current.price = hit
        skip = !liquidation!.run(accountId, { time: leg.time, gap: false }, emit)
        net = netFor(accountId, instrument, every, balances)
      }
      current.price = to
    })
    flush(bar.end - 1)
  }

  /** 按 K 线估算的账户：每根已收盘的最细 K 线按估算路径撮合（matching.ts 的 matchBar）。 */
  function onBars(session: number, instrument: string, owner: string, raws: RawBar[], through?: number) {
    const tape = tapeOf(session, instrument, owner)
    if (!tape) return
    const fills: VenueFill[] = []
    const touched = new Set<Slot>()
    const balances = new Map<string, Dec>()
    let lastBar: number | undefined
    for (const raw of raws) {
      if (!raw.reference && tape.current && raw.time < tape.current.time) continue
      const bar = toBar(raw)
      tape.reference = raw.reference ? bar.close : undefined
      if (raw.reference) continue
      lastBar = bar.end
      lastSeen.set(session, bar.end - 1)
      if (liquidation?.applies(instrument)) {
        walkBar(session, instrument, owner, bar, tape)
        continue
      }
      const legs = barPath(bar)
      tape.current = legs.at(-1)!
      const rounds: Round[] = []
      const since = fills.length
      for (const [accountId, rawEvery] of liveByAccount(session, instrument, owner)) {
        const every = expireDayOrders(rawEvery, bar.time, touched)
        if (every.length === 0) continue
        const all = yielding(every)
        const rules = rulesFor(accountId, instrument)
        if (!rules) continue
        const mine = advanceOrders(
          reduceChecked(accountId, all, balances, bar.time, touched),
          touched,
          bar.time,
          bar.open,
        )
        if (mine.length === 0) continue
        const net = netFor(accountId, instrument, every, balances)
        const hits = noting(mine, touched, (recorded) =>
          matchBar(
            mine.map((slot) => slot.order),
            bar,
            rules,
            paperRoom(mine, net, null),
            rivals,
            (fill) => record(fill, fills, recorded),
            legs,
            follow,
          ),
        )
        rounds.push({ accountId, live: every, net })
        if (net !== null) balances.set(accountId, netAfter(hits, net))
      }
      settle(rounds, fills.slice(since), balances, bar.end - 1, touched)
    }
    expireThrough(session, owner, instrument, through, touched)
    advance(owner, instrument, through ?? lastBar)
    if (touched.size > 0 || fills.length > 0) emit({ fills, orders: [...touched].map((slot) => changeOf(slot)) })
    if (raws.length > 0) notifyPrice(instrument, tape)
  }

  const emit = (update: VenueUpdate) => {
    for (const listener of listeners) listener(update)
  }

  function flushSlices() {
    const orders: VenueOrderChange[] = []
    for (const slot of slots.values()) {
      if (isLive(slot) && slot.algo?.needsSave(true)) orders.push(changeOf(slot))
    }
    if (orders.length) emit({ orders, fills: [] })
  }

  /** 回放账户的这个品种上次撮合到哪一刻。 */
  const startOf = (account: Account, instrument: string): number | null =>
    matched.get(account.id)?.[instrument] ?? account.replay?.matchedTo?.[instrument] ?? account.replay?.lastTime ?? null

  function stopMatching() {
    stopMarks?.()
    for (const tape of tapes.values()) tape.stop()
    tapes.clear()
    slots.clear()
    matched.clear()
    lastSeen.clear()
  }

  function failStop(): Message {
    if (stopped) return stopped
    stopped = paper
      ? /*i18n*/ {
          id: 'execution.venue.paperStopped',
          message: '存盘失败，模拟撮合已停；重启本机服务后从上次存好的状态继续',
        }
      : /*i18n*/ {
          id: 'execution.venue.replayStopped',
          message: '存盘失败，模拟撮合已停；重新打开这次回放后从上次存好的状态继续',
        }
    stopMatching()
    return stopped
  }

  function batch<T>(run: () => T, command = false) {
    if (stopped) return reject('venue', stopped)
    return liquidation ? liquidation.batch(run, failStop, command) : run()
  }

  /** 开始收 after 之后的行情。没有挂单时从当下起就行：没有单，之前的行情撮合不出什么。 */
  function ensureTape(session: number, account: Account, instrument: string, after: number) {
    const key = tapeKey(session, instrument, account.id)
    if (stopped || tapes.has(key)) return
    const entry: Tape = {
      stop: () => {},
      get last() {
        return this.reference === undefined ? (this.current?.price ?? null) : this.reference
      },
      reference: undefined,
      shownAt: 0,
      down: false,
      oldTrades: false,
      current: null,
      gap: paper !== undefined && (liquidation?.holders(instrument).length ?? 0) > 0,
      book: NO_BOOK,
      feed: paper ? null : { state: 'loading' },
    }
    tapes.set(key, entry)
    const onState = (state: ReplayFeedState) => {
      if (tapes.get(key) !== entry) return
      if (paper) {
        // 模拟盘的行情断了还照旧撮合（没有新的成交价就不撮合），只把手上的价标成「停在那一刻」
        if (entry.down === (state !== null)) return
        entry.down = state !== null
        notifyPrice(instrument, entry)
        return
      }
      if (JSON.stringify(entry.feed) === JSON.stringify(state)) return
      entry.feed = state
      emit({ fills: [], orders: [] })
    }
    const receive =
      <T>(match: (session: number, instrument: string, owner: string, items: T[], to?: number) => void) =>
      (items: T[], to?: number) => {
        if (tapes.get(key) === entry) batch(() => match(session, instrument, account.id, items, to))
      }
    const resting: QueueOrders = () => {
      const accounts: ReturnType<QueueOrders> = new Map()
      for (const [id, live] of liveByAccount(session, instrument, account.id)) {
        const limits = live.flatMap(({ order }) => {
          if (!order.limit || order.role !== 'maker' || (order.type === 'stop_limit' && !order.triggered)) return []
          const qty = room(order).toNumber()
          return qty > 0 ? [{ id: order.id, side: order.side, price: order.limit.toNumber(), qty, seq: order.seq }] : []
        })
        if (limits.length) accounts.set(id, limits)
      }
      return accounts
    }
    entry.stop =
      fidelityOf(account.id) === 'bar'
        ? port.bars(session, instrument, receive(onBars), onState, after)
        : port.tape(session, instrument, receive(onPrints), onState, after, paper ? resting : undefined)
    if (stopped) entry.stop()
  }

  let activeSession = port.current()?.session
  /**
   * 回放变了：先补存冰山单的周期内收盘价，再把旧会话的委托撤出场所（暂停的会话里挂单留着，接着继续时 restore 接回；
   * 要不要过期由 Gateway 在结束回放交易时定），那一段的逐笔订阅撤掉。
   */
  function onReplayChanged() {
    const current = port.current()
    if (current?.session !== activeSession) flushSlices()
    if (!paper && current?.session !== activeSession) stopped = null
    activeSession = current?.session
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
    return limitRole(slot.accountId, slot.instrument, order.side, order.limit)
  }
  const limitRole: ReplayVenue['limitRole'] = (accountId, instrument, side, limit) => {
    const current = port.current()
    if (!current || fidelityOf(accountId) === 'bar' || port.barCopy) return 'maker'
    const tape = tapeOf(current.session, instrument, accountId)
    if (!tape || tape.down || tape.oldTrades) return 'maker'
    const quote = paper?.bookQuote?.(instrument, accountId)
    if (quote) {
      const bid = quote.bid === null ? null : num(quote.bid)
      const ask = quote.ask === null ? null : num(quote.ask)
      return roleOf(side, limit, { bid, ask, last: null }) ?? 'maker'
    }
    return roleOf(side, limit, { ...tape.book, last: tape.last }) ?? 'maker'
  }

  const feedOf = (session: number, instrument: string, accountId: string): ReplayFeedState =>
    tapeOf(session, instrument, accountId)?.feed ?? null

  const common = paper
    ? {
        id: 'paper',
        source: 'paper' as const,
        // 当日有效（ATAS #843）与次日开盘、今日收盘（#3044，仅 A 股模拟盘市价单）
        tifs: ['GTC', 'DAY', 'at_open', 'at_close'] as Tif[],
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
        ashare: (account: Account, instrument: string, tif?: Tif, exempt?: ReadonlySet<string>, needLimits = true) => {
          if (account.paper?.market !== 'ashare') return { ok: true as const, context: null }
          const current = port.current()?.time ?? Date.now()
          // 次日开盘单按它要成交的那一刻判（#3044）：收单时段按开盘那一刻、T+1 可卖按那一天（今天买的明天开盘能卖）
          const now = tif === 'at_open' ? (paper.rules.auction?.(instrument, 'open', current)?.at ?? current) : current
          // 挂着的卖单占可卖：可卖由服务按台账包的 sellableOfTrades 算，跟仓位表同一个函数
          const reserved = sellReservation(
            paper.lookup.ordersOf(account.id),
            account.id,
            instrument,
            (order) => (order.state === 'working' || order.state === 'partial') && !exempt?.has(order.id),
          )
          const verdict = paper.rules.ashare({
            instrument,
            needLimits,
            now,
            held: Math.max(0, Number(paper.lookup.net(account.id, instrument))),
            fills: paper.lookup.fills(account.id, instrument),
            reserved: canon(reserved.qty),
          })
          if (!verdict.ok) return verdict
          return { ok: true as const, context: { ...verdict.context, localOrders: true } }
        },
      }
    : { id: 'replay', source: 'replay' as const, tifs: ['GTC', 'DAY'] as Tif[] }

  function addOrder(order: VenueOrderIn | VenueRestoreIn, account: Account, session: number, time: number) {
    const saved = 'filledQty' in order ? order : undefined
    const filled = saved ? dec(saved.filledQty) : ZERO
    const row = paper && account.paper?.market === 'crypto' ? paper.lookup.order(order.id) : undefined
    const reverseClose = row?.by === 'strategy' && row.reduceOnly && strategyLeg(row.clientId)?.kind === 'reverse'
    seq = Math.max(seq + 1, saved?.queue ?? 0)
    const slot: Slot = {
      order: {
        id: order.id,
        side: order.side,
        type: order.type,
        qty: dec(order.qty),
        filled,
        limit: order.price === null ? null : dec(order.price),
        stop: order.stopPrice === null ? null : dec(order.stopPrice),
        get triggered() {
          return triggered(this.id)
        },
        set triggered(value: boolean) {
          trigger(this.id, value)
        },
        ...(order.triggerPxType === 'mark' ? { triggerOn: 'mark' as const } : {}),
        activeFrom: saved?.activeFrom ?? time,
        ...(reverseClose ? { reverseClose: true } : {}),
        seq,
      },
      accountId: order.accountId,
      instrument: order.instrument,
      session,
      parentId: order.parentId,
      link: order.parentId === null ? null : order.link,
      state: saved?.state ?? 'working',
      cost: saved?.cost ?? ZERO,
      fills: saved?.fills ?? 0,
      endedAt: null,
      comment: undefined,
      // 随单腿要等入场，没仓位时只撤独立的只减仓单。
      reduceOnly: order.reduceOnly === true && (order.parentId === null || (order.link === 'oco' && !row)),
      paperExit: !!row && (order.parentId !== null || exitLegOf(row)?.protection === true),
      tif: order.tif ?? 'GTC',
      createdDay: utcDayKey(saved?.createdAt ?? time),
      ocoGroupId: order.ocoGroupId ?? null,
      closeOnTrigger: order.closeOnTrigger === true,
      flips: order.flips === true,
      capped: false,
      auction: auctionOf(order.tif, order.instrument, saved?.auctionSince ?? time, saved?.deferrals ?? 0, time),
    }
    if (order.slice) {
      const spec = specOf(order.instrument)!
      slot.order.sliceStep = dec(spec.qtyStep)
      slot.algo = simulation(order.slice, slot.order, slot.reduceOnly, dec(spec.qtyStep), dec(spec.tickSize))
    }
    slots.set(order.id, slot)
    return slot
  }

  const venue = {
    ...common,
    stopped: () => stopped,
    command: (run) => batch(run, true),
    restrictOrder(id) {
      const slot = slots.get(id)
      if (!slot || slot.reduceOnly) return
      undo?.push(() => {
        slot.reduceOnly = false
      })
      slot.reduceOnly = true
    },
    take(account, instrument, want) {
      const session = sessionOf(account)
      const point = session === null ? null : tapeOf(session, instrument, account.id)?.current
      const rules = rulesFor(account.id, instrument)
      // 强平和普通单用同一份撮合步长：各用各的，部分成交留下的零头强平永远清不掉
      return (rules && point?.volume.take(want, rules.qtyStep, paper ? account.id : '')) ?? ZERO
    },
    limitRole,
    reduceOnly: true,
    // 独立标记价只在 onMark 判触发；没有独立标记流时沿用逐笔规则。
    triggerPxTypes: ['last', 'mark'] as const,
    bindRef: () => {
      const current = port.current()
      return current ? `${token}:${current.session}` : null
    },
    check(account) {
      if (stopped) return reject('venue', stopped)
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
        return reject(
          'venue',
          /*i18n*/ {
            id: 'execution.venue.notReplayAccount',
            message: '账户「{name}」不是回放账户，回放场所不接',
            values: { name: account.name },
          },
        )
      const session = sessionOf(account)
      const current = port.current()
      if (session === null || !current || current.session !== session)
        return reject(
          'ended',
          /*i18n*/ {
            id: 'execution.venue.replayBoundEnded',
            message: '账户「{name}」绑定的那一段回放已经结束，不能再下单',
            values: { name: account.name },
          },
        )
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
        return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
      if (slots.has(order.id))
        return reject('invalid', /*i18n*/ { id: 'execution.venue.duplicateOrder', message: '重复的订单' })
      if (!specOf(order.instrument))
        return reject('unknown', /*i18n*/ { id: 'execution.venue.unknownInstrument', message: '场所不认得这个品种' })
      // 没有成交数据的地方收了也是一直挂着：当场拒，说清怎么办（模拟盘行情断不断由它自己的规则管）。
      if (!paper) ensureTape(session, account, order.instrument, current.time)
      const feed = paper ? null : feedOf(session, order.instrument, order.accountId)
      if (feed?.state === 'loading')
        return reject(
          'venue',
          /*i18n*/ {
            id: 'execution.venue.replayDataLoading',
            message: '正在取这一段的成交数据，还不知道单能不能成交：取到了再下',
          },
        )
      if (feed?.state === 'none')
        return reject(
          'venue',
          /*i18n*/ {
            id: 'execution.venue.noReplayData',
            message: '这段没有成交数据，单不会成交：往前放到有 K 线的地方，或点回放条上的「重选起点」换一段',
          },
        )
      if (feed?.state === 'failed')
        return reject(
          'venue',
          /*i18n*/ {
            id: 'execution.venue.replayDataFailed',
            message: '这段的成交数据取不到，单不会成交：{detail}。检查网络后再下，取到了会自动恢复',
            values: { detail: feed.detail },
          },
        )
      const slot = addOrder(order, account, session, current.time)
      undo?.push(() => slots.delete(order.id))
      ensureTape(session, account, order.instrument, current.time)
      slot.order.role = roleNow(slot)
      const { role } = slot.order
      if (!paper || role)
        onAccepted?.(order.id, { ...(paper ? {} : { queue: seq }), ...(role ? { crossing: role === 'taker' } : {}) })
      return { ok: true }
    },
    beginPlan() {
      if (undo) throw new Error('撮合场所不能嵌套执行计划')
      const journal: (() => void)[] = []
      const before = seq
      undo = journal
      return (commit) => {
        undo = undefined
        if (commit) return
        for (let i = journal.length - 1; i >= 0; i--) journal[i]!()
        seq = before
      }
    },
    amend(orderId, patch) {
      const slot = slots.get(orderId)
      if (!slot || !isLive(slot))
        return reject('unknown', /*i18n*/ { id: 'execution.venue.orderNotLive', message: '这张订单不在场上' })
      const current = port.current()
      if (!current || current.session !== slot.session)
        return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
      if (undo) {
        const previous = slot.order
        const state = slot.state
        undo.push(() => Object.assign(slot, { order: previous, state }))
        // 保留 triggered 的读写器，改价不能切断与台账触发状态的联系。
        slot.order = Object.defineProperties({} as EngineOrder, Object.getOwnPropertyDescriptors(previous))
      }
      const { order } = slot
      if (patch.price !== undefined && order.type !== 'limit' && order.type !== 'stop_limit')
        return reject('invalid', /*i18n*/ { id: 'execution.venue.noLimitPrice', message: '这张订单没有限价' })
      if (patch.stopPrice !== undefined && order.type !== 'stop' && order.type !== 'stop_limit')
        return reject('invalid', /*i18n*/ { id: 'execution.venue.noTriggerPrice', message: '这张订单没有触发价' })
      const extra: Partial<VenueOrderChange> = {}
      if (patch.exit) extra.exit = patch.exit
      let reset = false
      if (patch.qty !== undefined) {
        const qty = dec(patch.qty)
        if (paper && slot.instrument === 'SIM1USDT-PERP.SIM' && qty.gt(order.qty)) reset = true
        if (qty.lt(order.filled) || qty.lte(0))
          return reject(
            'invalid',
            /*i18n*/ { id: 'execution.venue.qtyBelowFilled', message: '新数量不能小于已成交的量' },
          )
        order.qty = qty
        extra.qty = canon(qty)
      }
      if (patch.triggerPxType !== undefined) {
        if (patch.triggerPxType === 'mark') order.triggerOn = 'mark'
        else delete order.triggerOn
        extra.triggerPxType = patch.triggerPxType
      }
      if (patch.price !== undefined) {
        const price = dec(patch.price)
        reset ||= !paper || slot.instrument !== 'SIM1USDT-PERP.SIM' || !order.limit?.eq(price)
        order.limit = price
        extra.price = canon(order.limit)
      }
      if (patch.stopPrice !== undefined) {
        order.stop = dec(patch.stopPrice)
        extra.stopPrice = canon(order.stop)
        reset = true
      }
      // 改价等于重新排队：之后的逐笔才参与，排在同价委托的后面（交易所通用做法，具体到 ATAS、TradingView 待核对）。
      if (reset) {
        seq += 1
        order.seq = seq
        order.activeFrom = current.time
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
        return reject('ended', /*i18n*/ { id: 'execution.venue.orderEnded', message: '这张订单已经结束' })
      const time = port.current()?.time ?? Date.now()
      const touched = new Set<Slot>([slot])
      end(slot, 'canceled', time, why)
      settleBrackets(time, touched)
      return { ok: true, update: { fills: [], orders: [...touched].map((item) => changeOf(item)) } }
    },
    restore(orders: VenueRestoreIn[], account: Account) {
      const session = sessionOf(account)
      const current = port.current()
      if (session === null || !current || current.session !== session)
        return reject('ended', /*i18n*/ { id: 'execution.ended.replayEnded', message: '回放已经结束' })
      for (const order of orders) {
        if (slots.has(order.id)) continue
        if (!specOf(order.instrument))
          return reject('unknown', /*i18n*/ { id: 'execution.venue.unknownInstrument', message: '场所不认得这个品种' })
        const slot = addOrder(order, account, session, current.time)
        // 接回时沿用提交时的身份，旧单没有记的按挂单算。
        if (order.crossing !== undefined) slot.order.role = order.crossing ? 'taker' : 'maker'
        else if (order.type === 'limit' && order.triggerPxType !== 'mark' && order.link !== 'bracket')
          slot.order.role = 'maker'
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
      // 模拟盘重启不补行情。回放先补退出当日的成交，等行情或确认进度跨日再过期。
      if (paper)
        for (const order of orders) {
          const slot = slots.get(order.id)
          if (slot && isLive(slot)) expireDay(slot, current.time, missed)
        }
      if (missed.size > 0) batch(() => emit({ fills: [], orders: [...missed].map((slot) => changeOf(slot)) }))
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
      const stoppedAt = tape.down ? tape.shownAt : null
      return {
        last: canon(tape.last),
        bid: text(bid),
        ask: text(ask),
        mark: text(mark),
        oldMark: text(oldMark),
        oldTrades: tape.oldTrades,
        stoppedAt,
      }
    },
    judgedPrice: (account, instrument) => {
      const session = sessionOf(account)
      const tape = session === null ? undefined : tapeOf(session, instrument, account.id)
      const now = tape ? judged(tape, instrument) : null
      return now ? { mark: canon(now.price), markSource: now.source } : { mark: null, markSource: 'last' }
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
      return () => {
        // 网关先退订回报再销毁场所，最后一笔收盘价要在写台账的监听器离开前送出。
        if (listeners.size === 1 && listeners.has(listener)) flushSlices()
        listeners.delete(listener)
      }
    },
    dispose() {
      stopWatching()
      stopMatching()
      listeners.clear()
      priceListeners.clear()
    },
  } satisfies ReplayVenue
  return venue
}
