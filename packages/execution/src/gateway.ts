// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Execution Gateway (ADR 0006, 0016, 0029): Single-entrance composition root
 * and public façade for order submission, amendment, cancellation, margin,
 * protection brackets, and replay/paper account lifecycle.
 */
import {
  type Prices,
  dec,
  type Dec,
  type Account,
  type InstrumentSpec,
  type LedgerResult,
  type MarginMode,
  type Order,
  type Side,
  type Trade,
  type TriggerPxType,
  exitLegOf,
  messageText,
  silentLogger,
  type OrderPatch,
} from '@katanaview/ledger'
import type { EngineCall } from './engine-intake.ts'
import type { LimitStatus } from './risk/evaluate.ts'
import type { Limit } from './risk/types.ts'
import type { MaintenanceBracket, MarginRules } from './margin-rules.ts'
import { createVenueReports, saved, type VenueReportsDeps } from './venue-reports.ts'
import { clientOrderIdOf } from './client-order-id.ts'
import { createReplayVenue } from './replay-venue.ts'
import { createVenueExits } from './venue-exits.ts'
import { lossPrice, notionalPrice } from './pick-price.ts'
import { createRiskGuard, type AccountRiskView } from './risk-guard.ts'
import {
  reject,
  type GatewayResult,
  type OrderRequest,
  type ReplayFidelity,
  type Tif,
  type Venue,
  type VenueLookup,
  type VenueOrderChange,
  type VenueUpdate,
} from './types.ts'
import { at } from './at.ts'
import {
  PENDING_ORDER_TTL_MS,
  type SeenPosition,
  type GatewayDeps,
  type Prepared,
  type By,
  isLiveOrder,
  type Closing,
} from './gateway/types.ts'
import { createLockStore } from './gateway/lock-store.ts'
import { createOrderValidator } from './gateway/order-validator.ts'
import { createMarginService } from './gateway/margin-service.ts'
import { createLedgerSync } from './gateway/ledger-sync.ts'
import { createOrderSubmit } from './gateway/order-submit.ts'
import { createOrderCancelClose } from './gateway/order-cancel-close.ts'
import { createProtectionBrackets } from './gateway/protection-brackets.ts'
import { createPendingAndAccounts } from './gateway/pending-and-accounts.ts'
import { createGatewayRfqIntake, type GatewayRfqController } from './gateway/rfq-intake.ts'
import type { EpochMs } from '@katanaview/domain-primitives'

export {
  TRADE_LOCK_KEY,
  LOCKED_OPERATIONS,
  PENDING_ORDER_TTL_MS,
  flattened,
  closedEach,
  type MarginChange,
  type PendingOrder,
  type PendingMarginChange,
  type PendingExecution,
  type EndedReplay,
  type ClosePositionOptions,
  type GatewayState,
  type FlattenLeg,
  type FlattenResult,
  type SeenPosition,
  type PositionView,
  type PositionMarginView,
  type AccountPositionMargin,
  type AccountHolding,
  type MarginSettingView,
  type AccountMarginView,
  type MarginEstimate,
  type ReplayAccountInput,
  type PaperAccountInput,
  type PaperSettingsInput,
  type GatewayDeps,
  type CancelFilter,
} from './gateway/types.ts'

export function createGateway(deps: GatewayDeps) {
  const { ledger, storage } = deps
  const log = deps.log ?? silentLogger
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const token = newId().slice(0, 8)
  // 台账里这些记录只有这个写入口写得了（占不到第二次）。
  const write = ledger.claimAdapter('replay')
  const specCache = new Map<string, InstrumentSpec>()
  const commissions = new Map<string, { rate: Dec; perUnit: Dec }>()
  const specOfVenue = (instrument: string) => {
    const spec = specCache.get(instrument)
    return spec ? { tickSize: spec.tickSize, qtyStep: spec.qtyStep, longOnly: spec.allowShort === false } : null
  }
  // 下单时没有最新价、保证金没法预检的市价单：第一笔撮合前按这一刻的最新价补检（决策记录 0026）
  const fillGuard = (order: { accountId: string; orderId: string; instrument: string; side: Side; qty: string }) => {
    const account = accountOf(order.accountId)
    const spec = specCache.get(order.instrument)
    if (!account || !spec) return null
    const blocked = marginBlock(
      account,
      spec,
      { side: order.side, qty: order.qty, price: null },
      { dropOrder: order.orderId },
    )
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 撤单理由写进订单备注，是存档文字，不随界面语言变
    return blocked && !blocked.ok ? `成交前补检保证金：${messageText(blocked.message)}` : null
  }
  // 挂着的只减仓单成交前复核：这个方向现在还能减多少（双向持仓看要平的那条腿，净持仓看净仓）
  const reduceRoom = (order: { accountId: string; instrument: string; side: Side }): Dec | null => {
    const account = accountOf(order.accountId)
    if (!account) return null
    const rows = ledger.derive().positions(account.id)
    if (account.positionMode === 'hedge') {
      const leg = order.side === 'sell' ? 'long' : 'short'
      return rows
        .filter((row) => row.instrument === order.instrument && row.leg === leg)
        .reduce((sum, row) => sum.plus(dec(row.qty).abs()), dec('0'))
    }
    const net = dec(rows.find((row) => row.instrument === order.instrument && row.leg === 'net')?.qty ?? '0')
    return order.side === 'sell' ? (net.gt(0) ? net : dec('0')) : net.lt(0) ? net.abs() : dec('0')
  }
  const onAccepted = (id: string, patch: { queue?: number; crossing?: boolean }) =>
    void write({ type: 'order.update', updates: [{ id, patch }] })
  const venue = createReplayVenue({
    port: deps.replay,
    token,
    specOf: specOfVenue,
    fillGuard,
    reduceRoom,
    onAccepted,
  })
  const decorated = deps.decorateVenue ? deps.decorateVenue(venue) : venue
  const venues: Venue[] = [decorated]
  const transaction = deps.transaction ?? (<T>(run: () => T): T => run())
  const wallNow = deps.wallNow ?? Date.now
  // 待确认订单的时限：队列持久化、浏览器关着也在，所以要有时限
  const pendingTtl = deps.pendingTtlMs ?? PENDING_ORDER_TTL_MS


  // Single-entrance ledger write capabilities injected into gateway sub-modules
  // (preserves single-entrance.test.ts invariants without relaxing security checks).
  const updateOrders = (updates: { id: string; patch: OrderPatch }[]): LedgerResult =>
    write({ type: 'order.update', updates })
  const writeAccountMargin = (
    accountId: string,
    instrument: string,
    mode: MarginMode,
    leverage: number,
  ): LedgerResult =>
    write({
      type: 'account.update',
      account: accountId,
      patch: { margin: { instrument, mode, leverage } },
    })

  // Shared mutable coordination registries owned by the composition root.
  const closing = new Map<string, Closing>()
  const sweeping = new Set<string>()
  const unsentLegs = new Set<string>()
  const replacing = new Map<string, { at: number; resume: () => void }>()

  const lockStore = createLockStore({
    deps,
    storage,
    log,
    riskUnreadable: () =>
      guard.status() === 'unreadable'
        ? /*i18n*/ { id: 'execution.risk.storageUnreadable', message: '风险限额的存储读不出来' }
        : null,
  })
  const { store, bump, isLocked, setLocked, refreshLock, unreadableReason, lockGate, lockEngaged } = lockStore

  // ---- 读台账 ----

  const accountOf = (id: unknown): Account | undefined =>
    typeof id === 'string' ? (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.id === id) : undefined
  const ordersOf = (accountId?: string): Order[] => ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]
  const orderOf = (id: unknown): Order | undefined =>
    typeof id === 'string' ? ordersOf().find((order) => order.id === id) : undefined
  // QMT（A 股）账户只认声明了 provider 为 qmt 的场所，别的账户只认没声明 provider 的（回放、OKX）：同一种来源（sim、live）下有不止一个交易所场所
  // 外部引擎的账户由引擎自己下单（它的单只经回报进台账），网关这边没有它的场所：人在面板上对它下单、改单、平仓一律没有场所可走
  // BIT 的账户同步只读，不能按 live 来源回落到其他交易所。
  const venueFor = (account: Account): Venue | undefined =>
    account.external?.provider === 'engine' || account.external?.provider === 'bit'
      ? undefined
      : venues.find(
          (item) =>
            item.source === account.source &&
            (account.external?.provider === 'qmt' ? item.provider === 'qmt' : item.provider === undefined),
        )

  /** result 给了就用它看写的结果（回报入账时落盘失败要抛，跟着整批回滚）。 */
  function ensureSpec(
    instrument: string,
    result: (written: LedgerResult) => LedgerResult = (written) => written,
  ): InstrumentSpec | null {
    const cached = specCache.get(instrument)
    if (cached) return cached
    let spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    if (!spec) {
      const input = deps.specFor(instrument)
      if (!input) return null
      if (!result(write({ type: 'instrument.upsert', spec: input })).ok) return null
      spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    } else if (spec.dustBelow === undefined) {
      // 老库里存的规格没有 dustBelow（#1702 之前写的）：目录里有就补上，零头才认得出来
      const input = deps.specFor(instrument)
      if (
        input?.dustBelow !== undefined &&
        result(write({ type: 'instrument.upsert', spec: { ...spec, dustBelow: input.dustBelow } })).ok
      )
        spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    }
    if (spec) specCache.set(instrument, spec)
    return spec ?? null
  }

  // 交易所账户的回报写入（#1459）：账户、委托、成交、持仓对齐只经这里写，占的是 adapter:okx 写入口，下单不走它
  const reportsDeps = (adapter: string): VenueReportsDeps => ({
    ledger,
    write: ledger.claimAdapter(adapter),
    ensureSpec: (instrument) => ensureSpec(instrument, saved),
    transaction: (run) => {
      try {
        return transaction(run)
      } catch (error) {
        // 这个事务里新写的品种规格跟着回滚了，缓存里的不能再用
        specCache.clear()
        throw error
      }
    },
    now: () => wallNow(),
    log,
    followUp: (fills, first) => reportFollowUp(fills, first),
    updated: () => attempt('replace entry', settleReplacements),
    changed: () => {
      if (reportFollowUp()) followUps()
      attempt('notify', bump)
    },
    // OKX 把括号单的止盈止损挂成同一项算法单（共用一个客户端号，#2332）；QMT 的子单各是各的单
    nativeBracket: adapter === 'okx',
    siblingsClosed: (closed) => {
      for (const order of closed) siblingsDue.set(order.id, order)
      cancelSiblings()
    },
  })

  // 入账以后的动作（发代管的止损、撤残留的单、走平仓步骤）跟入账分开失败：哪一步抛错都只影响它自己，记下来，
  // 下一条回报或下一秒（tick）从台账现在的样子重做，一直到做成。止损没发出去不能没人管。
  let followUpsDue = false
  const failedSteps = new Set<string>()
  const siblingsDue = new Map<string, Order>()
  function attempt(what: string, run: () => void): boolean {
    try {
      run()
      if (failedSteps.delete(what)) log.info('execution', `${what} 重试做成了`)
      return true
    } catch (error) {
      followUpsDue = true
      // 每秒重试一次，同一步只在头一次报
      if (!failedSteps.has(what)) log.error('execution', `${what} 没做成，每秒重试到做成为止：${String(error)}`)
      failedSteps.add(what)
      return false
    }
  }
  function followUps() {
    followUpsDue = false
    // 交易所的回报直接写台账（不经 persist）：网关代管的括号单腿在这里跟上入场单的成交
    const parents = new Set(
      ordersOf()
        .filter((order) => isLiveOrder(order) && isHeldLeg(order) && order.parentId)
        .map((order) => order.parentId!),
    )
    for (const id of parents) attempt(`exit legs of ${id}`, () => syncHeldLegs(id))
    sweepVenueExits()
    attempt('close or reverse', exits.step)
    cancelSiblings()
  }
  /** 一对止盈止损里一边成交，让场所去撤交易所那边的另一边；没做成的留着再撤。 */
  function cancelSiblings() {
    for (const order of siblingsDue.values()) {
      const account = accountOf(order.accountId)
      const target = account ? venueFor(account) : undefined
      const done = attempt(`cancel ${order.id}`, () => {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
        if (target && target.source !== 'replay') target.cancel(order.id, '对侧成交，随之撤销')
      })
      if (done) siblingsDue.delete(order.id)
    }
  }

  // A 股 QMT 的回报占自己的写入口 adapter:qmt（#1697），记录的来源不会错标成 okx；两份回报按账户身份的 provider 分发
  const okxReports = createVenueReports(reportsDeps('okx'))
  const qmtReports = createVenueReports(reportsDeps('qmt'))
  // 外部引擎（k-atana）的成交走同一条回报路，占自己的写入口 adapter:engine
  const engineReports = createVenueReports(reportsDeps('engine'))
  const bitReports = createVenueReports({ ...reportsDeps('bit'), changed: () => bump() })
  const reportsOf = (identity: { provider: string }) => {
    if (identity.provider === 'bit') return bitReports
    if (identity.provider === 'qmt') return qmtReports
    return identity.provider === 'engine' ? engineReports : okxReports
  }
  const reports: typeof okxReports = {
    link: (identity, state, hedge) => reportsOf(identity).link(identity, state, hedge),
    startup: () => {
      okxReports.startup('okx')
      qmtReports.startup('qmt')
      engineReports.startup('engine')
      bitReports.startup('bit')
    },
    snapshot: (identity, data) => {
      // 重新对过账：上次没撤掉的残留止损再试一次
      sweeping.clear()
      for (const { cleared } of closing.values()) cleared?.clear()
      return reportsOf(identity).snapshot(identity, data)
    },
    update: (identity, data) => reportsOf(identity).update(identity, data),
    updateAll: (identity, list) => reportsOf(identity).updateAll(identity, list),
    begin: (identity, hedge, at) => reportsOf(identity).begin(identity, hedge, at),
    fillsState: (identity, keys) => reportsOf(identity).fillsState(identity, keys),
    split: (accountId, instrument) => okxReports.split(accountId, instrument),
    exchangePosition: (accountId, instrument) =>
      okxReports.exchangePosition(accountId, instrument) ?? qmtReports.exchangePosition(accountId, instrument),
    unresolvedSides: (identity, data) => reportsOf(identity).unresolvedSides(identity, data),
    cacheSize: () => {
      const sizes = [okxReports, qmtReports, engineReports, bitReports].map((item) => item.cacheSize())
      return {
        sides: sizes.reduce((sum, item) => sum + item.sides, 0),
        legClaims: sizes.reduce((sum, item) => sum + item.legClaims, 0),
      }
    },
  }

  const netQty = (accountId: string, instrument: string): string =>
    ledger
      .derive()
      .positions(accountId)
      .find((row) => row.instrument === instrument && row.leg === 'net')?.qty ?? '0'

  // ---- 风控（决策记录 0021） ----

  const guard = createRiskGuard({
    ledger,
    storage,
    clock: deps.clock,
    wallNow: deps.wallNow,
    newId,
    log,
    accountOf,
    venueFor,
    cancelIncreasing: (accountId, why) => {
      let cancelled = 0
      for (const order of ordersOf(accountId)) {
        if (!isLiveOrder(order) || exitLegOf(order) !== null) continue
        const held = dec(netQty(accountId, order.instrument))
        // 会加仓的挂单：买在多头或空仓上，卖在空头或空仓上
        if (order.side === 'buy' ? held.lt(0) : held.gt(0)) continue
        if (cancelOrder(order, why).ok) cancelled += 1
      }
      return cancelled
    },
    onChange: () => bump(),
    notionalPriceOf: (account, ref) => notionalPrice(venueFor(account), account, ref).mark,
    lossPriceOf: (account, ref, qty) => lossPrice(venueFor(account), account, ref, qty),
  })
  const pollMs = deps.riskPollMs ?? 1000
  const poll = pollMs > 0 ? setInterval(() => guard.syncAll(), pollMs) : null
  ;(poll as { unref?: () => void } | null)?.unref?.()

  /** 风控检查一张会成交的单；null 放行。 */
  function riskBlock(prepared: Prepared, side: Side, qty = prepared.qty, write = true): GatewayResult | null {
    const { account, venue: target, spec } = prepared
    return guard.check(
      account,
      {
        instrument: spec.ref,
        side,
        qty: dec(qty),
        price: prepared.price ?? prepared.stopPrice ?? target.lastPrice(account, spec.ref),
        spec,
      },
      write,
    )
  }


  const validator = createOrderValidator({
    deps,
    ledger,
    venue,
    accountOf,
    ordersOf,
    venueFor,
    ensureSpec,
    netQty,
    guardsOf: (accountId, instrument) => ledgerSync.guardsOf(accountId, instrument),
    stopsFreezeBalance: (account, spec) => ledgerSync.stopsFreezeBalance(account, spec),
    restingOn: (account, instrument) => cancelClose.restingOn(account, instrument),
  })
  const { priceOf, triggerOf, prepare } = validator

  const marginSvc = createMarginService({
    deps,
    ledger,
    log,
    specCache,
    venue,
    venues,
    wallNow,
    store,
    bump,
    lockGate,
    accountOf,
    ordersOf,
    venueFor,
    ensureSpec,
    netQty,
    fillGuard,
    writeAccountMargin,
    prepare,
    priceOf,
    place: (request, by, agent) => orderSubmit.place(request, by, agent),
    resumeReplayAccount: (accountId) => pendingAccounts.resumeReplayAccount(accountId),
  })
  const {
    marginInput,
    paperAvailable,
    marginBlock,
    marginDeferred,
    marginBlockFor,
    changeMargin,
    setLeverage,
    setMarginMode,
    marginExposure,
    positions,
    marginSetting,
    marginAccount,
    watchMargin,
    marginEstimate,
  } = marginSvc

  const persist = (update: VenueUpdate) => ledgerSync.persist(update)
  const patchOf = (change: VenueOrderChange) => ledgerSync.patchOf(change)
  const isHeldLeg = (order: Order) => ledgerSync.isHeldLeg(order)
  const syncHeldLegs = (entryId: string) => ledgerSync.syncHeldLegs(entryId)
  const sweepVenueExits = () => ledgerSync.sweepVenueExits()
  const reportFollowUp = (accountId: string, instrument: string, hadPosition: boolean) =>
    ledgerSync.reportFollowUp(accountId, instrument, hadPosition)
  const isFlat = (account: Account, instrument: string, since?: number) =>
    ledgerSync.isFlat(account, instrument, since)
  const cancel = (orderId: string, by: By | 'engine', engine?: EngineCall) => cancelClose.cancel(orderId, by, engine)
  const cancelOrder = (order: Order, reason?: string) => cancelClose.cancelOrder(order, reason)
  const floorToStep = (qty: Dec, instrument: string) => cancelClose.floorToStep(qty, instrument)
  const close = (accountId: string, instrument: string, by: By, flip?: boolean, seen?: readonly SeenPosition[]) =>
    cancelClose.close(accountId, instrument, by, flip, seen)
  const settleReplacements = () => protectionBrackets.settleReplacements()

  // 交易所场所（#407）：工厂在这里调，场所拿到只读的台账句柄；它们的动静（被拒、待核实、核实结果）同回放场所一样经 persist 写进台账
  const lookup: VenueLookup = {
    clientId: clientOrderIdOf,
    order: orderOf,
    account: accountOf,
    liveOrders: (accountId) => ordersOf(accountId).filter(isLiveOrder),
    legsOf: (orderId) => {
      const order = orderOf(orderId)
      const group = order?.exchangeOrderId ?? ''
      return order && group.startsWith('bracket:')
        ? ordersOf(order.accountId).filter((item) => item.exchangeOrderId === group && exitLegOf(item) !== null)
        : []
    },
    unverified: () => ordersOf().filter((order) => isLiveOrder(order) && deps.isUnverified?.(order.id) === true),
    net: netQty,
    fills: (accountId, instrument) =>
      (ledger.queryAll({ kind: 'trades', account: accountId, instrument }) as Trade[]).map((trade) => ({
        side: trade.side,
        qty: trade.qty,
        time: trade.time,
        opening: trade.kind === 'opening',
      })),
  }
  // 模拟盘场所（#1108）：同回放场所一套撮合，接实时行情；成交经 persist 写台账，下单走同一条网关、锁、风控
  const paperMade = deps.paper
    ? createReplayVenue({
        port: {
          current: () => ({ session: 1, time: deps.paper!.feed.now() }),
          subscribe: () => () => {},
          fidelity: () => 'tick',
          tape: (_session, instrument, onPrints, onState) =>
            deps.paper!.feed.tape(instrument, onPrints, (up) => onState(up ? null : { state: 'behind' })),
          bars: () => () => {},
        },
        token: 'paper',
        specOf: specOfVenue,
        fillGuard,
        reduceRoom,
        onAccepted,
        paper: { rules: deps.paper.rules, lookup },
        paperCash: ({ accountId, orderIds }) => {
          const account = accountOf(accountId)
          return account?.paper ? paperAvailable(account, orderIds) : null
        },
      })
    : null
  const paperVenue = paperMade && deps.decorateVenue ? deps.decorateVenue(paperMade) : paperMade
  const extraVenues = [...(deps.venues ?? []).map((make) => make(lookup)), ...(paperVenue ? [paperVenue] : [])]
  venues.push(...extraVenues)
  const stopUpdates = [decorated, ...extraVenues].map((item) => item.onUpdate(persist))

  // 交易所账户的平仓、反手（要等回报的那几步）
  const exits = createVenueExits({
    ledger,
    write,
    transaction,
    inflight: deps.inflight,
    now: wallNow,
    log,
    accountOf,
    venueFor,
    ordersOf,
    isLive: isLiveOrder,
    floor: floorToStep,
    heldOf: (accountId, instrument) => floorToStep(dec(netQty(accountId, instrument)), instrument),
    isFlat: (accountId, instrument, since) => {
      const account = accountOf(accountId)
      return account !== undefined && isFlat(account, instrument, since)
    },
    cancel: (order) => cancelOrder(order),
    openBlock: (account, order, qty) => {
      const spec = ensureSpec(order.instrument)
      const target = venueFor(account)
      if (!spec || !target)
        return reject('unknown', /*i18n*/ { id: 'execution.unknown.instrumentShort', message: '不认得品种' })
      const { side, instrument } = order
      const price = target.lastPrice(account, instrument)
      return (
        lockGate('increase') ??
        guard.check(account, { instrument, side, qty: dec(qty), price, spec }, true, order.id) ??
        marginBlock(account, spec, { side, qty, price }, { dropOrder: order.id })
      )
    },
    changed: () => bump(),
  })


  const ledgerSync = createLedgerSync({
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
    markFollowUpsDue: () => {
      followUpsDue = true
    },
    isFollowUpsDue: () => followUpsDue,
    syncRisk: (account) => guard.sync(account),
    syncRiskAll: () => guard.syncAll(),
    exits,
    closing,
    sweeping,
    unsentLegs,
    replacing,
    protectionGroup: (order) => protectionBrackets.protectionGroup(order),
    settleReplacements,
    cancelOrder,
    floorToStep,
    reduceRoom,
    isReportSplit: (accountId, instrument) => reports.split(accountId, instrument),
    exchangePosition: (accountId, instrument) => reports.exchangePosition(accountId, instrument),
    specCache,
  })
  const { legKeyOf } = ledgerSync

  const orderSubmit = createOrderSubmit({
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
    riskBlock,
    marginBlock,
    marginBlockFor,
    marginDeferred,
    prepare,
    priceOf,
    triggerOf,
    persist,
    legGroup: ledgerSync.legGroup,
    isBracketLeg: ledgerSync.isBracketLeg,
    legKeyOf: ledgerSync.legKeyOf,
    legRow: ledgerSync.legRow,
    legModeOf: ledgerSync.legModeOf,
    bracketParentOf: ledgerSync.bracketParentOf,
    guardsOf: ledgerSync.guardsOf,
    remote: ledgerSync.remote,
    protectsPosition: ledgerSync.protectsPosition,
    wrongExitSide: ledgerSync.wrongExitSide,
    setBrackets: (entryId, input, by) => protectionBrackets.setBrackets(entryId, input, by),
    checkAmendRisk: (account, order, qtyDelta, intent) => guard.checkAmend(account, order, qtyDelta, intent),
  })
  const {
    placeExposure,
    reduceOnlyBlock,
    place,
    placeLimitUp,
    engineOrderId,
    engineBook,
    amend,
  } = orderSubmit

  const cancelClose = createOrderCancelClose({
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
    riskCheck: (account, order, inc, dropOrder) => guard.check(account, order, inc, dropOrder),
    marginBlock,
    positions,
    exits,
    closing,
    persist,
    legKeyOf: ledgerSync.legKeyOf,
    bracketParentOf: ledgerSync.bracketParentOf,
    remote: ledgerSync.remote,
    clearedOf: ledgerSync.clearedOf,
    protectsPosition: ledgerSync.protectsPosition,
    booksToReduce: orderSubmit.booksToReduce,
    exitOf: orderSubmit.exitOf,
    intentsOf: orderSubmit.intentsOf,
    engineOwns: orderSubmit.engineOwns,
    setBrackets: (entryId, input, by) => protectionBrackets.setBrackets(entryId, input, by),
    guardsOf: ledgerSync.guardsOf,
    prepare,
    submitAll: orderSubmit.submitAll,
  })
  const { reduceOnlyOf, mayProtect, cancelAll, sellSpot, restingOn, flatten } = cancelClose

  const protectionBrackets = createProtectionBrackets({
    deps,
    ledger,
    write,
    updateOrders,
    log,
    wallNow,
    venue,
    paperVenue,
    bump,
    lockEngaged,
    lockGate,
    accountOf,
    ordersOf,
    orderOf,
    venueFor,
    ensureSpec,
    netQty,
    priceOf,
    triggerOf,
    exits,
    replacing,
    persist,
    persistNow: ledgerSync.persistNow,
    isProtection: ledgerSync.isProtection,
    legGroup: ledgerSync.legGroup,
    isBracketLeg: ledgerSync.isBracketLeg,
    legKeyOf: ledgerSync.legKeyOf,
    legsOfEntry: ledgerSync.legsOfEntry,
    legKind: ledgerSync.legKind,
    legRow: ledgerSync.legRow,
    legPosSide: ledgerSync.legPosSide,
    legModeOf: ledgerSync.legModeOf,
    syncHeldLegs: ledgerSync.syncHeldLegs,
    endLeg: ledgerSync.endLeg,
    protectsPosition: ledgerSync.protectsPosition,
    wrongExitSide: ledgerSync.wrongExitSide,
    sweepProtection: ledgerSync.sweepProtection,
    submitAll: orderSubmit.submitAll,
    place: orderSubmit.place,
    amend: orderSubmit.amend,
    opensOnly: cancelClose.opensOnly,
    cancelOrder: cancelClose.cancelOrder,
  })
  const { setProtection, setBrackets } = protectionBrackets

  const pendingAccounts = createPendingAndAccounts({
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
    advanceProgress: ledgerSync.advanceProgress,
    place,
    placeExposure,
    cancelOrder,
  })
  const {
    submitPending,
    submitPendingMargin,
    acceptPending,
    rejectPending,
    sweepPending,
    replayAccount,
    pausedReplayAccounts,
    openReplayAccount,
    resumeReplayAccount,
    stopWatchingReplay,
    finishReplayAccount,
    deleteReplayRecord,
    openPaperAccount,
    updatePaperSettings,
    resetPaperAccount,
  } = pendingAccounts

  return {
    store,
    /** 锁的状态：Agent 与界面都读这个。 */
    isLocked,
    /** 开 / 关全局交易锁（只给界面；Agent 没有这个入口）。 */
    setLocked,
    /** 别的标签页改了锁（storage 事件）时让界面跟上。 */
    refreshLock,
    /** 锁或风险限额的存储读不出来的原因（reduce-only 模式下按锁着处理）；读得出来是 null。 */
    unreadable: unreadableReason,
    /** 装配了哪些场所（trading.watch 推给界面）。 */
    venues: (): {
      id: string
      source: string
      provider?: string
      amend: boolean
      tifs: Tif[]
      triggerPxTypes: TriggerPxType[]
      brackets?: false
    }[] =>
      venues.map((item) => ({
        id: item.id,
        source: item.source,
        ...(item.provider === undefined ? {} : { provider: item.provider }),
        amend: item.amendInPlace !== false,
        // 能选的有效期（#1046）：场所没声明只有 GTC（回放场所）；面板按它出选项，不写死列表
        tifs: [...(item.tifs ?? ['GTC'])],
        triggerPxTypes: [...(item.triggerPxTypes ?? ['last'])],
        ...(item.brackets === 'none' ? { brackets: false as const } : {}),
      })),
    /** 每秒一次（服务的时钟驱动）：风控评估、待确认订单过期、重做入账后没做成的动作。 */
    tick() {
      transaction(() => {
        guard.syncAll()
        sweepPending()
      })
      if (!followUpsDue) return
      followUps()
      attempt('notify', bump)
    },
    /** 入场单已经成交、该发却还没发出去的止盈止损（写库失败），每秒重试；发出去或撤了就没有了。 */
    unsentStops: () =>
      [...unsentLegs].flatMap((id) => {
        const order = orderOf(id)
        return order && isLiveOrder(order) ? [{ orderId: id, instrument: order.instrument, leg: legKeyOf(order) }] : []
      }),
    /** 待确认订单过期的清理（服务在读队列之前调）。 */
    sweepPending,
    place,
    placeLimitUp,
    amend,
    cancel,
    /** 引擎的委托号对应的台账委托号（只认该实例名下的），给服务回 ack、改单、撤单用。 */
    engineOrderId,
    engineBook,
    cancelAll,
    /** 急停用：这张挂单可能护着仓位的话，说它确不确认只减仓；确定会开仓、加仓的（或没有这张单）是 null。 */
    protection(orderId: string): { reduceOnly: boolean } | null {
      const order = orderOf(orderId)
      return order && mayProtect(order) ? { reduceOnly: reduceOnlyOf(order) === true } : null
    },
    close: (
      accountId: string,
      instrument: string,
      by: By,
      seen?: readonly SeenPosition[],
      opts?: ClosePositionOptions,
    ) => close(accountId, instrument, by, false, seen, opts),
    reverse: (
      accountId: string,
      instrument: string,
      by: By,
      seen?: readonly SeenPosition[],
      opts?: ClosePositionOptions,
    ) => close(accountId, instrument, by, true, seen, opts),
    /** 记进台账、还没发给场所的单（平仓以后要挂回的、反手的后一半……）。 */
    isStaged: (orderId: string) => exits.isStaged(orderId),
    /** 急停、锁着时：还没发给交易所的开仓单（反手的后一半……）不发了。 */
    dropStaged(accountId: string) {
      for (const order of ordersOf(accountId))
        if (exits.isStaged(order.id) && isLiveOrder(order) && !mayProtect(order))
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
          exits.dropStaged(order.id, '已撤销')
    },
    flatten,
    sellSpot,
    /** 平掉（反手）这个品种会撤的挂单：不经 OKX 的账户给确认框用。 */
    clearedByClose(accountId: string, instrument: string): Order[] {
      const account = accountOf(accountId)
      return account ? [...restingOn(account, instrument)].map((id) => orderOf(id)!) : []
    },
    submitPending,
    submitPendingMargin,
    acceptPending,
    rejectPending,
    openReplayAccount,
    openPaperAccount,
    updatePaperSettings,
    resetPaperAccount,
    resumeReplayAccount,
    finishReplayAccount,
    deleteReplayRecord,
    setProtection,
    /** 挂着的入场单上挂、改、撤止盈止损（图上从委托药丸拖出 TP / SL，下单面板的改单卡）。 */
    setBrackets,
    /** 改杠杆、改保证金模式（决策记录 0026）：受交易锁和 actor 约束；Agent 走 submitPendingMargin。 */
    setLeverage,
    setMarginMode,
    /** 现在这一段回放对应的回放账户（没结束的）。 */
    replayAccount,
    /** 现在这个回放账户撮合用的行情怎么样；null 是跟得上，或没有回放账户。 */
    replayFeed: () => {
      const account = replayAccount()
      return account?.replay ? venue.feed(account, account.replay.instrument) : null
    },
    /** 现在这一段回放里这个品种开回放账户会按什么撮合（#394）：有逐笔是 tick，没有是 bar（按 K 线估算）；没在回放是 null。 */
    replayFidelity: (instrument: string): ReplayFidelity | null => {
      const current = deps.replay.current()
      return current ? deps.replay.fidelity(current.session, instrument) : null
    },
    /** 暂停着、可以接着继续的回放交易。 */
    pausedReplayAccounts,
    /** 用户关掉结果弹窗。 */
    dismissEnded: () => bump({ ended: null }),
    positions,
    /** 回放到的最新价（来自逐笔成交）；还没有逐笔是 null，不猜。界面的下单入口显示它。 */
    quote: (accountId: string, instrument: string): string | null => {
      const account = accountOf(accountId)
      const target = account ? venueFor(account) : undefined
      return account && target ? target.lastPrice(account, instrument) : null
    },
    /**
     * 账户自己的行情，仓位簿、账户表这类按账户估值的地方用（#336）：回放账户只能用回放到的那一刻的价，
     * 返回回放到的最新价（还没有逐笔、回放已结束是 null，不猜）；没有自己行情的账户（手工、导入）返回 undefined，调用方走实时行情。
     */
    ownQuote: (accountId: string, instrument: string): string | null | undefined => {
      const account = accountOf(accountId)
      if (!account || account.source !== 'replay') return undefined
      const target = venueFor(account)
      return target ? target.lastPrice(account, instrument) : null
    },
    /**
     * 品种的计价币；认不得是 null。只读：台账里没有这个品种时直接问品种目录，不往台账里写
     * （界面渲染时调它，渲染里不能改台账；品种在第一次下单或开回放账户时才写进台账）。
     */
    specOf: (instrument: string): { ref: string; quote: string } | null => {
      const known =
        specCache.get(instrument) ??
        (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
      if (known) return known
      const input = deps.specFor(instrument)
      return input ? { ref: input.ref, quote: input.quote } : null
    },
    /** 永续合约的杠杆、保证金模式与保证金读数（决策记录 0026）。改动走 setLeverage / setMarginMode。 */
    margin: {
      setting: marginSetting,
      account: marginAccount,
      estimate: marginEstimate,
      watch: watchMargin,
    },
    /** 把请求校验一遍但不下单（界面做预检用）。 */
    check: (request: OrderRequest): GatewayResult => {
      const prepared = prepare(request)
      // 预检也按锁判（服务里的网关）：锁着时增加敞口的单预检就回 locked，不写任何东西
      if (lockEngaged()) {
        const gated = lockGate('account' in prepared ? placeExposure(prepared, request.side) : null)
        if (gated) return gated
      }
      if (!('account' in prepared)) return prepared
      return (
        (request.reduceOnly === true ? reduceOnlyBlock(prepared, request.side) : null) ??
        riskBlock(prepared, request.side, prepared.qty, false) ??
        (marginDeferred(prepared, request.side) ? null : marginBlockFor(prepared, request.side)) ?? { ok: true }
      )
    },
    /** 风险限额（决策记录 0021）：读（面板）、改（只经这里，界面与 Agent 共用 controller.riskAction）、状态。 */
    risk: {
      view: (accountId: string, prices?: Prices): AccountRiskView | null => {
        const account = accountOf(accountId)
        return account ? guard.view(account, prices) : null
      },
      /** 如果设了这条限额，现在的使用度（确认对话框做「马上就会越限」的提醒用）。 */
      probe: (accountId: string, limit: Limit, prices?: Prices): LimitStatus | null => {
        const account = accountOf(accountId)
        return account ? guard.probe(account, limit, prices) : null
      },
      action: guard.action,
      data: guard.data,
      status: guard.status,
      reset: guard.reset,
      /** 立刻评估一个账户（面板挂上时、测试用）。 */
      sync: (accountId: string) => {
        const account = accountOf(accountId)
        if (account && venueFor(account)) guard.sync(account)
      },
    },
    /** 场所回报写入（交易所账户的账户、委托、成交、持仓对齐，#1459）。 */
    reports,
    /** Institutional OTC RFQ single-entrance authorization and receipt intake (#2629, #2445). */
    rfq: createGatewayRfqIntake({
      isTradeLocked: lockEngaged,
      checkAccountRisk: (accountId: string): string | null => {
        const account = accountOf(accountId)
        if (!account) return 'Account not found in execution gateway'
        const riskView = guard.view(account)
        return riskView.limits.some((item) => item.status.state === 'breached') ? 'Account risk limit breached' : null
      },
      nowMs: () => at(deps) as EpochMs,
    }),
    dispose() {
      if (poll) clearInterval(poll)
      stopWatchingReplay()
      for (const stop of stopUpdates) stop()
      exits.dispose()
      venue.dispose()
      for (const extra of extraVenues) extra.dispose()
    },
  }
}

/** Execution gateway instance type. */
export type ExecutionGateway = ReturnType<typeof createGateway>
export type { AccountRiskView, ClosePositionOptions, GatewayRfqController, MaintenanceBracket, MarginRules }

