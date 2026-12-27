// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Ledger persistence for venue fills/updates, held-leg synchronization, and closed-position exit sweeps.
 */
import {
  type Ledger,
  canon,
  D,
  dec,
  paperFeeItems,
  paperRatesFor,
  type Dec,
  type Fee,
  type PaperMeta,
  type Account,
  type InstrumentSpec,
  type Order,
  type Side,
  type ReconcileRun,
  type TriggerPxType,
  BRACKET_TAG,
  exitLegOf,
  legComment,
  type ExitLegName,
  bracketEntryOf,
  messageText,
  type Logger,
} from '@katanaview/ledger'
import { spotFlatIsSure } from '../fill-audit.ts'
import { reject, type GatewayResult, type Venue, type VenueOrderChange, type VenueUpdate } from '../types.ts'
import { at, splitPair } from '../at.ts'
import {
  type GatewayState,
  DIR_ABOVE,
  DIR_BELOW,
  HELD_PREFIX,
  EMUL_PREFIX,
  type GatewayDeps,
  isLiveOrder,
  type LegMode,
  type Closing,
  type UpdateOrdersFn,
  type LedgerWriteFn,
  type VenueExitsApi,
} from './types.ts'

/** Dependency contract for createLedgerSync. */
export interface LedgerSyncDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly write: LedgerWriteFn
  readonly updateOrders: UpdateOrdersFn
  readonly log: Logger
  readonly commissions: Map<string, { rate: Dec; perUnit: Dec }>
  readonly transaction: <T>(run: () => T) => T
  readonly wallNow: () => number
  readonly venue: Venue
  readonly bump: (patch?: Partial<GatewayState>) => void
  readonly lockEngaged: () => boolean
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly orderOf: (id: unknown) => Order | undefined
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly attempt: (key: string, run: () => void) => void
  readonly markFollowUpsDue: () => void
  readonly isFollowUpsDue: () => boolean
  readonly syncRisk: (account: Account) => void
  readonly syncRiskAll: () => void
  readonly exits: VenueExitsApi
  readonly closing: Map<string, Closing>
  readonly sweeping: Set<string>
  readonly unsentLegs: Set<string>
  readonly replacing: Map<string, { at: number; resume: () => void }>
  readonly protectionGroup: (order: Order) => string
  readonly settleReplacements: () => void
  readonly cancelOrder: (order: Order, reason?: string) => GatewayResult
  readonly floorToStep: (qty: Dec, instrument: string) => Dec
  readonly reduceRoom: (order: { accountId: string; instrument: string; side: Side }) => Dec | null
  readonly isReportSplit: (accountId: string, instrument: string) => boolean
  readonly exchangePosition: (accountId: string, instrument: string) => 'zero' | 'held' | 'unsure' | null
  readonly specCache: Map<string, InstrumentSpec>
}

/**
 * Ledger persistence for venue fills/updates, held-leg synchronization, and closed-position exit sweeps.
 */
export function createLedgerSync(ctx: LedgerSyncDeps) {
  const {
    deps,
    ledger,
    write,
    updateOrders,
    log,
    commissions,
    transaction,
    wallNow,
    venue,
    bump,
    lockEngaged,
    accountOf,
    ordersOf,
    orderOf,
    venueFor,
    ensureSpec,
    netQty,
    attempt,
    markFollowUpsDue,
    isFollowUpsDue,
    syncRisk,
    syncRiskAll,
    exits,
    closing,
    sweeping,
    unsentLegs,
    replacing,
    protectionGroup,
    settleReplacements,
    cancelOrder,
    floorToStep,
    reduceRoom,
    isReportSplit,
    exchangePosition,
    specCache,
  } = ctx

  // ---- 写台账 ----

  /** 模拟盘的费用（#1108）：佣金（有下限）、印花税（只卖出）、过户费，三项分开记，台账里各是一条。 */
  function paperFees(
    meta: PaperMeta,
    account: Account,
    spec: InstrumentSpec,
    side: Side,
    price: string,
    qty: string,
    role: 'maker' | 'taker',
  ): Fee[] {
    return paperFeeItems(paperRatesFor(meta, spec.kind, role), side, dec(price).times(dec(qty))).flatMap(
      ([kind, amount]) => (amount.gt(0) ? [{ kind, amount: canon(amount), currency: account.currency }] : []),
    )
  }

  function feeFor(
    account: Account,
    spec: InstrumentSpec,
    price: string,
    qty: string,
    side: Side,
    role: 'maker' | 'taker',
  ) {
    if (account.paper) return paperFees(account.paper, account, spec, side, price, qty, role)
    const rule = commissions.get(account.id)
    if (!rule) return []
    const amount = dec(price)
      .times(dec(qty))
      .times(dec(spec.contractSize))
      .times(rule.rate)
      .plus(dec(qty).times(rule.perUnit))
    return amount.gt(0) ? [{ kind: 'commission' as const, amount: canon(amount), currency: account.currency }] : []
  }

  /** 把场所的一批动静写进台账：成交 → trade.add，委托状态 → order.update；成交、委托状态、风控状态在一个事务里。 */
  function persist(update: VenueUpdate) {
    transaction(() => persistNow(update))
  }

  function persistNow(update: VenueUpdate) {
    const byAccount = new Map<string, VenueUpdate['fills']>()
    for (const fill of update.fills) byAccount.set(fill.accountId, [...(byAccount.get(fill.accountId) ?? []), fill])
    for (const [accountId, fills] of byAccount) {
      const account = accountOf(accountId)
      if (!account) continue
      const result = write({
        type: 'trade.add',
        account: accountId,
        trades: fills.map((fill) => ({
          instrument: fill.instrument,
          side: fill.side,
          qty: fill.qty,
          price: fill.price,
          time: fill.time,
          execId: `${fill.orderId}:${fill.index}`,
          orderId: fill.orderId,
          liquidity: fill.liquidity,
          fees: feeFor(account, specCache.get(fill.instrument)!, fill.price, fill.qty, fill.side, fill.liquidity),
          ...(fill.pricing ? { pricing: fill.pricing } : {}),
        })),
      })
      if (!result.ok) log.error('execution', `回放成交没能写进台账：${messageText(result.message)}`)
      else advanceProgress(account, Math.max(...fills.map((fill) => fill.time)))
    }
    const known = new Map(ordersOf().map((order) => [order.id, order]))
    const updates = update.orders.flatMap((change) => {
      const order = known.get(change.orderId)
      return order && isLiveOrder(order) ? [{ id: change.orderId, patch: withCleared(change) }] : []
    })
    if (updates.length > 0) {
      const result = updateOrders(updates)
      // 触发、缩量也会影响后面的撮合：进度跟着一起写，接回来不会拿触发过的单再吃触发以前的行情
      const moved = new Set(updates.map(({ id }) => known.get(id)!.accountId))
      for (const accountId of moved) {
        const account = accountOf(accountId)
        if (account && !byAccount.has(accountId)) advanceProgress(account, null)
      }
      if (!result.ok) log.error('execution', `场所的委托状态没能写进台账：${messageText(result.message)}`)
    }
    // 网关代管的括号单腿跟着入场单（或它自己）的成交走
    const entries = new Set<string>()
    for (const change of update.orders) {
      const order = known.get(change.orderId)
      if (!order) continue
      if (isHeldLeg(order) && order.parentId) entries.add(order.parentId)
      else if (order.exchangeOrderId === null || !isBracketLeg(order)) entries.add(order.id)
    }
    for (const id of entries) syncHeldLegs(id)
    settleReplacements()
    exits.note(update)
    for (const { orderId, why } of update.cancelFailed ?? []) if (sweeping.has(orderId)) markStuck(orderId, why)
    // 异步场所：发出后没回话的标待核实；请求有了结果的清掉在途记录（先标待核实再清：同一批里核实完的不会留着）
    if (update.unverified && update.unverified.length > 0) deps.inflight?.unverified?.(update.unverified)
    if (update.settled && update.settled.length > 0) deps.inflight?.after(update.settled)
    // 成交改了持仓：持仓平了或者反向了，原来的保护单（止盈止损）不再有意义，量比持仓大的缩到持仓那么大。
    const swept = new Set(update.fills.map((fill) => `${fill.accountId}|${fill.instrument}`))
    for (const { orderId } of update.cancelFailed ?? [])
      for (const [key, { cleared }] of closing) if (cleared?.delete(orderId)) swept.add(key)
    // 模拟盘部分成交后撤余单只回委托状态。此时附件才转为持仓保护，能保护的量还要扣去已经出场的量。
    // 只看刚结束的入场单，收缩或撤销附件自己的回报不会再触发清理。
    const remainingByEntry = new Map<string, Dec>()
    for (const { id, patch } of updates) {
      if (patch.state !== 'canceled' && patch.state !== 'expired') continue
      const entry = known.get(id)!
      if (entry.state !== 'partial' || isBracketLeg(entry) || isProtection(entry)) continue
      const account = accountOf(entry.accountId)
      if (account?.source !== 'paper' || account.paper?.market !== 'crypto') continue
      const legs = legsOfEntry(entry)
      if (!legs.some(isLiveOrder)) continue
      const remaining = legs.reduce((left, leg) => left.minus(leg.filledQty), dec(patch.filledQty))
      remainingByEntry.set(id, D.max(remaining, 0))
      swept.add(`${entry.accountId}|${entry.instrument}`)
    }
    for (const key of swept) {
      const [accountId, instrument] = splitPair(key, '|')
      sweepProtection(accountId, instrument, remainingByEntry)
      sweepClosedExits(accountId, instrument)
    }
    // 成交改了盈亏与敞口：看看有没有限额越线（越线就给这个账户下锁）。
    for (const accountId of new Set(update.fills.map((fill) => fill.accountId))) {
      const account = accountOf(accountId)
      if (account && venueFor(account)) syncRisk(account)
    }
    exits.step()
  }

  /**
   * 回放账户的进度写进台账：见到的最后一刻（接着继续时要核对），和每个品种已经撮合到哪一刻（接着继续从那里往后补）。
   * 跟同一批成交一起写：不会成交写了、进度没写，接回来把同一段行情再吃一遍。
   */
  function advanceProgress(account: Account, time: number | null) {
    const meta = account.replay
    if (!meta || meta.endedAt !== null) return
    const matchedTo = venue.matchedTo(account)
    if (matchedTo === null && (time === null || time <= meta.lastTime)) return
    write({
      type: 'account.update',
      account: account.id,
      patch: {
        replay: {
          lastTime: Math.max(meta.lastTime, time ?? 0),
          ...(matchedTo ? { matchedTo: { ...meta.matchedTo, ...matchedTo } } : {}),
        },
      },
    })
  }

  const isProtection = (order: Order) => exitLegOf(order)?.protection === true

  /**
   * 括号单的腿（入场单的止盈止损）记在出场单的委托号上：bracket:<入场单> 是场所认的（回放、模拟盘的 link、OKX 的 attachAlgoOrds），
   * held:<入场单> 是网关代管、还没发出去的，emul:<入场单> 是代管的、入场单成交后已经按成交量发出去的。
   */
  const legGroup = (mode: LegMode, entryId: string) => `${mode === 'held' ? HELD_PREFIX : 'bracket:'}${entryId}`
  const isBracketLeg = (order: Order) => bracketEntryOf(order) !== null
  const legKeyOf = (order: Order): ExitLegName =>
    exitLegOf(order)?.leg ?? (order.type === 'limit' ? 'takeProfit' : 'stopLoss')
  const isHeldLeg = (order: Order) => /^(held|emul):/.test(order.exchangeOrderId ?? '')
  const legsOfEntry = (entry: Order): Order[] =>
    ordersOf(entry.accountId).filter((order) => order.parentId === entry.id && isBracketLeg(order))
  const legKind = (key: ExitLegName) => (key === 'takeProfit' ? ('limit' as const) : ('stop' as const))
  /** 一条腿要写进台账的那一行：止盈是限价单、止损是止损（市价）单，方向与入场相反，GTC。 */
  const legRow = (
    entry: { side: Side; qty: string },
    key: ExitLegName,
    price: string,
    now: number,
    trigger: TriggerPxType | null = null,
  ) => ({
    ...(trigger !== null ? { triggerPxType: trigger } : {}),
    side: (entry.side === 'buy' ? 'sell' : 'buy') as Side,
    type: legKind(key),
    tif: 'GTC',
    qty: entry.qty,
    price: key === 'takeProfit' ? price : null,
    stopPrice: key === 'stopLoss' ? price : null,
    state: 'working' as const,
    createdAt: now,
    exit: { leg: key, protection: false },
    comment: legComment(BRACKET_TAG, key),
  })
  /** 双向持仓账户里括号单的腿作用在入场单开的那条腿上。 */
  const legPosSide = (account: Account, entry: { side: Side }): { posSide?: 'long' | 'short' } =>
    account.positionMode === 'hedge' ? { posSide: entry.side === 'buy' ? 'long' : 'short' } : {}
  /**
   * 新挂的入场单的腿归哪种接法：场所声明 none 的不能挂；emulate 的网关代管；nativeBracket 的随入场单发给交易所；别的场所自己认 link。
   * 挂着以后再加（attaching）时，交易所侧那一对只在下单时就带了腿的入场单上才能改（OKX 51538），没带过的网关代管。
   */
  const legModeOf = (target: Venue, entry: Order | null): LegMode | null => {
    if (entry) {
      const first = legsOfEntry(entry)[0]
      if (first) return isHeldLeg(first) ? 'held' : target.nativeBracket ? 'native' : 'venue'
    }
    if (target.brackets === 'none') return null
    if (target.brackets === 'emulate') return 'held'
    if (target.nativeBracket) return entry === null ? 'native' : 'held'
    return 'venue'
  }

  /**
   * 网关代管的腿（held / emul）跟着入场单走：入场单有了成交，还没发的腿按已成交量发出去（只减仓），已经发出去的量跟着长到已成交量；
   * 一条腿成交完，另一条撤（二选一）；入场单一手没成交就结束了，腿跟着撤。场所认 link 的腿（回放、模拟盘）由场所自己做这些。
   */
  const syncing = new Set<string>()
  function syncHeldLegs(entryId: string) {
    // 场所同步回报改单的结果会经 persistNow 再进来：同一张入场单不重入
    if (syncing.has(entryId)) return
    syncing.add(entryId)
    try {
      syncHeldLegsNow(entryId)
    } catch (error) {
      markFollowUpsDue()
      throw error
    } finally {
      syncing.delete(entryId)
    }
  }
  function syncHeldLegsNow(entryId: string) {
    const entry = orderOf(entryId)
    if (!entry) return
    const legs = legsOfEntry(entry).filter(isHeldLeg)
    const live = legs.filter(isLiveOrder)
    if (live.length === 0) return
    const account = accountOf(entry.accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return
    const now = target.now(account) ?? entry.createdAt
    const done = legs.find((leg) => leg.state === 'filled')
    if (done) {
      for (const leg of live)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        endLeg(leg, now, 'OCO：另一边已成交')
      return
    }
    const filled = dec(entry.filledQty)
    if (filled.isZero()) {
      if (!isLiveOrder(entry))
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        for (const leg of live) endLeg(leg, now, '入场单已结束，没有可平的仓位')
      return
    }
    const qty = canon(filled)
    const syncLeg = (leg: Order) => {
      if (leg.exchangeOrderId?.startsWith(HELD_PREFIX)) {
        // 记成「发出去了」和在途记录一起落盘：哪个写不进去都退回还没发，下次重发；台账没记上就不发，免得发两张
        transaction(() => {
          const marked = updateOrders([{ id: leg.id, patch: { qty, exchangeOrderId: `${EMUL_PREFIX}${entry.id}` } }])
          if (!marked.ok) throw new Error(messageText(marked.message))
          deps.inflight?.before([{ id: leg.id, accountId: account.id, venue: target.id }])
        })
        const request = {
          id: leg.id,
          accountId: account.id,
          instrument: leg.instrument,
          side: leg.side,
          type: leg.type,
          qty,
          price: leg.price,
          stopPrice: leg.stopPrice,
          ...(leg.triggerPxType ? { triggerPxType: leg.triggerPxType } : {}),
          parentId: null,
          link: null,
          reduceOnly: true,
          ...legPosSide(account, entry),
        }
        unsentLegs.delete(leg.id)
        let sent: ReturnType<Venue['submit']>
        try {
          sent = target.submit(request, account)
        } catch (error) {
          // 不知道发没发出去：标待核实（场所去查，界面上看得到），不重发
          deps.inflight?.unverified?.([leg.id])
          throw error
        }
        if (!sent.ok || !sent.pending) deps.inflight?.after([leg.id])
        if (!sent.ok)
          updateOrders([
              {
                id: leg.id,
                // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
                patch: { state: 'rejected', endedAt: now, comment: `场所拒绝：${messageText(sent.message)}` },
              },
            ])
      } else if (dec(leg.qty).lt(filled)) {
        const grown = target.amend(leg.id, { qty })
        if (grown.ok && grown.update) persistNow(grown.update)
        else if (grown.ok && !grown.pending) updateOrders([{ id: leg.id, patch: { qty } }])
      }
    }
    // 先发止损；一张没发成不挡另一张，全部试过再把头一个错误抛出去
    const waiting = live
      .filter((leg) => leg.exchangeOrderId?.startsWith(HELD_PREFIX))
      .sort((a, b) => Number(legKeyOf(b) === 'stopLoss') - Number(legKeyOf(a) === 'stopLoss'))
    // 先都记下「还没发出去」，发了才划掉：中途哪一步抛错，界面都看得到
    for (const leg of waiting) unsentLegs.add(leg.id)
    const failures: unknown[] = []
    for (const leg of [...waiting, ...live.filter((item) => !waiting.includes(item))]) {
      try {
        syncLeg(leg)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }
  /** 这条腿还挂在一张没结束的入场单上：是就是那张入场单。 */
  const bracketParentOf = (order: Order): Order | null => {
    if (!isBracketLeg(order) || !order.parentId || !isLiveOrder(order)) return null
    const parent = orderOf(order.parentId)
    return parent && isLiveOrder(parent) ? parent : null
  }
  /** 收掉一条代管的腿：已经发出去的经场所撤，还在台账里等的直接记撤销。 */
  function endLeg(leg: Order, now: number, why: string) {
    if (leg.exchangeOrderId?.startsWith(EMUL_PREFIX)) {
      cancelOrder(leg, why)
      return
    }
    log.info('execution', `${leg.id} ${why}`)
    updateOrders([{ id: leg.id, patch: { state: 'canceled', endedAt: now } }])
  }

  /** 挂着的、管着现有仓位的止盈止损：仓位保护单，和入场单已经有成交的括号腿。 */
  const positionExits = (accountId: string, instrument: string): Order[] =>
    ordersOf(accountId).filter((order) => {
      if (!isLiveOrder(order) || order.instrument !== instrument) return false
      if (isProtection(order)) return true
      if (!isBracketLeg(order) || !order.parentId) return false
      return dec(orderOf(order.parentId)?.filledQty ?? '0').gt(0)
    })

  /** 平仓时留着的单：止盈止损，加上人自己挂的只减仓止损。本机撮合里不能做空的品种，卖出的止损触发时最多卖到没有仓位，也是只减仓。 */
  const guardsOf = (accountId: string, instrument: string): Order[] => {
    const account = accountOf(accountId)
    const longOnly = account !== undefined && !remote(account) && ensureSpec(instrument)?.allowShort === false
    const ids = new Set(positionExits(accountId, instrument).map((order) => order.id))
    return ordersOf(accountId).filter((order) => {
      if (!isLiveOrder(order) || order.instrument !== instrument) return false
      const stop = order.type === 'stop' || order.type === 'stop_limit'
      return (
        ids.has(order.id) ||
        (stop && (order.reduceOnly === true || (longOnly && order.side === 'sell')) && !isBracketLeg(order))
      )
    })
  }

  /**
   * 交易所的现货：OKX 的止盈止损、OCO 一挂上就冻结对应的币（帮助中心 Spot Trading - Instruction of Order Types，2026-12-26 读），
   * 不先撤就没有余额可卖。合约、回放、模拟盘不是这样。
   */
  const stopsFreezeBalance = (account: Account, spec: InstrumentSpec): boolean =>
    remote(account) && spec.kind === 'spot'
  /** 交易所账户：发出去的单、撤单都要等回报。 */
  const remote = (account: Account): boolean =>
    account.external !== null && account.source !== 'replay' && account.source !== 'paper'

  /**
   * 交易所账户点了平仓的品种：ids 是点的时候挂着的单，closeIds 是平仓单，side 是平仓的方向，双向持仓两边都平是 null。
   * 仓位确认没了以后把它们撤掉；told 是平仓以后又冒出来的单已经看过一遍。
   * cleared 是平仓单前面先撤的普通限价单和它的写法；没撤成的拿掉，仓位没了以后跟别的单一起再撤。
   */
  /** 因为仓位没了已经去撤的单：撤单要等回报，不重复发；撤不掉的下一次对账再试。 */
  /**
   * 交易所账户的仓位没了以后收掉残留的单（回放与模拟盘由场所在成交那一刻收）。止盈止损不管仓位是怎么没的都收；
   * 别的挂单、引擎的腿、入场单还挂着的腿只在人点了平仓时收，别的时候归它们自己。
   */
  function sweepClosedExits(accountId: string, instrument: string) {
    const key = `${accountId}|${instrument}`
    const account = accountOf(accountId)
    if (!account || !remote(account)) return
    const flat = ledger
      .derive()
      .positions(accountId)
      .every((row) => row.instrument !== instrument || dec(row.qty).isZero())
    let asked = closing.get(key)
    const closes = (asked?.closeIds ?? []).flatMap((id) => orderOf(id) ?? [])
    const pending = closes.length === 0 || closes.some(isLiveOrder)
    const filled = closes.some((order) => order.state === 'filled')
    // 平仓没成，或者平掉以后又有了新的仓位：原来的单一张都不动
    if (asked && !pending && (!filled || (!flat && closes.every(exits.booked)))) {
      closing.delete(key)
      asked = undefined
    }
    let left = asked !== undefined && pending
    const exitIds = new Set(positionExits(accountId, instrument).map((order) => order.id))
    for (const order of ordersOf(accountId)) {
      const wanted = asked?.ids.has(order.id) === true
      if (!isLiveOrder(order) || order.instrument !== instrument || !(wanted || exitIds.has(order.id))) continue
      const parent = order.parentId ? orderOf(order.parentId) : undefined
      const ours = order.by !== 'strategy' && parent?.by !== 'strategy'
      if (!wanted && (!ours || (parent && isLiveOrder(parent)))) continue
      // 锁着（急停）时交易所账户里没人点平仓的止盈止损不收：急停刚撤的入场单可能已经成交、回报还没到，它正护着那个仓位（mayProtect）。解锁以后再收
      if (!wanted && lockEngaged()) continue
      const reduces = exitIds.has(order.id) || order.reduceOnly === true
      if (reduces ? reduceRoom({ accountId, instrument, side: order.side })?.isZero() !== true : !flat) {
        left = true
        sweeping.delete(order.id)
        continue
      }
      left = true
      if (asked?.cleared?.has(order.id)) continue
      // 入场单带的腿跟着入场单撤：入场单抢先成交了，它们要留着护住新成交的
      if (sweeping.has(order.id) || (parent && isLiveOrder(parent) && asked?.ids.has(parent.id))) continue
      const since = Math.min(order.createdAt, parent?.createdAt ?? order.createdAt)
      if (!venueFor(account)?.check(account).ok || !isFlat(account, instrument, since)) continue
      if (!mayClear(account, instrument, since)) continue
      sweeping.add(order.id)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
      const result = cancelOrder(order, '仓位已平，挂单撤销')
      if (!result.ok) {
        const why = messageText(result.message)
        exits.note({ cancelFailed: [{ orderId: order.id, why, live: true }] })
        markStuck(order.id, why)
      }
    }
    if (asked && flat && !pending && !asked.told) {
      asked.told = true
      for (const order of ordersOf(accountId))
        if (
          isLiveOrder(order) &&
          order.instrument === instrument &&
          order.type !== 'market' &&
          order.side === asked.side &&
          !asked.ids.has(order.id) &&
          !exitIds.has(order.id) &&
          order.reduceOnly !== true
        )
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 记在单上的原因，是存档文字，不随界面语言变
          markStuck(order.id, '平仓的时候新挂的，不是只减仓')
    }
    if (!left) closing.delete(key)
  }

  /**
   * 台账说交易所账户没有仓位了，是不是真的：委托报了成交、成交明细还没到，或者对账时交易所说还有仓位，都不算，止损留着。
   * 只看 since 以后的委托。双向持仓不写成交，永远判不了。
   */
  function isFlat(account: Account, instrument: string, since: number): boolean {
    if (account.positionMode === 'hedge' || isReportSplit(account.id, instrument)) return false
    const mismatch = account.venue?.mismatch.find((item) => item.instrument === instrument)
    if (mismatch && !dec(mismatch.theirs).isZero() && exchangePosition(account.id, instrument) !== 'zero')
      return false
    return ordersOf(account.id).every(
      (order) => order.instrument !== instrument || order.createdAt < since || exits.booked(order),
    )
  }

  /**
   * 台账说仓位没了，能不能据此撤单（#1992）。合约交易所会报仓位：对账时对不上的，或最近一次没核全的，只要它这次连上以后报的也是零就行，跟别的品种没读全无关。有仓位但算不出数量的不撤。
   * 现货不报仓位，看成交核对记录。
   */
  function mayClear(account: Account, instrument: string, since: number): boolean {
    const runs = (
      ledger.queryAll({ kind: 'reconcileRuns', account: account.id, order: 'desc' }) as ReconcileRun[]
    ).filter((run) => run.layer === 'trades')
    if (ensureSpec(instrument)?.kind === 'spot') return spotFlatIsSure(runs, instrument, since)
    const sure = !runs[0]?.gaps?.length && !account.venue?.mismatch.some((item) => item.instrument === instrument)
    const theirs = exchangePosition(account.id, instrument)
    return theirs === 'zero' || (sure && theirs !== 'unsure')
  }

  /** 平仓前先撤的限价单（数量 @ 价格），抢先成交了的不算。 */
  const clearedOf = (mark: Closing | undefined): string =>
    [...(mark?.cleared ?? [])].flatMap(([id, text]) => (orderOf(id)?.state === 'filled' ? [] : [text])).join(', ')

  /** 平仓单被拒：原因后面写明先撤了哪几张限价单。 */
  function withCleared(change: VenueOrderChange) {
    const patch = patchOf(change)
    if (change.state !== 'rejected') return patch
    const mark = [...closing.values()].find((item) => item.closeIds.includes(change.orderId))
    const orders = clearedOf(mark)
    if (!orders) return patch
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 写进订单备注，是存档文字，不随界面语言变
    const text = `平仓前先撤了挂单，没有挂回：${orders}`
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    return { ...patch, comment: [change.comment, text].filter(Boolean).join('；').slice(0, 500) }
  }

  /** 仓位没了却撤不掉的止盈止损：记在单上，界面一直提醒到它没了为止。 */
  function markStuck(orderId: string, why: string) {
    const order = orderOf(orderId)
    if (!order || !isLiveOrder(order) || order.cancelFailed === why) return
    updateOrders([{ id: orderId, patch: { cancelFailed: why.slice(0, 500) } }])
    log.error('execution', `仓位已平，${orderId} 还挂着：${why}`)
  }

  /**
   * 回报写到这里，changed 现在跑一遍会不会做什么：在平仓、反手、撤单重挂的路上，有代管的腿，或者仓位没了而它的止盈止损还挂着。
   * 宁可多说有（多提交一次），不能漏：一阵成交里仓位中途平过一次，那一刻就要撤旧止损，不能等后面又开了仓。
   * 从头配对算仓位很贵，不每条都算：一个事务里算过一次以后，只减掉后来往平仓方向成交的量，减完还明显有仓位就不用再算。
   */
  const reportRooms = new Map<string, Dec>()
  function reportFollowUp(fills: readonly ReportedFill[] = [], first = true): boolean {
    if (first) reportRooms.clear()
    if (isFollowUpsDue() || closing.size > 0 || sweeping.size > 0 || replacing.size > 0 || exits.active()) return true
    for (const account of (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(remote)) {
      const seen = new Set<string>()
      for (const order of ledger.ordersView(account.id)) {
        if (order.type === 'market' && order.freed?.length) return true
        if (!isLiveOrder(order)) continue
        if (isHeldLeg(order)) return true
        if (!isProtection(order) && !isBracketLeg(order)) continue
        const { instrument, side } = order
        const key = `${account.id}|${instrument}|${side}`
        if (seen.has(key)) continue
        seen.add(key)
        const known = reportRooms.get(key)
        if (known) {
          const left = fills
            .filter((item) => item.instrument === instrument && item.side === side)
            .reduce((sum, item) => sum.minus(dec(item.qty)), known)
          reportRooms.set(key, left)
          const spec = ensureSpec(instrument)
          // 现货的手续费会扣掉一点币，不按成交量推
          if (spec && spec.kind !== 'spot' && left.gt(D.max(dec(spec.qtyStep), dec(spec.dustBelow ?? '0')))) continue
        }
        const room = reduceRoom({ accountId: account.id, instrument, side })
        if (!room || room.isZero()) return true
        reportRooms.set(key, room)
      }
    }
    return false
  }

  /** 交易所的回报不论从哪条来（推送、快照、核实），仓位没了就收掉残留的止盈止损。 */
  function sweepVenueExits() {
    for (const account of (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(remote)) {
      const instruments = new Set(
        ordersOf(account.id).flatMap((order) =>
          isLiveOrder(order) && order.type !== 'market' ? [order.instrument] : [],
        ),
      )
      for (const key of closing.keys())
        if (splitPair(key, '|')[0] === account.id) instruments.add(splitPair(key, '|')[1])
      for (const instrument of instruments)
        attempt(`leftover exits of ${account.id} ${instrument}`, () => sweepClosedExits(account.id, instrument))
    }
  }

  // 本机模拟盘与回放的随单止盈止损在入场成交后也保护净持仓。尚未成交的入场单仍独立管理。
  function protectsPosition(account: Account, order: Order) {
    if (isProtection(order)) return true
    if ((account.source !== 'paper' && account.source !== 'replay') || !isBracketLeg(order) || !order.parentId)
      return false
    const parent = orderOf(order.parentId)
    return parent && !isLiveOrder(parent) && dec(parent.filledQty).gt(0)
  }

  function wrongExitSide(key: ExitLegName, long: boolean, price: string, last: string | null) {
    if (last === null) return null
    const above = key === 'takeProfit' ? long : !long
    if (above ? dec(price).gt(last) : dec(price).lt(last)) return null
    const leg =
      key === 'takeProfit'
        ? /*i18n*/ { id: 'execution.leg.takeProfit', message: '止盈' }
        : /*i18n*/ { id: 'execution.leg.stopLoss', message: '止损' }
    return reject(
      'invalid',
      /*i18n*/ {
        id: 'execution.invalid.legSide',
        message: '{leg}价要{direction}最新价 {last}',
        values: { leg, direction: above ? DIR_ABOVE : DIR_BELOW, last },
      },
    )
  }

  /** 持仓上的保护单跟着持仓走：平了或反向了就撤；比持仓大的缩到持仓那么大（不然成交了会反向开仓）。 */
  function sweepProtection(accountId: string, instrument: string, remainingByEntry: ReadonlyMap<string, Dec>) {
    const account = accountOf(accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return
    const live = ordersOf(accountId).filter(
      (order) => isLiveOrder(order) && order.instrument === instrument && protectsPosition(account, order),
    )
    if (live.length === 0) return
    const held = dec(netQty(accountId, instrument))
    for (const order of live) {
      // 每张各自缩到不超过净仓（刚结束的入场单还要不超过它剩下的量），不替别的单让额度：加起来比仓位大没关系，触发时场所按当时的净仓截断
      const cap = D.min(held.abs(), remainingByEntry.get(protectionGroup(order)) ?? held.abs())
      if (cap.isZero() || (order.side === 'sell' ? held.lt(0) : held.gt(0))) {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
        cancelOrder(order, '仓位已平，保护单撤销')
        continue
      }
      const left = dec(order.qty).minus(dec(order.filledQty))
      if (left.gt(cap)) {
        const result = target.amend(order.id, { qty: canon(dec(order.filledQty).plus(cap)) })
        if (result.ok && result.update) persist(result.update)
      }
    }
  }
  const patchOf = (change: VenueOrderChange) => ({
    state: change.state,
    filledQty: change.filledQty,
    avgPrice: change.avgPrice,
    endedAt: change.endedAt,
    ...(change.comment !== undefined ? { comment: change.comment } : {}),
    ...(change.qty !== undefined ? { qty: change.qty } : {}),
    ...(change.price !== undefined ? { price: change.price } : {}),
    ...(change.stopPrice !== undefined ? { stopPrice: change.stopPrice } : {}),
    ...(change.triggerPxType !== undefined ? { triggerPxType: change.triggerPxType } : {}),
    ...(change.exchangeOrderId !== undefined ? { exchangeOrderId: change.exchangeOrderId } : {}),
    ...(change.deferred !== undefined ? { deferred: change.deferred } : {}),
    ...(change.activeFrom !== undefined ? { activeFrom: change.activeFrom } : {}),
    ...(change.queue !== undefined ? { queue: change.queue } : {}),
    ...(change.triggered ? { triggered: change.triggered } : {}),
    ...(change.crossing !== undefined ? { crossing: change.crossing } : {}),
  })

  return {
    paperFees,
    feeFor,
    persist,
    persistNow,
    advanceProgress,
    isProtection,
    legGroup,
    isBracketLeg,
    legKeyOf,
    isHeldLeg,
    legsOfEntry,
    legKind,
    legRow,
    legPosSide,
    legModeOf,
    syncHeldLegs,
    syncHeldLegsNow,
    bracketParentOf,
    endLeg,
    positionExits,
    guardsOf,
    stopsFreezeBalance,
    remote,
    sweepClosedExits,
    isFlat,
    mayClear,
    clearedOf,
    withCleared,
    markStuck,
    reportFollowUp,
    sweepVenueExits,
    protectsPosition,
    wrongExitSide,
    sweepProtection,
    patchOf,
  }
}

/** Public contract returned by createLedgerSync. */
export type LedgerSync = ReturnType<typeof createLedgerSync>

