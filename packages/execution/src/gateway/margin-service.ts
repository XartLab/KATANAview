// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Perpetual margin calculations, leverage/mode mutations, and read-only margin/position views.
 */
import { createStore } from '@tanstack/store'
import {
  type Ledger,
  canon,
  D,
  dec,
  buyCashNeed,
  paperRatesFor,
  ZERO,
  type Dec,
  MARGIN_MODES,
  type Account,
  type InstrumentSpec,
  type MarginMode,
  type Order,
  type Side,
  exitLegOf,
  messageText,
  type Logger,
  liquidationDistance,
} from '@katanaview/ledger'
import {
  accountMargin,
  orderReserveOf,
  type AccountMarginIn,
  type AccountMarginOut,
  type MarginInstrumentIn,
  type MarginOrderIn,
  type PositionMarginOut,
  type SpotHoldingIn,
} from '../margin.ts'
import { copyAccount } from '../account-copy.ts'
import { defaultMarginRules, type MarginRules } from '../margin-rules.ts'
import { classifyMargin, type RiskChange } from '../classify.ts'
import { lossPrice, notionalPrice } from '../pick-price.ts'
import { reject, type GatewayResult, type Message, type OrderRequest, type Venue } from '../types.ts'
import { at } from '../at.ts'
import {
  MARGIN_PUSH_MS,
  type MarginChange,
  type GatewayState,
  type PositionView,
  type PositionMarginView,
  type AccountHolding,
  type MarginSettingView,
  type AccountMarginView,
  type MarginEstimate,
  type GatewayDeps,
  isRecord,
  type Prepared,
  type By,
  allowedBy,
  actorResult,
  isLiveOrder,
  type MarginOverride,
  type WriteAccountMarginFn,
} from './types.ts'

/** Dependency contract for createMarginService. */
export interface MarginServiceDeps {
  readonly deps: GatewayDeps
  readonly ledger: Ledger
  readonly log: Logger
  readonly specCache: Map<string, InstrumentSpec>
  readonly venue: Venue
  readonly venues: readonly Venue[]
  readonly wallNow: () => number
  readonly store: ReturnType<typeof createStore<GatewayState>>
  readonly bump: (patch?: Partial<GatewayState>) => void
  readonly lockGate: (exposure: RiskChange | null) => GatewayResult | null
  readonly accountOf: (id: unknown) => Account | undefined
  readonly ordersOf: (accountId?: string) => Order[]
  readonly venueFor: (account: Account) => Venue | undefined
  readonly ensureSpec: (instrument: string) => InstrumentSpec | null
  readonly netQty: (accountId: string, instrument: string) => string
  readonly fillGuard: (order: { accountId: string; orderId: string; instrument: string; side: Side; qty: string }) => string | null
  readonly writeAccountMargin: WriteAccountMarginFn
  readonly prepare: (request: OrderRequest) => Prepared | GatewayResult
  readonly priceOf: (raw: string | null | undefined, spec: InstrumentSpec, field: Message) => string | GatewayResult
  readonly place: (request: OrderRequest, by: By, agent?: string) => GatewayResult
  readonly resumeReplayAccount: (accountId: string) => GatewayResult
}

/**
 * Perpetual margin calculations, leverage/mode mutations, and read-only margin/position views.
 */
export function createMarginService(ctx: MarginServiceDeps) {
  const {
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
    place,
    resumeReplayAccount,
  } = ctx

  // ---- 保证金（决策记录 0026） ----
  // 永续（U 本位线性）合约有杠杆和保证金模式；现货、股票等没有，下面的检查对它们一律放行，行为跟以前一样。
  // 杠杆和模式按（账户，品种）记在台账的账户上（Account.margin），没记过的用规则的默认值；仓位的保证金、可用保证金都是从成交和最新价现算的，不落盘。
  // 开账户时没填起始资金的账户不检查保证金（没有钱包余额就没有可用保证金可比，0017 原来就不查资金），读数里标 fundsKnown: false。

  const rulesOf = (ref: string): MarginRules => deps.marginRulesFor?.(ref) ?? defaultMarginRules(ref)
  const hasMargin = (spec: Pick<InstrumentSpec, 'kind'> | undefined): boolean => spec?.kind === 'linear'
  const specKnown = (ref: string): InstrumentSpec | undefined =>
    specCache.get(ref) ??
    (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === ref)
  const fundsKnown = (account: Account): boolean =>
    typeof account.replay?.cash === 'string' || (account.paper !== undefined && account.paper !== null)

  /** 台账里记的杠杆与模式；没记过、记坏了、比规则允许的大，用规则的默认 / 上限。 */
  function settingOf(account: Account, ref: string): { mode: MarginMode; leverage: number; custom: boolean } {
    const rules = rulesOf(ref)
    const saved = (account.margin ?? []).find((item) => item.instrument === ref)
    const valid =
      saved !== undefined &&
      MARGIN_MODES.includes(saved.mode) &&
      Number.isInteger(saved.leverage) &&
      saved.leverage >= 1
    return valid
      ? { mode: saved.mode, leverage: Math.min(saved.leverage, rules.maxLeverage), custom: true }
      : { mode: rules.defaultMode, leverage: rules.defaultLeverage, custom: false }
  }

  /** 账户里的现货：成本、挂着的买单占的钱、浮盈亏（只算账户币种计价的）。没有现货是 undefined。 */
  function spotHolding(account: Account, dropped: readonly string[]): SpotHoldingIn | undefined {
    const target = venueFor(account)
    const own = (ref: string) => {
      const spec = specKnown(ref)
      return spec && !hasMargin(spec) && spec.quote === account.currency ? spec : undefined
    }
    let cost = ZERO
    let reserved = ZERO
    let unrealized: Dec | null = ZERO
    let any = false
    for (const row of ledger.derive().positions(account.id)) {
      const spec = own(row.instrument)
      if (!spec || row.leg !== 'net' || row.avgPrice === null || dec(row.qty).isZero()) continue
      any = true
      const paid: Dec = dec(row.qty).times(dec(row.avgPrice)).times(dec(spec.contractSize))
      if (paid.gt(0)) cost = cost.plus(paid)
      const { mark } = notionalPrice(target, account, row.instrument)
      const worth = mark === null ? null : dec(row.qty).times(dec(mark)).times(dec(spec.contractSize))
      unrealized = unrealized === null || worth === null ? null : unrealized.plus(worth).minus(paid)
    }
    for (const order of ordersOf(account.id)) {
      const spec = own(order.instrument)
      if (!spec || !isLiveOrder(order) || order.side !== 'buy' || dropped.includes(order.id) || exitLegOf(order))
        continue
      const at = order.price ?? order.stopPrice ?? target?.lastPrice(account, order.instrument) ?? null
      if (at === null) continue
      any = true
      reserved = reserved.plus(dec(order.qty).minus(dec(order.filledQty)).times(dec(at)).times(dec(spec.contractSize)))
    }
    if (!any) return undefined
    return { cost: canon(cost), reserved: canon(reserved), unrealized: unrealized === null ? null : canon(unrealized) }
  }

  /**
   * 把账户现在的仓位、挂单、最新价、余额整理成保证金计算的输入。
   * 括号单与保护单的出场单（量受持仓约束的反向单）不占保证金，这里不放进去；extra 里的品种即使没有仓位也带上（下单预估用）。
   */
  function marginInput(
    account: Account,
    options: {
      override?: MarginOverride
      extra?: string
      dropOrder?: string | readonly string[]
      dropOrdersOn?: string
    } = {},
  ): AccountMarginIn {
    const target = venueFor(account)
    const dropped = [options.dropOrder ?? []].flat()
    const positions = ledger
      .derive()
      .positions(account.id)
      .filter((row) => row.leg === 'net' && row.avgPrice !== null && !dec(row.qty).isZero())
      .filter((row) => hasMargin(specKnown(row.instrument)))
      .map((row) => ({
        ref: row.instrument,
        qty: row.qty,
        entry: row.avgPrice!,
        lossPrice: lossPrice(target, account, row.instrument, row.qty),
      }))
    const orders: MarginOrderIn[] = ordersOf(account.id)
      .filter(
        (order) =>
          isLiveOrder(order) &&
          exitLegOf(order) === null &&
          !dropped.includes(order.id) &&
          order.instrument !== options.dropOrdersOn &&
          hasMargin(specKnown(order.instrument)),
      )
      .map((order) => ({
        ref: order.instrument,
        side: order.side,
        qty: canon(dec(order.qty).minus(dec(order.filledQty))),
        price: order.price ?? order.stopPrice,
      }))
    const refs = new Set([...positions.map((item) => item.ref), ...orders.map((item) => item.ref)])
    if (options.extra) refs.add(options.extra)
    const instruments = new Map<string, MarginInstrumentIn>()
    for (const ref of refs) {
      const spec = specKnown(ref)
      if (!spec || !hasMargin(spec)) continue
      const rules = rulesOf(ref)
      const setting = settingOf(account, ref)
      const override = options.override?.ref === ref ? options.override : undefined
      instruments.set(ref, {
        ref,
        contractSize: spec.contractSize,
        mode: override?.mode ?? setting.mode,
        leverage: override?.leverage ?? setting.leverage,
        brackets: rules.brackets,
        ...notionalPrice(target, account, ref),
      })
    }
    const spot = fundsKnown(account) ? spotHolding(account, dropped) : undefined
    return {
      ...(spot ? { spot } : {}),
      balance: fundsKnown(account) ? (ledger.derive().summary(account.id)?.balance ?? null) : null,
      instruments,
      positions,
      orders,
    }
  }

  /** 这张单会不会让持仓的绝对值变大（用 1 当价、1 倍杠杆，只比有没有冻结，跟价格无关）。 */
  function increases(input: AccountMarginIn, order: MarginOrderIn): boolean {
    const instrument = input.instruments.get(order.ref)
    if (!instrument) return false
    const held = input.positions
      .filter((item) => item.ref === order.ref)
      .reduce((sum, item) => sum.plus(dec(item.qty)), ZERO)
    const flat = { ...instrument, mark: '1', leverage: 1 }
    const unit = (item: MarginOrderIn): MarginOrderIn => ({ ...item, price: '1' })
    const resting = input.orders.filter((item) => item.ref === order.ref).map(unit)
    return dec(orderReserveOf(flat, canon(held), [...resting, unit(order)])!).gt(
      dec(orderReserveOf(flat, canon(held), resting)!),
    )
  }

  const shortMoney = (value: Dec): string => value.decimalPlaces(2, D.ROUND_HALF_EVEN).toFixed()
  const modeText = (mode: MarginMode) =>
    mode === 'cross'
      ? /*i18n*/ { id: 'execution.margin.cross', message: '全仓' }
      : /*i18n*/ { id: 'execution.margin.isolated', message: '逐仓' }

  /**
   * 开仓、加仓要押的保证金超过可用保证金就拒（RejectCode 'margin'）；null 是放行。
   * 减仓、平仓的单不需要新保证金，永远放行（账户亏到负也能平仓）。缺最新价算不出时，开仓的单拒并点名缺哪个品种。
   */
  /**
   * 模拟盘买现货、股票要有钱（#1108）：可用资金 = 记的余额（入金 + 已实现盈亏 − 费用）减去持仓占的成本与还挂着的买单占的钱；
   * 一张买单要的钱 = 成交额 + 佣金（算上下限）。没有价（市价单还没有最新价）的先放行，成交前由场所补检（fillGuard）。
   */
  function paperCashBlock(
    account: Account,
    spec: InstrumentSpec,
    order: { side: Side; qty: string; price: string | null },
    options: { dropOrder?: string } = {},
  ): GatewayResult | null {
    const meta = account.paper
    if (!meta) return null
    const price = order.price ?? venueFor(account)?.lastPrice(account, spec.ref) ?? null
    if (price === null) return null
    const available = paperAvailable(account, options.dropOrder)
    // 预检照 TSP create_order（#3044）：成交额按比例滑点往不利方向放大，再加佣金（含每笔最低）与过户费；限价单按限价成交、不加滑点
    const { need } = buyCashNeed(dec(order.qty).times(dec(spec.contractSize)), dec(price), {
      // 限价也可能一挂就成（吃单）：资金按吃单费率预检，不会少算
      ...paperRatesFor(meta, spec.kind, 'taker'),
      slippageBps: order.price === null ? (meta.slippageBps ?? '0') : '0',
    })
    if (need.lte(available)) return null
    return reject(
      'margin',
      /*i18n*/ {
        id: 'execution.paper.insufficientCash',
        message: '资金不够：这张单要 {need} {currency}（含佣金），可用资金只有 {available} {currency}',
        values: { need: shortMoney(need), currency: account.currency, available: shortMoney(available) },
      },
    )
  }

  /** 模拟盘的可用资金：记的余额减去持仓占的成本与还挂着的买单占的钱（dropOrder 那张不算，它自己要成交）。 */
  function paperAvailable(account: Account, dropOrder?: string | readonly string[]): Dec {
    const dropped = new Set(dropOrder === undefined ? [] : typeof dropOrder === 'string' ? [dropOrder] : dropOrder)
    const held = ledger
      .derive()
      .positions(account.id)
      .filter(
        (row) =>
          row.leg === 'net' && row.avgPrice !== null && dec(row.qty).gt(0) && !hasMargin(specKnown(row.instrument)),
      )
      .reduce((sum, row) => sum.plus(dec(row.qty).times(dec(row.avgPrice!))), ZERO)
    const resting = ordersOf(account.id)
      .filter(
        (item) =>
          isLiveOrder(item) &&
          item.side === 'buy' &&
          !dropped.has(item.id) &&
          exitLegOf(item) === null &&
          // 永续的买单只冻结保证金，算在下面的 available 里
          !hasMargin(specKnown(item.instrument)),
      )
      .reduce((sum, item) => {
        const at = item.price ?? venueFor(account)?.lastPrice(account, item.instrument) ?? null
        return at === null ? sum : sum.plus(dec(canon(dec(item.qty).minus(dec(item.filledQty)))).times(dec(at)))
      }, ZERO)
    const cash = dec(ledger.derive().summary(account.id)?.balance ?? '0')
      .minus(held)
      .minus(resting)
    // 永续押着的保证金、浮亏不能拿去买现货；浮盈也还不是现金
    const { available } = accountMargin(marginInput(account, { dropOrder: [...dropped] }))
    return available === null ? cash : D.min(cash, dec(available))
  }

  function marginBlock(
    account: Account,
    spec: InstrumentSpec,
    order: { side: Side; qty: string; price: string | null },
    options: { dropOrder?: string; dropOrdersOn?: string } = {},
  ): GatewayResult | null {
    if (deps.copy) return null
    if (account.paper && !hasMargin(spec))
      return order.side === 'buy' ? paperCashBlock(account, spec, order, options) : null
    if (!hasMargin(spec) || !fundsKnown(account)) return null
    const before = marginInput(account, { extra: spec.ref, ...options })
    const incoming: MarginOrderIn = { ref: spec.ref, side: order.side, qty: order.qty, price: order.price }
    if (!increases(before, incoming)) return null
    const start = accountMargin(before)
    const end = accountMargin({ ...before, orders: [...before.orders, incoming] })
    if (start.available === null || end.available === null) {
      const missing = [...new Set([...start.missingPrice, ...end.missingPrice])]
      return reject(
        'margin',
        /*i18n*/ {
          id: 'execution.margin.noLastPrice',
          message: '{refs} 还没有最新价，算不出这张单要押多少保证金：等回放走出一笔成交，或者给限价',
          values: { refs: missing.length > 0 ? missing.join(', ') : spec.ref },
        },
      )
    }
    if (dec(end.available).gte(0)) return null
    const setting = settingOf(account, spec.ref)
    const need = dec(start.available).minus(dec(end.available))
    return reject(
      'margin',
      /*i18n*/ {
        id: 'execution.margin.insufficient',
        message:
          '保证金不够：这张单要多押 {need} {currency}，可用保证金只有 {available} {currency}（{mode} {leverage}x）',
        values: {
          need: shortMoney(need),
          currency: account.currency,
          available: shortMoney(dec(start.available)),
          mode: modeText(setting.mode),
          leverage: setting.leverage,
        },
      },
    )
  }

  /**
   * 市价单下单时还没有最新价（回放刚开、没走出第一笔成交）：保证金没法预检，不拒单，
   * 交给场所在第一笔撮合前按那一刻的最新价补检（fillGuard）。只对会加仓的单、记了资金的永续账户。
   */
  function marginDeferred(prepared: Prepared, side: Side): boolean {
    const { account, spec, venue: target } = prepared
    if (!hasMargin(spec) || !fundsKnown(account)) return false
    if (prepared.price !== null || prepared.stopPrice !== null) return false
    if (target.lastPrice(account, spec.ref) !== null) return false
    const before = marginInput(account, { extra: spec.ref })
    return increases(before, { ref: spec.ref, side, qty: prepared.qty, price: null })
  }

  /** 校验一张准备好的单的保证金（下单、待确认、dry-run 共用）。 */
  const marginBlockFor = (prepared: Prepared, side: Side, qty = prepared.qty): GatewayResult | null =>
    marginBlock(prepared.account, prepared.spec, {
      side,
      qty,
      price: prepared.price ?? prepared.stopPrice ?? null,
    })

  /** 强平价按价位往近的一侧取整（多头向上、空头向下，偏保守）。 */
  function roundLiquidation(price: string | null, tickSize: string, qty: string): string | null {
    if (price === null) return null
    const tick = dec(tickSize)
    if (!tick.gt(0)) return price
    const mode = dec(qty).gt(0) ? D.ROUND_CEIL : D.ROUND_FLOOR
    return canon(dec(price).div(tick).integerValue(mode).times(tick))
  }

  function marginViewOf(row: PositionMarginOut, spec: InstrumentSpec): PositionMarginView {
    const liquidationPrice = roundLiquidation(row.liquidationPrice, spec.tickSize, row.qty)
    return {
      mode: row.mode,
      leverage: row.leverage,
      markSource: row.markSource,
      ...liquidationDistance({
        long: dec(row.qty).gt(0),
        mark: row.mark,
        // 比的是没取整的：权益够不够维持保证金由 accountMargin 定，取整过的价只用来显示
        liquidationPrice: row.liquidationPrice,
        reached: row.liquidationReason === 'reached',
      }),
      notional: row.notional,
      initialMargin: row.initialMargin,
      maintenanceMargin: row.maintenanceMargin,
      liquidationPrice,
      liquidationReason: row.liquidationReason,
      marginRatio: row.marginRatio,
      crossPeers: row.crossPeers,
    }
  }

  // ---- 改杠杆、改保证金模式 ----

  /**
   * 校验并（apply 为真时）执行一次改杠杆 / 改保证金模式。锁和调用方在外面查。规则（币安等交易所通行的做法，待核对原文）：
   * - 有持仓或挂单时不能切换保证金模式；
   * - 降低杠杆会多占保证金：可用保证金不够就拒；提高杠杆在逐仓下可能让当前价已经越过强平价，也拒；
   * - 杠杆是 1 到规则允许的最大倍数的整数。
   */
  function changeMargin(change: MarginChange, apply: boolean): GatewayResult {
    if (!isRecord(change))
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.requestNotObject', message: '请求不是对象' })
    const account = accountOf(change.account)
    if (!account) return reject('account', /*i18n*/ { id: 'execution.account.notFound', message: '没有这个账户' })
    if (account.archivedAt !== null)
      return reject(
        'account',
        /*i18n*/ { id: 'execution.account.archived', message: '账户「{name}」已归档', values: { name: account.name } },
      )
    const target = venueFor(account)
    if (!target)
      return reject(
        'venue',
        /*i18n*/ {
          id: 'execution.margin.noVenue',
          message: '账户「{name}」没有场所，没有杠杆和保证金模式可改',
          values: { name: account.name },
        },
      )
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    if (typeof change.instrument !== 'string' || change.instrument.length === 0 || change.instrument.length > 64)
      return reject('invalid', /*i18n*/ { id: 'execution.invalid.noInstrument', message: '缺品种' })
    const spec = ensureSpec(change.instrument)
    if (!spec)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'execution.unknown.instrument',
          message: '不认得品种 {instrument}',
          values: { instrument: change.instrument },
        },
      )
    if (!hasMargin(spec))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.notPerp',
          message: '{ref} 不是 U 本位永续合约，没有杠杆和保证金模式',
          values: { ref: spec.ref },
        },
      )
    const rules = rulesOf(spec.ref)
    const current = settingOf(account, spec.ref)
    let next: { mode: MarginMode; leverage: number }
    if (change.kind === 'leverage') {
      const leverage = change.leverage
      if (typeof leverage !== 'number' || !Number.isInteger(leverage) || leverage < 1 || leverage > rules.maxLeverage)
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.margin.badLeverage',
            message: '杠杆是 1 到 {maxLeverage} 的整数',
            values: { maxLeverage: rules.maxLeverage },
          },
        )
      next = { mode: current.mode, leverage }
    } else if (change.kind === 'mode') {
      if (!MARGIN_MODES.includes(change.mode))
        return reject(
          'invalid',
          /*i18n*/ {
            id: 'execution.margin.badMode',
            message: '保证金模式是 {list}',
            values: { list: MARGIN_MODES.join(', ') },
          },
        )
      next = { mode: change.mode, leverage: current.leverage }
    } else return reject('invalid', /*i18n*/ { id: 'execution.margin.badKind', message: 'kind 是 leverage 或 mode' })
    if (next.mode === current.mode && next.leverage === current.leverage)
      return {
        ok: true,
        message: /*i18n*/ {
          id: 'execution.margin.already',
          message: '已经是{mode} {leverage}x',
          values: { mode: modeText(current.mode), leverage: current.leverage },
        },
      }

    const held = dec(netQty(account.id, spec.ref))
    const resting = ordersOf(account.id).filter((order) => isLiveOrder(order) && order.instrument === spec.ref)
    if (next.mode !== current.mode && (!held.isZero() || resting.length > 0))
      return reject(
        'position',
        held.isZero()
          ? /*i18n*/ {
              id: 'execution.margin.switchBlockedOrders',
              message: '{ref} 有 {orders} 张挂单，不能切换保证金模式：先平仓、撤掉挂单',
              values: { ref: spec.ref, orders: resting.length },
            }
          : resting.length === 0
            ? /*i18n*/ {
                id: 'execution.margin.switchBlockedPosition',
                message: '{ref} 有仓位 {held}，不能切换保证金模式：先平仓、撤掉挂单',
                values: { ref: spec.ref, held: canon(held) },
              }
            : /*i18n*/ {
                id: 'execution.margin.switchBlockedBoth',
                message: '{ref} 有仓位 {held} 和 {orders} 张挂单，不能切换保证金模式：先平仓、撤掉挂单',
                values: { ref: spec.ref, held: canon(held), orders: resting.length },
              },
      )

    // 有仓位或挂单、又记过资金：按新杠杆重算，变差到可用保证金为负就拒
    if (next.leverage !== current.leverage && fundsKnown(account) && (!held.isZero() || resting.length > 0)) {
      const input = marginInput(account, { extra: spec.ref })
      const start = accountMargin(input)
      const end = accountMargin(
        marginInput(account, { extra: spec.ref, override: { ref: spec.ref, leverage: next.leverage } }),
      )
      if (start.available === null || end.available === null)
        return reject(
          'margin',
          /*i18n*/ {
            id: 'execution.margin.noLastPriceForLeverage',
            message: '{refs} 还没有最新价，算不出改杠杆后要押多少保证金',
            values: { refs: [...new Set([...start.missingPrice, ...end.missingPrice])].join(', ') || spec.ref },
          },
        )
      if (dec(end.available).lt(0) && dec(end.available).lt(dec(start.available)))
        return reject(
          'margin',
          /*i18n*/ {
            id: 'execution.margin.leverageInsufficient',
            message: '保证金不够：改成 {leverage}x 要多押 {need} {currency}，可用保证金只有 {available} {currency}',
            values: {
              leverage: next.leverage,
              need: shortMoney(dec(start.available).minus(dec(end.available))),
              currency: account.currency,
              available: shortMoney(dec(start.available)),
            },
          },
        )
      const row = end.positions.find((item) => item.ref === spec.ref)
      if (row?.mode === 'isolated' && row.mark !== null && row.liquidationPrice !== null) {
        const breached = dec(row.qty).gt(0)
          ? dec(row.mark).lte(dec(row.liquidationPrice))
          : dec(row.mark).gte(dec(row.liquidationPrice))
        if (breached)
          return reject(
            'margin',
            /*i18n*/ {
              id: 'execution.margin.liquidationCrossed',
              message: '改成 {leverage}x 后逐仓保证金撑不住：预估强平价 {liquidation} 已经被最新价 {mark} 越过',
              values: {
                leverage: next.leverage,
                liquidation: roundLiquidation(row.liquidationPrice, spec.tickSize, row.qty) ?? '',
                mark: row.mark,
              },
            },
          )
      }
    }
    if (!apply) return { ok: true }
    const written = writeAccountMargin(account.id, spec.ref, next.mode, next.leverage)
    if (!written.ok) return reject('ledger', written.message)
    bump()
    log.info(
      'execution',
      `${account.name} ${spec.ref} ${next.mode !== current.mode ? `保证金模式改成${messageText(modeText(next.mode))}` : `杠杆改成 ${next.leverage}x`}`,
    )
    return {
      ok: true,
      message: /*i18n*/ {
        id: 'execution.margin.changed',
        message: '{ref}：{mode} {leverage}x',
        values: { ref: spec.ref, mode: modeText(next.mode), leverage: next.leverage },
      },
    }
  }

  /** 改杠杆。by 是 'ui'（人在界面上点的）或 'accepted'（Agent 提交、人接受了的）。 */
  function setLeverage(accountId: string, instrument: string, leverage: number, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const change: MarginChange = { kind: 'leverage', account: accountId, instrument, leverage }
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    return changeMargin(change, true)
  }

  /** 改保证金模式（全仓 / 逐仓）：有持仓或挂单时拒。 */
  function setMarginMode(accountId: string, instrument: string, mode: MarginMode, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    const change: MarginChange = { kind: 'mode', account: accountId, instrument, mode }
    const gated = lockGate(marginExposure(change))
    if (gated) return gated
    return changeMargin(change, true)
  }

  /** 改杠杆 / 保证金模式对敞口的影响（锁着时放不放行）：账户、品种认不得算不出，返回 null（按增加处理）。 */
  function marginExposure(change: MarginChange): RiskChange | null {
    if (!isRecord(change)) return null
    const account = accountOf(change.account)
    if (!account || typeof change.instrument !== 'string') return null
    const current = settingOf(account, change.instrument)
    return change.kind === 'leverage'
      ? classifyMargin(current, { kind: 'leverage', leverage: change.leverage })
      : change.kind === 'mode'
        ? classifyMargin(current, { kind: 'mode', mode: change.mode })
        : null
  }


  // ---- 读 ----

  function positions(accountId?: string): PositionView[] {
    const margins = new Map<string, AccountMarginOut>()
    const marginOf = (account: Account, row: { instrument: string; leg: string }): PositionMarginView | null => {
      const spec = specKnown(row.instrument)
      if (row.leg !== 'net' || !spec || !hasMargin(spec)) return null
      let out = margins.get(account.id)
      if (!out) {
        out = accountMargin(marginInput(account))
        margins.set(account.id, out)
      }
      const found = out.positions.find((item) => item.ref === row.instrument)
      return found ? marginViewOf(found, spec) : null
    }
    return ledger
      .derive()
      .positions(accountId)
      .map((row) => {
        const account = accountOf(row.accountId)
        const target = account ? venueFor(account) : undefined
        const last = account && target ? target.lastPrice(account, row.instrument) : null
        return {
          accountId: row.accountId,
          instrument: row.instrument,
          qty: row.qty,
          avgPrice: row.avgPrice,
          realizedPnl: row.realizedPnl,
          fees: row.fees,
          last,
          unrealized: ledger
            .derive()
            .unrealized(
              row.accountId,
              row.instrument,
              account ? notionalPrice(target, account, row.instrument).mark : null,
            ),
          margin: account && target ? marginOf(account, row) : null,
        }
      })
  }

  // ---- 保证金的读 ----

  /** 一个品种当前的杠杆与保证金模式、规则；账户不存在、不是永续合约是 null。 */
  function marginSetting(accountId: string, instrument: string): MarginSettingView | null {
    const account = accountOf(accountId)
    const spec = specKnown(instrument) ?? deps.specFor(instrument) ?? undefined
    if (!account || !hasMargin(spec)) return null
    const rules = rulesOf(instrument)
    return { ...settingOf(account, instrument), maxLeverage: rules.maxLeverage, brackets: rules.brackets }
  }

  const heldRefs = (accountId: string): string[] => [
    ...new Set(
      ledger
        .derive()
        .positions(accountId)
        .filter((row) => !dec(row.qty).isZero())
        .map((row) => row.instrument),
    ),
  ]

  /** 账户的保证金读数（余额、权益、可用保证金、占用）；没有场所的账户（手工、导入）是 null。 */
  function marginAccount(accountId: string): AccountMarginView | null {
    const account = accountOf(accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return null
    const input = marginInput(account)
    // 问到这个账户的读数就让场所订上它持仓品种的价（同 prepare 的做法）：服务重启后只有仓位、没有挂单时场所还没订，权益与可用算不出
    if (target.source !== 'replay' || deps.copy) for (const ref of heldRefs(account.id)) target.watch(account, ref)
    const { positions, ...rest } = accountMargin(input)
    // 缺一个仓位的读数就整项不给（不拿部分和冒充合计）
    const total = (pick: (row: (typeof positions)[number]) => string | null): string | null =>
      positions.some((row) => pick(row) === null)
        ? null
        : canon(positions.reduce((sum, row) => sum.plus(dec(pick(row)!)), ZERO))
    const stoppedAt = (ref: string) => target.marketNow?.(account, ref)?.stoppedAt ?? null
    const holdings = ledger
      .derive()
      .positions(account.id)
      .filter((row) => row.leg === 'net' && !dec(row.qty).isZero())
      .map((row): AccountHolding => {
        const { mark, markSource } = notionalPrice(target, account, row.instrument)
        return {
          ref: row.instrument,
          qty: row.qty,
          avgPrice: row.avgPrice,
          mark,
          markSource: mark === null ? null : markSource,
          unrealized: ledger.derive().unrealized(account.id, row.instrument, mark),
          priceStoppedAt: stoppedAt(row.instrument),
        }
      })
    const stops = holdings.flatMap((row) => row.priceStoppedAt ?? [])
    const { equity, balance } = rest
    return {
      ...rest,
      positions: positions.flatMap((row) => {
        const spec = specKnown(row.ref)
        return spec
          ? [
              {
                ref: row.ref,
                qty: row.qty,
                mark: row.mark,
                priceStoppedAt: stoppedAt(row.ref),
                ...marginViewOf(row, spec),
              },
            ]
          : []
      }),
      holdings,
      priceStoppedAt: stops.length === 0 ? null : Math.min(...stops),
      maintenance: total((row) => row.maintenanceMargin),
      unrealized:
        equity !== null && balance !== null
          ? canon(dec(equity).minus(dec(balance)))
          : holdings.some((row) => row.mark === null)
            ? null
            : canon(
                holdings.reduce(
                  (sum, row) =>
                    row.unrealized?.currency === account.currency ? sum.plus(dec(row.unrealized.amount)) : sum,
                  ZERO,
                ),
              ),
      accountId,
      currency: account.currency,
      fundsKnown: fundsKnown(account),
      spotAvailable: account.paper && fundsKnown(account) ? canon(D.max(paperAvailable(account), ZERO)) : null,
    }
  }

  /**
   * 推账户的保证金快照：先给现在的，之后任何一样变了（账户里任何一个仓位的价、成交、余额、挂单、杠杆）就整份重算再给，
   * 没变不给。价一秒能跳几十次，至多每 MARGIN_PUSH_MS 给一次，最后一次一定给到。没有这个账户给 null。
   */
  function watchMargin(accountId: string, push: (view: AccountMarginView | null) => void): () => void {
    let sent = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    let dirty = false
    let stopped = false
    const held = () =>
      JSON.stringify(
        ledger
          .derive()
          .positions(accountId)
          .map((row) => [row.instrument, row.leg, row.qty, row.avgPrice]),
      )
    let before = held()
    const send = () => {
      const view = marginAccount(accountId)
      const text = JSON.stringify(view)
      if (text === sent) return
      sent = text
      push(view)
    }
    const changed = () => {
      dirty = true
      timer ??= setTimeout(() => {
        timer = undefined
        if (!dirty) return
        dirty = false
        send()
      }, MARGIN_PUSH_MS)
    }
    // 成交改了仓位：马上推，不等下一个 100 毫秒（这一刻台账的别的通知先走完）
    const traded = () => {
      changed()
      const now = held()
      if (now === before) return
      before = now
      queueMicrotask(() => {
        if (stopped || !dirty) return
        clearTimeout(timer)
        timer = undefined
        dirty = false
        send()
      })
    }
    send()
    const stops = venues.flatMap((item) => item.onPrice?.(changed) ?? [])
    const subscriptions = [store.subscribe(changed), ledger.store.subscribe(traded)]
    return () => {
      stopped = true
      clearTimeout(timer)
      for (const stop of stops) stop()
      for (const subscription of subscriptions) subscription.unsubscribe()
    }
  }

  /**
   * 下单前的预估（面板的估算块读它）：把账户抄一份到内存里（account-copy.ts：现在的余额、每一批仓位、挂单、设置、各品种的价），
   * 在副本上用同一个网关、同一套撮合真下这张单，走一笔让它成交的行情，再读副本的保证金快照。滑点、手续费、释放的保证金、
   * 跟着撤掉的单都是真代码算的，所以等于真下单以后的快照。真账户、真台账一个字不动。
   * draft 是票据里选了、还没存进账户的保证金模式与杠杆。
   */
  async function marginEstimate(
    request: OrderRequest,
    draft?: { mode: MarginMode; leverage: number },
  ): Promise<MarginEstimate | GatewayResult> {
    const prepared = prepare(request)
    if (!('account' in prepared)) return prepared
    const { account, venue: target, spec } = prepared
    if (!hasMargin(spec))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.notPerpNoMargin',
          message: '{ref} 不是 U 本位永续合约，没有保证金',
          values: { ref: spec.ref },
        },
      )
    if (draft && (!MARGIN_MODES.includes(draft.mode) || !(draft.leverage >= 1)))
      return reject(
        'invalid',
        /*i18n*/ {
          id: 'execution.margin.badMode',
          message: '保证金模式是 {list}',
          values: { list: MARGIN_MODES.join(', ') },
        },
      )
    const last = target.lastPrice(account, spec.ref)
    if ((prepared.price ?? prepared.stopPrice ?? last) === null)
      return reject(
        'margin',
        /*i18n*/ {
          id: 'execution.margin.needsLimit',
          message: '{ref} 还没有最新价，给个限价才能估',
          values: { ref: spec.ref },
        },
      )
    const setting = settingOf(account, spec.ref)
    const leverage = Math.min(draft?.leverage ?? setting.leverage, rulesOf(spec.ref).maxLeverage)
    // 交易所账户的单不在本机撮合：只给按委托价算的名义价值与保证金
    if (account.source !== 'paper' && account.source !== 'replay') {
      const price = dec((prepared.price ?? prepared.stopPrice ?? last)!)
      const notional = price.times(dec(prepared.qty)).times(dec(spec.contractSize))
      return {
        notional: canon(notional),
        initialMargin: canon(notional.div(leverage)),
        fees: [],
        availableBefore: null,
        after: null,
      }
    }
    const before = marginAccount(account.id)
    const copy = await copyAccount({
      ledger,
      account,
      setting: { instrument: spec.ref, mode: draft?.mode ?? setting.mode, leverage },
      time: target.now(account) ?? wallNow(),
      priceOf: (ref) => {
        const now = target.marketNow?.(account, ref)
        if (now) return now
        const price = target.lastPrice(account, ref)
        return price === null ? null : { last: price, bid: null, ask: null, mark: price }
      },
    })
    const twin = createGateway({
      ledger: copy.ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: copy.replay,
      ...(deps.paper ? { paper: { feed: copy.feed, rules: deps.paper.rules } } : {}),
      specFor: deps.specFor,
      ...(deps.marginRulesFor ? { marginRulesFor: deps.marginRulesFor } : {}),
      wallNow: copy.now,
      riskPollMs: 0,
      copy: true,
    })
    try {
      if (copy.account.source === 'replay') {
        const resumed = twin.resumeReplayAccount(account.id)
        if (!resumed.ok) return resumed
      }
      twin.margin.account(account.id)
      const placed = twin.place({ ...request, account: account.id }, 'ui')
      if (!placed.ok || !placed.id) return placed
      const fills = copy.fill(placed.id, spec.ref)
      const value = fills.reduce((sum, fill) => sum.plus(dec(fill.qty).times(dec(fill.price))), ZERO)
      const notional = value.times(dec(spec.contractSize))
      const fees = new Map<string, Dec>()
      for (const fee of fills.flatMap((fill) => fill.fees))
        fees.set(fee.currency, (fees.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
      // 副本里的价不会走：真账户里有价停住（或这个品种停了），预估就不能当现在的看
      const stops = [before?.priceStoppedAt ?? [], target.marketNow?.(account, spec.ref)?.stoppedAt ?? []].flat()
      return {
        notional: canon(notional),
        initialMargin: canon(notional.div(leverage)),
        fees: [...fees].map(([currency, amount]) => ({ currency, amount: canon(amount) })),
        availableBefore: before?.available ?? null,
        after: { ...twin.margin.account(account.id)!, priceStoppedAt: stops.length === 0 ? null : Math.min(...stops) },
      }
    } finally {
      twin.dispose()
    }
  }


  return {
    rulesOf,
    hasMargin,
    specKnown,
    fundsKnown,
    settingOf,
    spotHolding,
    marginInput,
    increases,
    paperCashBlock,
    paperAvailable,
    marginBlock,
    marginDeferred,
    marginBlockFor,
    roundLiquidation,
    marginViewOf,
    changeMargin,
    setLeverage,
    setMarginMode,
    marginExposure,
    positions,
    marginSetting,
    heldRefs,
    marginAccount,
    watchMargin,
    marginEstimate,
  }
}

/** Public contract returned by createMarginService. */
export type MarginService = ReturnType<typeof createMarginService>

