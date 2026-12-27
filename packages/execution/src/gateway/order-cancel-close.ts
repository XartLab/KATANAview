// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Order cancellation, bulk cancelAll, position close/reverse, spot sell, and account flatten.
 */
import {
  type Ledger,
  canon,
  D,
  dec,
  type Dec,
  type Account,
  type InstrumentSpec,
  type MarginMode,
  type Intent,
  type IntentBy,
  type Order,
  type OrderType,
  type Side,
  exitLegOf,
  type ExitLegName,
  bracketEntryOf,
  type Logger,
} from '@katanaview/ledger'
import type { EngineCall } from '../engine-intake.ts'
import { classifyCancel, type RiskChange } from '../classify.ts'
import { reject, type GatewayResult, type Venue, type VenueUpdate } from '../types.ts'
import {
  type FlattenLeg,
  type FlattenResult,
  flattened,
  closedEach,
  type SeenPosition,
  type PositionView,
  type GatewayDeps,
  CLOSE_COMMENT,
  REVERSE_COMMENT,
  type CancelFilter,
  type Prepared,
  type By,
  allowedBy,
  actorResult,
  isLiveOrder,
  type ClosePositionOptions,
  type Closing,
  type ProtectionInput,
  type UpdateOrdersFn,
  type LedgerWriteFn,
  type VenueExitsApi,
} from './types.ts'

/** Dependency contract for createOrderCancelClose. */
export interface OrderCancelCloseDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly write: LedgerWriteFn
  readonly updateOrders: UpdateOrdersFn
  readonly log: Logger
  readonly wallNow: () => number
  readonly lockEngaged: () => boolean
  readonly lockGate: (exposure: RiskChange | null) => GatewayResult | null
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly orderOf: (id: unknown) => Order | undefined
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly riskCheck: (account: Account, order: { instrument: string; side: Side; qty: Dec; price: string | null; spec: InstrumentSpec }, increases: boolean, dropOrder?: string) => GatewayResult | null
  readonly marginBlock: (account: Account, spec: InstrumentSpec, order: { side: Side; qty: string; price: string | null }, opts?: { dropOrder?: string; checkCash?: boolean }) => GatewayResult | null
  readonly positions: (accountId?: string) => PositionView[]
  readonly exits: VenueExitsApi
  readonly closing: Map<string, Closing>
  readonly persist: (update: VenueUpdate) => void
  readonly legKeyOf: (order: Order) => ExitLegName
  readonly bracketParentOf: (order: Order) => Order | null
  readonly remote: (account: Account) => boolean
  readonly clearedOf: (mark: Closing | undefined) => string
  readonly protectsPosition: (account: Account, order: Order) => boolean
  readonly booksToReduce: (account: Account, instrument: string, side: Side) => NonNullable<NonNullable<Account['venue']>['positions']>
  readonly exitOf: (account: Account, instrument: string, side: Side) => { leg: 'long' | 'short' | null; marginMode?: MarginMode }
  readonly intentsOf: (accountId: string) => Intent[]
  readonly engineOwns: (order: Order, engine?: EngineCall) => GatewayResult | null
  readonly setBrackets: (entryId: string, input: ProtectionInput, by: By) => GatewayResult
  readonly guardsOf: (accountId: string, instrument: string) => Order[]
  readonly prepare: (request: unknown, clearing?: boolean) => Prepared | GatewayResult
  readonly submitAll: (
    prepared: Prepared,
    entries: { side: Side; type: OrderType; qty: string; price: string | null; stopPrice: string | null }[],
    withBracket: boolean,
    fillCheck?: boolean,
    provenance?: { by: IntentBy; intentId: string; clientId: string | null },
    exit?: { leg: 'long' | 'short' | null; marginMode?: MarginMode | undefined },
    flips?: boolean,
  ) => GatewayResult
}

/**
 * Order cancellation, bulk cancelAll, position close/reverse, spot sell, and account flatten.
 */
export function createOrderCancelClose(ctx: OrderCancelCloseDeps) {
  const {
    deps,
    ledger,
    write,
    updateOrders,
    log,
    wallNow,
    lockEngaged,
    lockGate,
    accountOf,
    ordersOf,
    orderOf,
    venueFor,
    ensureSpec,
    netQty,
    riskCheck,
    marginBlock,
    positions,
    exits,
    closing,
    persist,
    legKeyOf,
    bracketParentOf,
    remote,
    clearedOf,
    protectsPosition,
    booksToReduce,
    exitOf,
    intentsOf,
    engineOwns,
    setBrackets,
    guardsOf,
    prepare,
    submitAll,
  } = ctx

  function cancel(orderId: string, by: By | 'engine', engine?: EngineCall): GatewayResult {
    if (by !== 'engine' && !allowedBy(by)) return actorResult()
    const order = orderOf(orderId)
    if (!order) return reject('unknown', /*i18n*/ { id: 'execution.unknown.order', message: '没有这张订单' })
    if (by === 'engine') {
      const own = engineOwns(order, engine)
      if (own) return own
    } else {
      const parent = bracketParentOf(order)
      if (parent) return setBrackets(parent.id, { [legKeyOf(order)]: null }, by)
    }
    // 撤止损是把保护拿掉，锁着时拒；撤入场单、止盈单放行。止盈和止损绑成一项的，撤止盈会连止损一起撤掉，按撤止损算
    const gated = opensOnly(order) ? null : lockGate(takesStopAlong(order) ? 'increase' : classifyCancel(order))
    if (gated) return gated
    return cancelOrder(order)
  }

  /** 交易所把随单的止盈止损挂成同一项（OKX 的 OCO）：撤其中一张就是撤整项。撤这张会不会带走一张还挂着的止损。 */
  function takesStopAlong(order: Order): boolean {
    const account = accountOf(order.accountId)
    if (!account || !venueFor(account)?.nativeBracket || !order.exchangeOrderId?.startsWith('bracket:')) return false
    return ordersOf(order.accountId).some(
      (item) =>
        item.id !== order.id &&
        item.exchangeOrderId === order.exchangeOrderId &&
        isLiveOrder(item) &&
        legKeyOf(item) === 'stopLoss',
    )
  }

  /** 不能做空的品种（现货、A 股）没有空仓，买单只会开仓、加仓：护不了什么，标了只减仓也一样。 */
  const opensOnly = (order: Order): boolean =>
    order.side === 'buy' && ensureSpec(order.instrument)?.allowShort === false

  const intentOf = (order: Order): Intent | undefined =>
    order.intentId ? intentsOf(order.accountId).find((item) => item.id === order.intentId) : undefined

  /**
   * 这张单只会减仓吗。true 是确定的；false 是下单时就没标；undefined 是台账里看不出来（在交易所那边下的、旧来源的单，
   * 交给 OKX 随单挂的止盈止损：文档没写它触发后是不是只减仓；场所不执行只减仓标记的）。
   */
  function reduceOnlyOf(order: Order): boolean | undefined {
    // 不能做空的品种（现货、A 股）卖出只会减仓
    if (order.side === 'sell' && ensureSpec(order.instrument)?.allowShort === false) return true
    if (opensOnly(order)) return false
    const account = accountOf(order.accountId)
    const venue = account && venueFor(account)
    if (venue && !venue.reduceOnly) return undefined
    if (exitLegOf(order)?.protection) return true
    if (bracketEntryOf(order) !== null)
      return !order.exchangeOrderId?.startsWith('bracket:') ||
        account?.source === 'paper' ||
        account?.source === 'replay'
        ? true
        : undefined
    // 平仓单没有意图，只减仓记在委托上
    return order.reduceOnly === true ? true : intentOf(order)?.request.reduceOnly
  }

  /**
   * 这张挂单可能护着仓位吗：急停、锁着时的全撤都不撤它（#1991）。只有确定是开仓、加仓的才不是；判断不清的算是，因为成交回报可能还没到，
   * 台账里的仓位和挂单都可能是旧的，撤错一张止损比多留一张条件单糟。
   */
  function mayProtect(order: Order): boolean {
    if (opensOnly(order)) return false
    if (exitLegOf(order) !== null || bracketEntryOf(order) !== null || order.exchangeOrderId?.startsWith('oco:'))
      return true
    const reduceOnly = reduceOnlyOf(order)
    if (reduceOnly === true || order.reduceOnly || intentOf(order)?.request.reduceOnly) return true
    if (order.type !== 'stop' && order.type !== 'stop_limit') return false
    // 双向持仓里没标只减仓的单开的是另一条腿，护不了这一条
    if (accountOf(order.accountId)?.positionMode === 'hedge') return reduceOnly === undefined
    const net = dec(netQty(order.accountId, order.instrument))
    const guarded = order.side === 'sell' ? net : net.negated()
    if (guarded.gt(0)) return true
    const live = ordersOf(order.accountId).filter((item) => isLiveOrder(item) && item.instrument === order.instrument)
    // 本机撮合（模拟盘、回放）成交当场就进台账，没有迟到的回报：没护着仓位的就是开仓、加仓的单
    const source = accountOf(order.accountId)?.source
    if (source === 'paper' || source === 'replay') return false
    // 自己带着止盈止损的是入场单
    if (live.some((item) => bracketEntryOf(item) === order.id)) return false
    // 方向和台账里的仓位相同：反方向的挂单要是已经成交、只是回报没到，仓位就翻过来了，这张正护着它
    const flipped = live
      .filter((item) => item.side !== order.side && reduceOnlyOf(item) !== true)
      .reduce((sum, item) => sum.plus(dec(item.qty).minus(item.filledQty)), guarded)
    return guarded.isZero() || flipped.gt(0)
  }

  /** 撤一张委托，不看锁和来源：锁拦的是用户发起的操作，结束回放交易、保护单跟着持仓走时的收尾不受它管。 */
  function cancelOrder(order: Order, why?: string): GatewayResult {
    if (!isLiveOrder(order))
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.orderEnded', message: '这张订单已经{state}', values: { state: order.state } },
      )
    const account = accountOf(order.accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target)
      return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
    if (exits.isStaged(order.id)) return exits.dropStaged(order.id, why ?? '已撤销')
    const result = target.cancel(order.id, why)
    if (result === null) {
      // 场所不认得：绑的那一段回放已经不在了（刷新页面、退出回放留下的挂单）。绑的回放确实在、场所却不认得，不能替场所撒谎。
      if (target.check(account).ok)
        return reject('unknown', /*i18n*/ { id: 'execution.unknown.venueNoOrder', message: '场所里没有这张订单' })
      updateOrders([
          {
            id: order.id,
            patch: {
              state: 'canceled',
              endedAt: account.replay?.lastTime ?? order.createdAt,
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
              comment: why ?? '已撤销',
            },
          },
        ])
      return { ok: true, id: order.id }
    }
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) persist(result.update)
    return { ok: true, id: order.id }
  }

  /**
   * 撤这个账户（这个品种）的挂单。filter 照 ATAS Chart Trader 的 Cancel Bids / Cancel Asks（按方向）与热键 Cancel limit / Cancel stop
   * （按类型；stop 含止损限价），help.atas.net chart-trader-for-classical-markets 与 Trading with Hotkeys（#1732 调研第 36、38 行）；不给是全撤。
   */
  function cancelAll(
    accountId: string,
    instrument: string | undefined,
    by: By,
    filter: CancelFilter = {},
  ): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const live = ordersOf(accountId).filter(
      (order) =>
        isLiveOrder(order) &&
        (!instrument || order.instrument === instrument) &&
        (!filter.side || order.side === filter.side) &&
        (!filter.kind ||
          (filter.kind === 'limit' ? order.type === 'limit' : order.type === 'stop' || order.type === 'stop_limit')),
    )
    // 锁着时跟急停一样：可能护着仓位的不撤。先全部判完再撤，撤掉一张不改别的张的结论
    const kept = new Set(lockEngaged() ? live.filter((order) => mayProtect(order)).map((order) => order.id) : [])
    const refused = new Set<string>()
    for (const order of live) if (!kept.has(order.id) && !cancel(order.id, by).ok) refused.add(order.id)
    // 每一张的下场以撤完后的台账为准：发给交易所还没回话的是待确认，不算已撤
    const counts = { canceled: 0, requested: 0, failed: 0, kept: 0 }
    for (const { id } of live) {
      const order = orderOf(id)
      if (!order) continue
      if (order.state === 'canceled' || order.state === 'expired') counts.canceled += 1
      else if (isLiveOrder(order)) counts[kept.has(id) ? 'kept' : refused.has(id) ? 'failed' : 'requested'] += 1
    }
    return {
      ok: true,
      counts,
      message: /*i18n*/ {
        id: 'execution.cancelAll.done',
        message: '撤了 {canceled} 张{requested}{failed}{kept}',
        values: {
          canceled: counts.canceled,
          requested:
            counts.requested > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.requested',
                  message: '，{requested} 张等交易所确认',
                  values: { requested: counts.requested },
                }
              : '',
          failed:
            counts.failed > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.failed',
                  message: '，{failed} 张没撤成',
                  values: { failed: counts.failed },
                }
              : '',
          kept:
            counts.kept > 0
              ? /*i18n*/ {
                  id: 'execution.cancelAll.keptProtection',
                  message: '，{kept} 张保护单因交易锁定没撤',
                  values: { kept: counts.kept },
                }
              : '',
        },
      },
    }
  }

  /**
   * 平仓数量向下取整到品种的数量步长（#407 跟进）：现货买入扣币种手续费后，持仓是 0.00099899001 这种比步长更细的数，
   * 原样发出去交易所会拒「不是步长的整数倍」。步长是 0（不校验）的品种不动；不足一个步长的零头平不了，当作没有仓位。
   */
  function floorToStep(qty: Dec, instrument: string): Dec {
    const step = dec(ensureSpec(instrument)?.qtyStep ?? '0')
    if (!step.gt(0)) return qty
    const floored = qty.abs().div(step).integerValue(D.ROUND_DOWN).times(step)
    return qty.isNegative() ? floored.negated() : floored
  }

  /**
   * 模拟盘、回放平仓前撤挂单：只减仓的止盈止损留着；别的都撤，挤在一起成交会开出反向仓。先撤止损再平的话，平仓单迟迟不成交时
   * 仓位就没有保护。留下的等仓位真的平了由场所撤（replay-venue.ts 的 dropOrphans）。
   */
  function clearForClose(account: Account, instrument: string) {
    const kept = new Set(guardsOf(account.id, instrument).map((order) => order.id))
    for (const id of restingOn(account, instrument)) if (!kept.has(id)) cancelOrder(orderOf(id)!)
  }

  /**
   * 平仓（TradingView 的叉号、ATAS 的 Flatten）：用市价单平掉持仓，这个品种的挂单都撤掉（交易所账户等仓位没了才撤）；
   * 反手是平掉再反向开同样多。seen 是刚从交易所读到的仓位：给了就按它平，不看台账（台账可能正好是错的）。
   */
  function close(
    accountId: string,
    instrument: string,
    by: By,
    reverse = false,
    seen?: readonly SeenPosition[],
    opts?: ClosePositionOptions,
  ): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    // 平仓永远是减少；反手平掉再反向开，反向开的那一半是增加
    if (reverse) {
      const gated = lockGate('increase')
      if (gated) return gated
    }
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (seen ? seen.length > 1 || seen.some((row) => row.leg !== 'net') : account.positionMode === 'hedge')
      return closeLegs(account, instrument, reverse, seen)
    const held = floorToStep(dec(seen ? (seen[0]?.qty ?? '0') : netQty(accountId, instrument)), instrument)
    if (!reverse && remote(account)) {
      const stopped = exits.stay(accountId, instrument)
      if (held.isZero()) {
        // 反手已经平掉、还没反向开：不开了就是平好了
        if (stopped) return { ok: true }
        // 反向开的那张已经发出去：不能说没有仓位，等它有了结果再平
        const pending = exits.busy(accountId, instrument, true)
        if (pending) return pending
      }
    }
    // 模拟盘、回放的反手是一张双倍的市价单：正好成交到空仓时点平仓，把剩下的撤掉就停在空仓
    if (!reverse && held.isZero() && !remote(account)) {
      const rest = ordersOf(accountId).find(
        (order) =>
          order.instrument === instrument &&
          order.type === 'market' &&
          order.state === 'partial' &&
          order.reduceOnly !== true,
      )
      if (rest) return cancelOrder(rest)
    }
    if (held.isZero())
      return reject(
        'position',
        /*i18n*/ { id: 'execution.position.none', message: '{instrument} 没有仓位', values: { instrument } },
      )
    const spot = remote(account) && ensureSpec(instrument)?.kind === 'spot'
    if (reverse && (spot || ensureSpec(instrument)?.allowShort === false))
      return reject(
        'position',
        /*i18n*/ {
          id: 'execution.position.noReverseShort',
          message: '{instrument} 不能做空，没有反手',
          values: { instrument },
        },
      )
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    // 反手 = 平掉再反向开同样多：反向开的那一半是加仓，要过风控；单纯平仓永远放行。
    if (reverse) {
      const spec = ensureSpec(instrument)
      const target = venueFor(account)
      const blocked =
        spec && target
          ? riskCheck(account, {
              instrument,
              side,
              qty: held.abs().times(2),
              price: target.lastPrice(account, instrument),
              spec,
            })
          : null
      if (blocked) return blocked
      // 反手要押的是反向多出来的那部分；这个品种的挂单马上会撤掉，不占额度
      const short =
        spec &&
        marginBlock(
          account,
          spec,
          { side, qty: canon(held.abs().times(2)), price: target ? target.lastPrice(account, instrument) : null },
          { dropOrdersOn: instrument },
        )
      if (short) return short
    }
    if (remote(account))
      return spot
        ? closeSpot(account, instrument, held)
        : closeAtVenue(account, instrument, held, reverse, seen?.[0], opts)
    const request = {
      account: accountId,
      instrument,
      side,
      type: 'market' as const,
      qty: canon(reverse ? held.abs().times(2) : held.abs()),
      comment: reverse ? REVERSE_COMMENT : CLOSE_COMMENT,
      ...(reverse ? {} : { reduceOnly: true }),
    }
    // 先看能不能平（A 股当天买的卖不了），再撤普通挂单：平不了的话原来的止损要留着
    const prepared = prepare(request, true)
    if (!('account' in prepared)) return prepared
    if (opts?.autoCancel !== false) clearForClose(account, instrument)
    // 反手的后一半要开反向仓，不是只减仓；单纯平仓只减仓（交易所场所据此发 reduceOnly）
    return submitAll(
      prepared,
      [{ side, type: 'market', qty: prepared.qty, price: null, stopPrice: null }],
      false,
      false,
      undefined,
      reverse ? undefined : { leg: null },
      reverse,
    )
  }

  /**
   * 交易所合约账户的平仓、反手：直接发只减仓的市价单，不等别的单。只减仓由交易所保证不反向；没成的话止盈止损和别的保护都还在。
   * 只有跟平仓同方向、没勾只减仓的普通限价单先发撤单（不等确认、不挂回）：它不是保护，平仓成交以后、撤掉之前要是成交了，会开出反向仓。
   * OKX 单向、双向持仓都一样：市价单排在最前，挂着的只减仓限价单超出仓位的部分由 OKX 自己减量或撤掉，不拒新单；没勾只减仓的留着；
   * 止盈止损没触发前不占可平量（帮助中心 Basic order types 的 Reduce-only order 一节，2026-12-26 读）。
   */
  function closeAtVenue(
    account: Account,
    instrument: string,
    held: Dec,
    reverse: boolean,
    book?: SeenPosition,
    opts?: ClosePositionOptions,
  ): GatewayResult {
    if (reverse) {
      const pending = exits.busy(account.id, instrument, true)
      if (pending) return pending
    }
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    const mark: Closing = {
      ids: book?.hanging ? new Set(book.hanging) : restingOn(account, instrument),
      closeIds: [],
      side,
      told: false,
      cleared: new Map(book?.cleared),
    }
    closing.set(`${account.id}|${instrument}`, mark)
    const sent = sendClose(account, instrument, side, held, { leg: null, marginMode: book?.marginMode }, () => {
      if (opts?.autoCancel !== false && !book?.hanging) clearFlipping(account, mark, side)
    })
    if (!sent.ok) {
      closing.delete(`${account.id}|${instrument}`)
      const orders = clearedOf(mark)
      if (!orders) return sent
      return reject(
        sent.code,
        /*i18n*/ {
          id: 'execution.position.closeRefusedCleared',
          message: '{why}（平仓前先撤了挂单，没有挂回：{orders}）',
          values: { why: sent.message, orders },
        },
      )
    }
    mark.closeIds.push(sent.id!)
    if (!reverse) return sent
    const openId = exits.reverse(account, venueFor(account)!, sent.id!, REVERSE_COMMENT, {
      ...(book?.marginMode ? { marginMode: book.marginMode } : {}),
      ...(book?.shared ? { shared: true } : {}),
      ...(book?.hanging ? { hanging: book.hanging } : {}),
    })
    return openId === null
      ? reject('ledger', /*i18n*/ { id: 'execution.ledger.noOrderId', message: '台账没有返回订单号' })
      : { ok: true, id: sent.id!, ids: [sent.id!, openId] }
  }

  /** 平仓以前撤跟它同方向、没勾只减仓的普通限价单，记进 mark.cleared。 */
  function clearFlipping(account: Account, mark: Closing, side: Side) {
    const cleared = (mark.cleared ??= new Map())
    for (const order of ordersOf(account.id)) {
      if (!mark.ids.has(order.id) || cleared.has(order.id) || order.type !== 'limit' || order.side !== side) continue
      if (reduceOnlyOf(order) || exitLegOf(order) || bracketEntryOf(order) !== null) continue
      // 先记再撤：同步的结果会再进来
      cleared.set(order.id, `${canon(dec(order.qty).minus(order.filledQty))} @ ${order.price}`)
      if (!cancelOrder(order).ok) cleared.delete(order.id)
    }
  }

  /** 交易所现货平仓：每张挂着的卖单都占着币，先撤它们再卖（venue-exits.ts）；ids 是只撤其中哪几张。能不能发在撤之前查。 */
  function closeSpot(account: Account, instrument: string, held: Dec, ids?: readonly string[]): GatewayResult {
    const pending = exits.busy(account.id, instrument, false)
    if (pending) return pending
    const target = venueFor(account)
    if (!target) return reject('venue', /*i18n*/ { id: 'execution.venue.accountNoVenue', message: '这个账户没有场所' })
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    const order = { instrument, side: 'sell' as const, qty: canon(held), type: 'market' as const, price: null }
    const valid = target.validate?.({ ...order, tif: 'GTC' }, account)
    if (valid && !valid.ok) return reject(valid.code, valid.message)
    const occupying = ordersOf(account.id).filter((item) => {
      if (ids && !ids.includes(item.id)) return false
      if (!isLiveOrder(item) || item.instrument !== instrument || item.side !== 'sell') return false
      // 入场单一手没成交，它的止盈止损还没挂上，不占币
      const parent = item.parentId ? orderOf(item.parentId) : undefined
      return !parent || !isLiveOrder(parent) || dec(parent.filledQty).gt(0)
    })
    const mark: Closing = {
      ids: ids ? new Set(ids) : restingOn(account, instrument),
      closeIds: [],
      side: 'sell',
      told: true,
    }
    closing.set(`${account.id}|${instrument}`, mark)
    const sent = exits.sell(account, target, instrument, occupying, held, CLOSE_COMMENT)
    if (sent.ok) mark.closeIds.push(sent.id!)
    else closing.delete(`${account.id}|${instrument}`)
    return sent
  }

  /** 交易所现货：卖人确认过的数量，先撤人确认过的那几张卖单（ids）。 */
  function sellSpot(accountId: string, instrument: string, by: By, qty: string, ids: readonly string[]): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const account = accountOf(accountId)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    ensureSpec(instrument)
    return closeSpot(account, instrument, dec(qty), ids)
  }

  /** 这个品种现在挂着的单。 */
  const restingOn = (account: Account, instrument: string) =>
    new Set(
      ordersOf(account.id).flatMap((order) =>
        isLiveOrder(order) && order.instrument === instrument ? [order.id] : [],
      ),
    )

  /** 发一张只减仓的市价单；leg 是双向持仓要平的那条腿，marginMode 是那份仓位的保证金模式。 */
  function sendClose(
    account: Account,
    instrument: string,
    side: Side,
    qty: Dec,
    exit: { leg: 'long' | 'short' | null; marginMode?: MarginMode | undefined },
    /** 检查都过了、发出去之前做的事。 */
    before?: () => void,
  ): GatewayResult {
    const prepared = prepare({
      account: account.id,
      instrument,
      side,
      type: 'market',
      qty: canon(qty.abs()),
      reduceOnly: true,
      comment: CLOSE_COMMENT,
    })
    if (!('account' in prepared)) return prepared
    before?.()
    const entry = { side, type: 'market' as const, qty: prepared.qty, price: null, stopPrice: null }
    return submitAll(prepared, [entry], false, false, undefined, exit)
  }

  /**
   * 一个品种有几份仓位的平仓：双向持仓的多、空两条腿，同一个合约的全仓和逐仓。每份各发一张，一份发不出去不挡别的，没平掉的逐个写明。
   * 双向持仓账户（#407 第 5 条）：多、空两条腿各发一张只减仓的市价单，作用在自己那条腿上（平多 = sell + long，平空 = buy + short），
   * 所以平多永远不会开出空仓。双向持仓没有「反手」：平掉一边再另开一边是两个动作，让用户自己下。
   */
  function closeLegs(
    account: Account,
    instrument: string,
    reverse: boolean,
    seen?: readonly SeenPosition[],
  ): GatewayResult {
    if (reverse)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.position.hedgeNoReverse',
          message: '双向持仓账户没有反手：先平掉这一边，再另开另一边',
        },
      )
    const held = (
      seen ??
      ledger
        .derive()
        .positions(account.id)
        .flatMap((row): SeenPosition[] =>
          row.instrument === instrument && (row.leg === 'long' || row.leg === 'short')
            ? [{ leg: row.leg, qty: row.qty }]
            : [],
        )
    ).filter((row) => !floorToStep(dec(row.qty), instrument).isZero())
    if (held.length === 0)
      return reject(
        'position',
        /*i18n*/ { id: 'execution.position.none', message: '{instrument} 没有仓位', values: { instrument } },
      )
    const mark: Closing = {
      ids: seen ? new Set(seen.flatMap((row) => row.hanging ?? [])) : restingOn(account, instrument),
      closeIds: [],
      side: null,
      told: true,
      cleared: new Map(seen?.flatMap((row) => row.cleared ?? [])),
    }
    closing.set(`${account.id}|${instrument}`, mark)
    const results = held.map((row) => {
      const qty = floorToStep(dec(row.qty), instrument)
      const leg = row.leg === 'net' ? null : row.leg
      const side: Side = (leg === null ? qty.gt(0) : leg === 'long') ? 'sell' : 'buy'
      const sent = sendClose(account, instrument, side, qty, { leg, marginMode: row.marginMode }, () => {
        if (leg === null && !row.hanging) clearFlipping(account, mark, side)
      })
      if (sent.ok) mark.closeIds.push(sent.id!)
      return sent
    })
    if (mark.closeIds.length === 0) closing.delete(`${account.id}|${instrument}`)
    return closedEach(held, results)
  }

  /**
   * 全平（ATAS 的 Flatten、仓位簿分组行的「平仓」）：一次平掉一批（账户，品种）的持仓，每一条各自走 close
   * （撤这个品种的挂单、市价平）。锁和调用方只在最前面查一次；某一条平不掉（没有持仓、回放结束……）不影响别的，
   * 每条的结果都在 legs 里，界面据此告诉用户哪几条没平。同一条重复给只平一次。
   */
  function flatten(targets: readonly { accountId: string; instrument: string }[], by: By): FlattenResult {
    if (!allowedBy(by)) return { ...actorResult(), legs: [] }
    const seen = new Set<string>()
    const unique = targets.filter((target) => {
      const key = `${target.accountId}\u0000${target.instrument}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (unique.length === 0)
      return {
        ...reject('invalid', /*i18n*/ { id: 'execution.position.nothingToClose', message: '没有要平的仓位' }),
        legs: [],
      }
    const legs = unique.map((target): FlattenLeg => {
      const result = close(target.accountId, target.instrument, by)
      return {
        ...target,
        ok: result.ok,
        message: result.ok ? /*i18n*/ { id: 'execution.position.closed', message: '已平仓' } : result.message,
      }
    })
    return flattened(legs)
  }


  return {
    cancel,
    takesStopAlong,
    opensOnly,
    intentOf,
    reduceOnlyOf,
    mayProtect,
    cancelOrder,
    cancelAll,
    floorToStep,
    clearForClose,
    close,
    closeAtVenue,
    clearFlipping,
    closeSpot,
    sellSpot,
    restingOn,
    sendClose,
    closeLegs,
    flatten,
  }
}

/** Public contract returned by createOrderCancelClose. */
export type OrderCancelClose = ReturnType<typeof createOrderCancelClose>

