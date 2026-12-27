// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Agent pending-order approval queue plus replay and paper account lifecycle management.
 */
import { createStore } from '@tanstack/store'
import {
  type Ledger,
  dec,
  normalize,
  checkPaperFees,
  checkPaperRates,
  OKX_REGULAR_FEES,
  parseDec,
  type Dec,
  type Account,
  type InstrumentSpec,
  type Intent,
  type Order,
  type Side,
  exitLegOf,
  RESTART_LOST,
  messageText,
  type Logger,
} from '@katanaview/ledger'
import type { RiskChange } from '../classify.ts'
import { PAPER_DEFAULTS } from '../paper-defaults.ts'
import { isAuctionTif } from '../paper-orders.ts'
import {
  DEFAULT_VENUE_CONFIG,
  reject,
  type GatewayResult,
  type OrderRequest,
  type Tif,
  type Venue,
  type VenueRestoreIn,
} from '../types.ts'
import {
  MAX_PENDING,
  MAX_COMMENT,
  type MarginChange,
  type PendingBase,
  type PendingOrder,
  type PendingMarginChange,
  type PendingExecution,
  type GatewayState,
  changedText,
  type ReplayAccountInput,
  type PaperAccountInput,
  type PaperSettingsInput,
  type GatewayDeps,
  type Prepared,
  CLOSE_COMMENT,
  REVERSE_COMMENT,
  type By,
  isLiveOrder,
  type UpdateOrdersFn,
  type LedgerWriteFn,
} from './types.ts'

/** Dependency contract for createPendingAndAccounts. */
export interface PendingAndAccountsDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly write: LedgerWriteFn
  readonly updateOrders: UpdateOrdersFn
  readonly log: Logger
  readonly newId: () => string
  readonly token: string
  readonly commissions: Map<string, { rate: Dec; perUnit: Dec }>
  readonly transaction: <T>(run: () => T) => T
  readonly wallNow: () => number
  readonly pendingTtl: number
  readonly venue: Venue
  readonly paperVenue: Venue | null
  readonly store: ReturnType<typeof createStore<GatewayState>>
  readonly bump: (patch?: Partial<GatewayState>) => void
  readonly lockEngaged: () => boolean
  readonly lockGate: (exposure: RiskChange | null) => GatewayResult | null
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly riskBlock: (prepared: Prepared, side: Side, qty: string, increases: boolean, dropOrder?: string) => GatewayResult | null
  readonly changeMargin: (change: MarginChange, by: By, apply: boolean) => GatewayResult
  readonly marginBlockFor: (prepared: Prepared, side: Side, qty?: string) => GatewayResult | null
  readonly marginDeferred: (prepared: Prepared, side: Side) => boolean
  readonly marginExposure: (change: MarginChange) => RiskChange | null
  readonly prepare: (request: OrderRequest) => Prepared | GatewayResult
  readonly advanceProgress: (account: Account, time: number | null, matchedTo?: Record<string, number>) => void
  readonly place: (request: OrderRequest, by: By, agent?: string) => GatewayResult
  readonly placeExposure: (prepared: Prepared, side: Side, qty?: string, reduceOnly?: boolean) => RiskChange
  readonly cancelOrder: (order: Order, reason?: string) => GatewayResult
}

/**
 * Agent pending-order approval queue plus replay and paper account lifecycle management.
 */
export function createPendingAndAccounts(ctx: PendingAndAccountsDeps) {
  const {
    deps,
    ledger,
    write,
    updateOrders,
    log,
    newId,
    token,
    commissions,
    transaction,
    wallNow,
    pendingTtl,
    venue,
    paperVenue,
    store,
    bump,
    lockEngaged,
    lockGate,
    accountOf,
    ordersOf,
    venueFor,
    ensureSpec,
    riskBlock,
    changeMargin,
    marginBlockFor,
    marginDeferred,
    marginExposure,
    prepare,
    advanceProgress,
    place,
    placeExposure,
    cancelOrder,
  } = ctx

  // ---- Agent 的待确认订单 ----

  function submitPending(request: OrderRequest, note: string, agent: string): GatewayResult {
    const prepared = prepare(request)
    // 锁着时增加敞口的单直接拒绝入队，减仓单可以入队；接受时全部重来一遍（决策记录 0029 第 6 节）
    if (lockEngaged()) {
      const gated = lockGate('account' in prepared ? placeExposure(prepared, request.side) : null)
      if (gated) return gated
    }
    if (!('account' in prepared)) return prepared
    sweepPending()
    const blocked =
      riskBlock(prepared, request.side) ??
      (marginDeferred(prepared, request.side) ? null : marginBlockFor(prepared, request.side))
    if (blocked) return blocked
    if (typeof note !== 'string' || note.length > MAX_COMMENT)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.noteTooLong',
          message: '理由不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )
    if (store.state.pending.filter((item) => item.state === 'pending').length >= MAX_PENDING)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.tooManyPending',
          message: '待确认的订单最多 {MAX_PENDING} 张，先处理掉一些',
          values: { MAX_PENDING },
        },
      )
    const id = `p-${newId().slice(0, 8)}`
    const item: PendingOrder = {
      id,
      request: structuredClone(request),
      note,
      agent,
      submittedAt: wallNow(),
      state: 'pending',
      outcome: '',
    }
    bump({ pending: [...store.state.pending, item].slice(-MAX_PENDING * 2) })
    log.info('execution', `Agent 提交了一张待确认的订单（${id}）：${request.side} ${request.qty} ${request.instrument}`)
    return {
      ok: true,
      id,
      message: /*i18n*/ { id: 'execution.pending.submittedOrder', message: '已提交，等人确认后才会下单' },
    }
  }

  const resolvePending = (id: string, patch: Pick<PendingBase, 'state' | 'outcome'>) =>
    bump({
      pending: store.state.pending.map((item): PendingExecution => (item.id === id ? { ...item, ...patch } : item)),
    })

  /** Agent 提交一次改杠杆 / 改保证金模式：先校验一遍（不写），放进待确认队列，人接受了才真改（决策记录 0026）。 */
  function submitPendingMargin(change: MarginChange, note: string, agent: string): GatewayResult {
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    sweepPending()
    const checked = changeMargin(change, false)
    if (!checked.ok) return checked
    if (typeof note !== 'string' || note.length > MAX_COMMENT)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.noteTooLong',
          message: '理由不超过 {MAX_COMMENT} 字',
          values: { MAX_COMMENT },
        },
      )
    if (store.state.pending.filter((item) => item.state === 'pending').length >= MAX_PENDING)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.tooManyPending',
          message: '待确认的订单最多 {MAX_PENDING} 张，先处理掉一些',
          values: { MAX_PENDING },
        },
      )
    const id = `m-${newId().slice(0, 8)}`
    const item: PendingMarginChange = {
      id,
      kind: 'margin',
      change: structuredClone(change),
      note,
      agent,
      submittedAt: wallNow(),
      state: 'pending',
      outcome: '',
    }
    bump({ pending: [...store.state.pending, item].slice(-MAX_PENDING * 2) })
    log.info(
      'execution',
      `Agent 提交了一次待确认的${change.kind === 'leverage' ? `改杠杆（${change.leverage}x）` : '改保证金模式'}（${id}）：${change.instrument}`,
    )
    return {
      ok: true,
      id,
      message: /*i18n*/ { id: 'execution.pending.submittedChange', message: '已提交，等人确认后才会生效' },
    }
  }

  /** 人接受一张待确认的订单：现在才进 Gateway，锁、场所、校验都在这时重新过一遍。 */
  function acceptPending(id: string): GatewayResult {
    sweepPending()
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item) return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    if (item.state === 'expired')
      return reject(
        'unknown',
        /*i18n*/ { id: 'execution.pending.expired', message: '这张待确认的订单已经过期，不能再接受' },
      )
    if (item.state !== 'pending')
      return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    if (item.kind === 'margin') {
      // 锁、账户、仓位和保证金都在接受这一刻重新过一遍
      const gated = lockGate(marginExposure(item.change))
      if (gated) return gated
      const applied = changeMargin(item.change, true)
      resolvePending(
        id,
        applied.ok
          ? { state: 'accepted', outcome: applied.message ? messageText(applied.message) : changedText }
          : { state: 'rejected', outcome: messageText(applied.message) },
      )
      return applied
    }
    const request: OrderRequest = {
      ...item.request,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      comment: `Agent 提交，人工确认${item.note ? `：${item.note}` : ''}`.slice(0, MAX_COMMENT),
    }
    // 下单之前先把这张单记成已接受：订单一落盘就可能被发出去，崩溃时队列里不能还留着一张能再接受一次的单（不会下两张）
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 待确认队列的结果说明存进交易库、经线协议推给界面，是存档文字，不随界面语言变
    resolvePending(id, { state: 'accepted', outcome: '正在下单' })
    const result = place(request, 'accepted', undefined, { agent: item.agent })
    resolvePending(
      id,
      result.ok
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          { state: 'accepted', outcome: '已下单' }
        : // 锁着拒的单留在队列里，解锁以后还能接受（同全局锁拦下时的样子）
          result.code === 'locked'
          ? { state: 'pending', outcome: '' }
          : { state: 'rejected', outcome: messageText(result.message) },
    )
    return result
  }

  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  function rejectPending(id: string, reason = '人拒绝了'): GatewayResult {
    sweepPending()
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item || item.state !== 'pending')
      return reject('unknown', /*i18n*/ { id: 'execution.pending.notFound', message: '没有这张待确认的订单' })
    resolvePending(id, { state: 'rejected', outcome: reason })
    return { ok: true }
  }

  /** 入队后超过时限没人处理的待确认订单标 expired，不能再接受（决策记录 0029 第 6 节）。 */
  function sweepPending() {
    const cutoff = wallNow() - pendingTtl
    if (!store.state.pending.some((item) => item.state === 'pending' && item.submittedAt <= cutoff)) return
    bump({
      pending: store.state.pending.map((item): PendingExecution =>
        item.state === 'pending' && item.submittedAt <= cutoff
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            { ...item, state: 'expired', outcome: '超过 1 小时没人处理，已作废' }
          : item,
      ),
    })
  }


  // ---- 回放账户 ----

  /** 现在这一段回放对应的回放账户（没结束的）；没有是 undefined。 */
  function replayAccount(): Account | undefined {
    const ref = venue.bindRef()
    if (ref === null) return undefined
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
      (account) =>
        account.source === 'replay' &&
        account.archivedAt === null &&
        account.external?.provider === 'replay' &&
        account.external.ref === ref &&
        account.replay?.endedAt === null,
    )
  }

  /** 暂停着的回放交易：没结束，也没绑在现在这一段回放上（退出了回放、刷新了页面）。 */
  function pausedReplayAccounts(): Account[] {
    const ref = venue.bindRef()
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
      (account) =>
        account.source === 'replay' &&
        account.archivedAt === null &&
        account.replay?.endedAt === null &&
        account.external?.ref !== ref,
    )
  }

  const tradeCount = (accountId: string): number =>
    (ledger.queryAll({ kind: 'trades', account: accountId }) as unknown[]).length

  function openReplayAccount(input: ReplayAccountInput): GatewayResult {
    const ref = venue.bindRef()
    if (ref === null)
      return reject(
        'ended',
        /*i18n*/ { id: 'execution.ended.notReplayingOpen', message: '没有在回放：先开始回放，再开回放账户' },
      )
    if (replayAccount())
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.replayHasAccount', message: '这一段回放已经有回放账户了' },
      )
    const slippageTicks = input.slippageTicks ?? DEFAULT_VENUE_CONFIG.slippageTicks
    if (!Number.isInteger(slippageTicks) || slippageTicks < 0 || slippageTicks > 100)
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badSlippage', message: 'slippageTicks 是 0 到 100 的整数' },
      )
    const rate = normalize(input.commissionRate ?? '0')
    const perUnit = normalize(input.commissionPerUnit ?? '0')
    if (rate === null || perUnit === null || parseDec(rate)!.lt(0) || parseDec(perUnit)!.lt(0))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badCommission', message: '佣金要是不小于 0 的十进制字符串' },
      )
    const cash = input.initialCash === undefined ? null : normalize(input.initialCash)
    if (input.initialCash !== undefined && (cash === null || !parseDec(cash)!.gt(0)))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badStartCash', message: '起始资金要是大于 0 的十进制字符串' },
      )
    const spec = ensureSpec(input.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: input.instrument },
        },
      )
    // 盈亏落在品种的计价币上，没有汇率换算：账户币种只能是计价币（TradingView 可选基础币种并换算：待核对）。
    if (input.currency !== spec.quote)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.invalid.currencyMismatch',
          message: '币种要和品种的计价币一致（{quote}）：回放交易没有汇率换算',
          values: { quote: spec.quote },
        },
      )
    const current = deps.replay.current()
    const start = current?.time ?? Date.now()
    const limitTouchFills = input.limitTouchFills ?? DEFAULT_VENUE_CONFIG.limitTouchFills
    // 这一段这个品种有没有逐笔：没有就按 K 线估算，开账户时定下来、记在账户上，整段不变（#394，决策记录 0032）。
    const fidelity = current ? deps.replay.fidelity(current.session, input.instrument) : 'tick'
    const created = write({
      type: 'account.create',
      name: input.name,
      currency: input.currency,
      source: 'replay',
      positionMode: 'netting',
      external: { provider: 'replay', ref },
      replay: {
        instrument: input.instrument,
        start,
        cash,
        commissionRate: rate,
        commissionPerUnit: perUnit,
        slippageTicks,
        limitTouchFills,
        ...(fidelity === 'bar' ? { fidelity } : {}),
        lastTime: start,
        endedAt: null,
      },
    })
    if (!created.ok || !created.id)
      return reject(
        'ledger',
        created.ok ? /*i18n*/ { id: 'execution.ledger.noAccountId', message: '台账没有返回账户号' } : created.message,
      )
    venue.configure(created.id, { slippageTicks, limitTouchFills, fidelity })
    commissions.set(created.id, { rate: dec(rate), perUnit: dec(perUnit) })
    // 没下单也要有最新价（买卖按钮、面板头上显示）：开账户就开始收这个品种的逐笔。
    const fresh = accountOf(created.id)
    if (fresh) venue.watch(fresh, input.instrument)
    if (cash !== null) {
      const deposited = write({
        type: 'cashflow.add',
        account: created.id,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
        cashflows: [{ time: start, kind: 'deposit', currency: input.currency, amount: cash, note: '回放初始资金' }],
      })
      if (!deposited.ok) log.warn('execution', `起始资金没能记进台账：${messageText(deposited.message)}`)
    }
    bump()
    log.info('execution', `开了回放账户「${input.name}」`)
    return { ok: true, id: created.id }
  }

  /** 台账里还挂着的委托交回场所接着撮合（接着继续回放、模拟盘服务重启，#3044）：括号单的入场单已经结束的也一起交（出场额度看它）。 */
  function restoreEntries(accountId: string): VenueRestoreIn[] {
    const all = ordersOf(accountId)
    const trades = ledger.queryAll({ kind: 'trades', account: accountId }) as { orderId: string | null }[]
    // 用户下的只减仓单记在下单意图里（request.reduceOnly），平仓单和保护单没有意图、记在委托上（order.reduceOnly）：接回时从意图读，场所撮合前照旧按仓位复核（#3047 评审）
    const intents = new Map(
      (ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]).map((intent) => [intent.id, intent]),
    )
    // 委托上还没有 reduceOnly 字段时下的平仓单、保护单：没有意图，备注只有网关会这样写。按只减仓接回，最多是没仓位可减被撤，开不出反向仓。
    const isOldExit = (order: Order) =>
      !order.intentId && ((order.type === 'market' && order.comment === CLOSE_COMMENT) || exitLegOf(order) !== null)
    const restoreOf = (order: Order): VenueRestoreIn => {
      const link = order.exchangeOrderId?.startsWith('oco:')
        ? 'oco'
        : order.exchangeOrderId?.startsWith('bracket:')
          ? 'bracket'
          : null
      return {
        id: order.id,
        accountId: order.accountId,
        instrument: order.instrument,
        side: order.side,
        type: order.type,
        qty: order.qty,
        price: order.price,
        stopPrice: order.stopPrice,
        ...(order.triggerPxType ? { triggerPxType: order.triggerPxType } : {}),
        parentId:
          link && order.exchangeOrderId ? order.exchangeOrderId.slice(order.exchangeOrderId.indexOf(':') + 1) : null,
        link,
        state: order.state,
        filledQty: order.filledQty,
        avgPrice: order.avgPrice,
        fills: trades.filter((trade) => trade.orderId === order.id).length,
        ...(order.tif ? { tif: order.tif as Tif } : {}),
        ...(order.ocoGroupId ? { ocoGroupId: order.ocoGroupId } : {}),
        ...(order.closeOnTrigger ? { closeOnTrigger: true } : {}),
        // 反手的市价单还没成交：接回以后止盈止损照样先让它
        ...(order.type === 'market' && order.comment === REVERSE_COMMENT ? { flips: true } : {}),
        // 顶层的单（不是括号腿、保护单）：意图找得到就带上只减仓；找不到是 reduceOnlyKnown false，调用方决定接不接
        ...(link === 'bracket'
          ? { reduceOnly: false }
          : link === 'oco' || order.reduceOnly || isOldExit(order)
            ? { reduceOnly: true }
            : order.intentId && intents.has(order.intentId)
              ? { reduceOnly: intents.get(order.intentId)!.request.reduceOnly }
              : { reduceOnlyKnown: false }),
        // 集合竞价单（#3044）：顺延了几次、从哪一刻起算它等的下一次，都从委托的过程里读
        ...(isAuctionTif(order.tif)
          ? {
              deferrals: (order.events ?? []).filter((event) => event.kind === 'deferred').length,
              auctionSince: (order.events ?? [])
                .filter((event) => event.kind === 'deferred')
                .reduce((since, event) => Math.max(since, event.time), order.createdAt),
            }
          : {}),
        // 回放：退出期间的行情要补着撮合，每张单只吃它挂上去以后的
        ...(accountOf(accountId)?.source === 'replay' ? { activeFrom: order.activeFrom ?? order.createdAt } : {}),
        ...(order.queue !== undefined ? { queue: order.queue } : {}),
        ...(order.triggered ? { triggered: true as const } : {}),
        ...(order.crossing === undefined ? {} : { crossing: order.crossing }),
      }
    }
    // 发出去以后没收到场所回话的（待核实）不接回场所：不自动重发
    const live = all.filter((order) => isLiveOrder(order) && !deps.isUnverified?.(order.id))
    const entries = new Map<string, VenueRestoreIn>()
    for (const order of live) {
      const entry = restoreOf(order)
      // 括号单的入场单已经结束时也要交给场所：出场额度要看它成交了多少。
      if (entry.link === 'bracket' && entry.parentId) {
        const parent = all.find((item) => item.id === entry.parentId)
        if (parent) entries.set(parent.id, restoreOf(parent))
      }
      entries.set(order.id, entry)
    }
    // 按台账记的排队先后接回：改过价的排在改价的那一刻，同一刻的看号
    return [...entries.values()].sort(
      (a, b) => (a.activeFrom ?? 0) - (b.activeFrom ?? 0) || (a.queue ?? 0) - (b.queue ?? 0),
    )
  }

  /** 接着上次的回放交易继续：账户绑到现在这一段回放上，挂单接回场所（回放时刻不能比账户记到的最后一刻早）。 */
  function resumeReplayAccount(accountId: string): GatewayResult {
    const account = accountOf(accountId)
    const meta = account?.replay
    if (!account || account.source !== 'replay' || !meta)
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    if (meta.endedAt !== null)
      return reject('ended', /*i18n*/ { id: 'execution.ended.replayTradingEnded', message: '这次回放交易已经结束了' })
    const ref = venue.bindRef()
    const current = deps.replay.current()
    if (ref === null || !current)
      return reject('ended', /*i18n*/ { id: 'execution.ended.notReplaying', message: '没有在回放：先开始回放' })
    const bound = replayAccount()
    if (bound && bound.id !== account.id)
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.replayHasAccount', message: '这一段回放已经有回放账户了' },
      )
    if (current.time < meta.lastTime)
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.ended.replayEarlier',
          message: '回放时刻比这个账户记到的最后一刻早（{time}），接不上',
          values: { time: new Date(meta.lastTime).toISOString() },
        },
      )
    if (!ensureSpec(meta.instrument))
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: meta.instrument },
        },
      )
    // 按逐笔撮合的回放交易接到一段没有逐笔的回放上会悄悄换成估算：不接（按 K 线估算的接到哪一段都还是估算）。
    const fidelity = meta.fidelity ?? 'tick'
    if (fidelity === 'tick' && deps.replay.fidelity(current.session, meta.instrument) === 'bar')
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.venue.noTicks',
          message: '这次回放交易按逐笔撮合，现在这一段回放没有逐笔，只能按 K 线估算，接不上',
        },
      )
    if (account.external?.ref !== ref) {
      const rebound = write({
        type: 'account.update',
        account: account.id,
        patch: { external: { provider: 'replay', ref } },
      })
      if (!rebound.ok) return reject('ledger', rebound.message)
    }
    venue.configure(account.id, {
      slippageTicks: meta.slippageTicks,
      limitTouchFills: meta.limitTouchFills,
      fidelity,
    })
    commissions.set(account.id, { rate: dec(meta.commissionRate), perUnit: dec(meta.commissionPerUnit) })
    const fresh = accountOf(account.id)!
    const live = ordersOf(account.id).filter((order) => isLiveOrder(order) && !deps.isUnverified?.(order.id))
    const entries = restoreEntries(account.id)
    const restored = (venueFor(fresh) ?? venue).restore(entries, fresh)
    if (!restored.ok) return reject(restored.code, restored.message)
    // 在接回挂单之后：有挂单的那一路要从上次撮合到的那一刻补起
    venue.watch(fresh, meta.instrument)
    bump({ ended: store.state.ended?.accountId === account.id ? null : store.state.ended })
    log.info('execution', `接着继续回放账户「${account.name}」，接回 ${live.length} 张挂单`)
    return { ok: true, id: account.id }
  }

  /**
   * 暂停一次回放交易（它绑的那一段回放结束了：退出、重选起点）：挂单留在台账里不动，记下最后一刻，有过交易就让界面弹出结果。
   * 回放是 session 号标的，这个函数只在「上一段是哪一段」已知时调。
   */
  function pauseSession(session: number) {
    const account = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
      (item) =>
        item.source === 'replay' &&
        item.replay?.endedAt === null &&
        item.external?.provider === 'replay' &&
        item.external.ref === `${token}:${session}`,
    )
    if (!account?.replay) return
    advanceProgress(account, venue.lastTime(account))
    if (tradeCount(account.id) > 0 || ordersOf(account.id).length > 0)
      bump({ ended: { accountId: account.id, resumable: true } })
    else bump()
  }
  let seenSession: number | null = deps.replay.current()?.session ?? null
  const stopWatchingReplay = deps.replay.subscribe(() => {
    const now = deps.replay.current()?.session ?? null
    const before = seenSession
    seenSession = now
    if (before !== null && before !== now) pauseSession(before)
    else bump()
    if (now !== null && now !== before) rejoinSession()
  })

  /**
   * 同一段回放又回来了（页面从前进后退缓存里恢复：离开时服务收到「没在回放」，场所把行情和挂单都撤了）：账户还绑着这一段，照「继续」接回来。
   * 接不回来就解开绑定，按暂停显示、可以再点继续，不留一个看着正常、其实不撮合的账户。
   */
  function rejoinSession() {
    const bound = replayAccount()
    if (!bound) return
    const resumed = resumeReplayAccount(bound.id)
    if (resumed.ok) return
    log.warn('execution', `回放账户「${bound.name}」没能自动接回：${messageText(resumed.message)}`)
    write({
      type: 'account.update',
      account: bound.id,
      patch: { external: { provider: 'replay', ref: `${token}:paused` } },
    })
    bump()
  }

  /**
   * 结束一次回放交易（跳回实时、用户点「结束回放交易」）：挂单全撤（不看交易锁），记下结束的时刻，有过交易就让界面弹出结果。
   * 结束了就不能再继续。
   */
  function finishReplayAccount(accountId: string): GatewayResult {
    const account = accountOf(accountId)
    const meta = account?.replay
    if (!account || account.source !== 'replay' || !meta)
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    if (meta.endedAt !== null) return { ok: true, id: accountId }
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
      cancelOrder(order, '回放交易结束')
    const time = Math.max(venue.now(account) ?? 0, venue.lastTime(account) ?? 0, meta.lastTime)
    const ended = write({
      type: 'account.update',
      account: accountId,
      patch: { replay: { lastTime: time, endedAt: time } },
    })
    if (!ended.ok) return reject('ledger', ended.message)
    bump(tradeCount(accountId) > 0 ? { ended: { accountId, resumable: false } } : {})
    log.info('execution', `回放交易「${account.name}」结束`)
    return { ok: true, id: accountId }
  }

  /** 删掉一次回放交易的记录（账户连同成交、委托、资金流水）：只在界面上由人做。 */
  function deleteReplayRecord(accountId: string): GatewayResult {
    const account = accountOf(accountId)
    if (!account || account.source !== 'replay')
      return reject('account', /*i18n*/ { id: 'execution.account.notReplay', message: '这不是回放交易的账户' })
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      cancelOrder(order, '记录被删除')
    const deleted = ledger.action({ type: 'account.delete', account: accountId, withRecords: true }, 'ui')
    if (!deleted.ok) return reject('ledger', deleted.message)
    bump({ ended: store.state.ended?.accountId === accountId ? null : store.state.ended })
    return { ok: true }
  }

  // ---- 模拟盘账户（#1108）----

  function openPaperAccount(input: PaperAccountInput): GatewayResult {
    if (!deps.paper)
      return reject('venue', /*i18n*/ { id: 'execution.paper.noVenue', message: '这个服务没有装模拟盘场所' })
    if (input.market !== 'ashare' && input.market !== 'crypto')
      return reject('invalid', /*i18n*/ { id: 'execution.paper.badMarket', message: '市场是 A 股或加密' })
    const defaults = PAPER_DEFAULTS[input.market]
    const cash = normalize(input.initialCash)
    if (cash === null || !parseDec(cash)!.gt(0))
      return reject(
        'invalid',
        /*i18n*/ { id: 'execution.invalid.badStartCash', message: '起始资金要是大于 0 的十进制字符串' },
      )
    // 费率与滑点的上下限照 TSP（paper-orders.ts 的 PAPER_RATE_BOUNDS，#3044）
    const checked = checkPaperRates({
      commissionRate: input.commissionRate ?? defaults.commissionRate,
      commissionMin: input.commissionMin ?? defaults.commissionMin,
      stampRate: input.stampRate ?? defaults.stampRate,
      transferRate: input.transferRate ?? defaults.transferRate,
      slippageBps: input.slippageBps ?? defaults.slippageBps,
    })
    if (!checked.ok) return reject('invalid', checked.message)
    const rates = checked.rates
    const wanted =
      input.market === 'crypto' ? (input.fees ?? (input.commissionRate === undefined ? OKX_REGULAR_FEES : null)) : null
    const table = wanted && checkPaperFees(wanted)
    if (table && !table.ok) return reject('invalid', table.message)
    const currency = input.currency ?? defaults.currency
    const created = write({
      type: 'account.create',
      name: input.name,
      currency,
      source: 'paper',
      positionMode: 'netting',
      paper: {
        market: input.market,
        initialCash: cash,
        commissionRate: rates.commissionRate!,
        commissionMin: rates.commissionMin!,
        stampRate: rates.stampRate!,
        transferRate: rates.transferRate!,
        slippageBps: rates.slippageBps!,
        ...(table ? { fees: table.fees } : {}),
        resets: 0,
        lastResetAt: null,
      },
    })
    if (!created.ok || !created.id)
      return reject(
        'ledger',
        created.ok ? /*i18n*/ { id: 'execution.ledger.noAccountId', message: '台账没有返回账户号' } : created.message,
      )
    const deposited = write({
      type: 'cashflow.add',
      account: created.id,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
      cashflows: [{ time: deps.paper.feed.now(), kind: 'deposit', currency, amount: cash, note: '模拟盘初始资金' }],
    })
    if (!deposited.ok) log.warn('execution', `模拟盘起始资金没能记进台账：${messageText(deposited.message)}`)
    bump()
    log.info('execution', `开了模拟盘账户「${input.name}」`)
    return { ok: true, id: created.id }
  }

  /**
   * 改模拟盘的费率与滑点（#3044，TSP update_settings）：上下限同开户，给了的项替换。台账里的旧成交不重算（费用是成交时记下的），
   * 之后的成交与估算按新值。
   */
  function updatePaperSettings(accountId: string, input: PaperSettingsInput): GatewayResult {
    const account = accountOf(accountId)
    if (!account?.paper || !deps.paper)
      return reject('account', /*i18n*/ { id: 'execution.paper.notPaper', message: '这不是模拟盘账户' })
    const checked = checkPaperRates(input)
    if (!checked.ok) return reject('invalid', checked.message)
    const table = input.fees && account.paper.market === 'crypto' ? checkPaperFees(input.fees) : null
    if (table && !table.ok) return reject('invalid', table.message)
    // 只给单一佣金率：分了档的账户回到四档同一个数，不留一个改了没用的数
    const fees = table
      ? { fees: table.fees }
      : checked.rates.commissionRate !== undefined && account.paper.fees
        ? { fees: null }
        : {}
    const patch = { ...checked.rates, ...fees }
    if (Object.keys(patch).length === 0) return { ok: true, id: accountId }
    const updated = write({ type: 'account.update', account: accountId, patch: { paper: patch } })
    if (!updated.ok) return reject('ledger', updated.message)
    bump()
    log.info('execution', `改了模拟盘账户「${account.name}」的费率`)
    return { ok: true, id: accountId }
  }

  /** 重置：挂单撤掉，成交、委托、资金流水清掉，资金回到初始（台账里留一笔「重置」入金与重置次数）。 */
  function resetPaperAccount(accountId: string): GatewayResult {
    const account = accountOf(accountId)
    if (!account?.paper || !deps.paper)
      return reject('account', /*i18n*/ { id: 'execution.paper.notPaper', message: '这不是模拟盘账户' })
    for (const order of ordersOf(accountId).filter(isLiveOrder))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      cancelOrder(order, '模拟盘重置')
    const meta = account.paper
    const result = transaction(() => {
      const reset = write({ type: 'account.reset', account: accountId })
      if (!reset.ok) return reset
      return write({
        type: 'cashflow.add',
        account: accountId,
        cashflows: [
          {
            time: deps.paper!.feed.now(),
            kind: 'deposit',
            currency: account.currency,
            amount: meta.initialCash,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
            note: `模拟盘重置（第 ${meta.resets + 1} 次）：资金回到初始`,
          },
        ],
      })
    })
    if (!result.ok) return reject('ledger', result.message)
    bump()
    log.info('execution', `重置了模拟盘账户「${account.name}」`)
    return { ok: true, id: accountId }
  }

  // 服务重启（#3044）：挂单在台账里（台账落盘），场所里的没了。照接着继续回放的做法交回模拟盘场所接着撮合，
  // 次日开盘单因此能过夜；等的那一次集合竞价在停机期间过去了的，场所过期并写原因。场所接不回的（品种不认得）撤掉并写原因，不留幽灵单
  for (const account of (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (item) => item.source === 'paper',
  )) {
    const every = restoreEntries(account.id)
    if (every.length === 0) continue
    // 判断不了是不是只减仓的单（没有下单意图，旧来源）不当普通挂单接着撮合：接回去可能开出反向仓位，撤掉并写原因（#3047 评审）
    const unknown = every.filter(
      (entry) => entry.reduceOnlyKnown === false && (entry.state === 'working' || entry.state === 'partial'),
    )
    if (unknown.length > 0)
      updateOrders(unknown.map((entry) => ({
          id: entry.id,
          patch: {
            state: 'canceled' as const,
            endedAt: wallNow(),
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
            comment: `${RESTART_LOST}找不到这张单的下单意图，判断不了是不是只减仓，不接着撮合，撤掉`,
          },
        })))
    const entries = every.filter((entry) => !unknown.includes(entry))
    if (entries.length === 0) continue
    // 场所按品种规格撮合（价位、数量步长）：重启后的规格缓存是空的，先从台账（或品种目录）补上
    for (const entry of entries) ensureSpec(entry.instrument)
    const restored = paperVenue?.restore(entries, account)
    if (restored?.ok) {
      log.info('execution', `模拟盘账户「${account.name}」接回 ${entries.length} 张挂单`)
      continue
    }
    const stale = ordersOf(account.id).filter(isLiveOrder)
    updateOrders(stale.map((order) => ({
        id: order.id,
        patch: {
          state: 'canceled' as const,
          endedAt: wallNow(),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
          comment: `${RESTART_LOST}接不回场所：${restored ? messageText(restored.message) : '没有模拟盘场所'}`,
        },
      })))
  }


  return {
    submitPending,
    submitPendingMargin,
    acceptPending,
    rejectPending,
    sweepPending,
    replayAccount,
    pausedReplayAccounts,
    openReplayAccount,
    restoreEntries,
    resumeReplayAccount,
    pauseSession,
    stopWatchingReplay,
    rejoinSession,
    finishReplayAccount,
    deleteReplayRecord,
    openPaperAccount,
    updatePaperSettings,
    resetPaperAccount,
  }
}

/** Public contract returned by createPendingAndAccounts. */
export type PendingAndAccounts = ReturnType<typeof createPendingAndAccounts>

