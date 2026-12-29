// SPDX-License-Identifier: AGPL-3.0-only
import { limitPrices, rulesFor } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'
import {
  tickPlaces,
  canon,
  D,
  dec,
  ZERO,
  type Dec,
  pnlCurrency,
  accountCode,
  bookLeaves,
  isNotional,
  marketValue,
  type BookInput,
  type BookLeaf,
  type InstrumentSpec,
  type Money,
  type Side,
  floorLot,
  liveSellBalance,
} from '@katanaview/ledger'
import type { TargetPortfolio } from '../kit/order/targets'
import { splitLots } from './split-lots'
import { buildBook } from '../ledger-tables/position-book'

// 再平衡台（RebalanceDesk，#337）的纯逻辑：目标组合 vs 当前组合，差多少、怎么下。
// 规格读自 KATANAview 设计系统 components/RebalanceDesk/README.md 与 preview.html、product.md §3 §11（2026-10-16）。
// 五个数同时算：Actual · In-flight · Projected（= Actual + In-flight）· Target · New Delta（= Target − Projected）。
// 已有在途订单不重复生成交易；新增量只算 New Delta。反例（RQAlpha 的 order_target_percent 只拿 总价值 × 比例 − 持仓市值，不看在途委托，
// 2026-10-16 读自其源码）正是这里要避免的重复下单。
// 当前组合、在途、可卖都来自仓位簿的同一个聚合器（buildBook / bookLeaves），这里不再聚合一遍。
// 整手、涨跌停、费率是注入口（TradeRules），可卖用 BookInput.sellable，跟仓位簿同一个：面板不认市场（决策记录 0019）。
// 整手先取品种的交易规则（市场包 rulesFor，#461），品种没有规则再取台账品种规格的 qtyStep；
// 涨跌停价用市场包 limitPrices 按行情带的交易所口径昨收（Quote24h.prevClose，#454）算，没有昨收就是 null；
// 费率没有来源，返回 null，界面写「未接入」，不编数（决策记录 0005）。
//
// 漂移 = Projected 权重 − 目标权重（正为超配）。设计卡 preview.html 的「漂移」列用的是当前权重；这里有意改用 Projected：
// 否则在途单已经补上缺口的行会亮 amber 却没有交易，跟「已有在途订单不重复生成交易」矛盾（主会话 2026-10-16 在 #337 确认）。

export type TradeRules = {
  /** 有交易所规则时，申报量从 min 起按 step 递增。只有台账规格时只知道步长。 */
  lot: (instrument: string) => { step: string; min?: string } | null
  /** 涨停价、跌停价；没有涨跌停规则返回 null。 */
  priceLimit: (instrument: string) => { up: string; down: string } | null
  /** 一笔交易的费用估计；没有费率表返回 null（不编）。 */
  fee: (trade: { instrument: string; side: Side; qty: string; price: string }) => Money | null
}

/**
 * 整手：取品种的起始数量和递增单位（主板 100 股，科创板 200 股起、1 股递增），
 * 没有规则时取台账品种规格的数量步长（> 0 才算数）。instrumentOf 从品种目录取品种，time 是取规则的时刻。
 * 涨跌停价：品种有交易规则且有涨跌幅、prevClose 给得出昨收时按 limitPrices 算（四舍五入到最小变动价位），否则 null。
 */
export function tradeRules(
  specs: ReadonlyMap<string, InstrumentSpec>,
  instrumentOf: (ref: string) => Instrument | undefined,
  time: number,
  prevClose: (instrument: string) => number | undefined = () => undefined,
): TradeRules {
  return {
    lot: (instrument) => {
      const found = instrumentOf(instrument)
      const rules = found ? rulesFor(found, time) : null
      if (rules) return { min: String(rules.lot.min), step: String(rules.lot.step) }
      const step = specs.get(instrument)?.qtyStep
      return step !== undefined && dec(step).gt(0) ? { step } : null
    },
    priceLimit: (instrument) => {
      const found = instrumentOf(instrument)
      const rules = found ? rulesFor(found, time) : null
      const close = prevClose(instrument)
      if (!found || !rules || close === undefined) return null
      const limits = limitPrices(rules, close, rules.tickSize ?? found.tickSize)
      return limits && { up: String(limits.up), down: String(limits.down) }
    },
    fee: () => null,
  }
}

/**
 * 品种目录里的品种，补成台账规格的样子：目标里还没持有过的新品种台账里没有规格（成交才会写规格），但目录知道它是现货还是合约。
 * 现货按 spot（资产类别是股票按 stock），永续按 linear、交割合约按 future（名义，再平衡台不参与），期权不认。
 * 乘数 1、数量步长 0（目录不给整手，不猜）。
 */
export function specFromDirectory(instrument: Instrument): InstrumentSpec | null {
  const kind: InstrumentSpec['kind'] | null =
    instrument.product === 'spot'
      ? instrument.category === 'stocks'
        ? 'stock'
        : 'spot'
      : instrument.product === 'perp'
        ? 'linear'
        : instrument.product === 'future'
          ? 'future'
          : null
  if (kind === null) return null
  return {
    ref: instrument.ref,
    kind,
    base: instrument.base,
    quote: instrument.quote,
    tickSize: String(instrument.tickSize),
    contractSize: '1',
    qtyStep: instrument.qtyStep ? canon(dec(String(instrument.qtyStep))) : '0',
    allowShort: kind !== 'spot' && kind !== 'stock',
    rev: 0,
    deletedAt: null,
  }
}

/** 数量没有步长时，取整到这么多位小数（向零）。 */
const PLACES = 8
const ONE = dec('1')

export type RowState =
  /** 能算：有品种规格、有行情、是现货 / 股票、币种对得上、没有空头。 */
  | 'ok'
  | 'noSpec'
  | 'noQuote'
  /** 期货、永续的市值是名义值，不按权重再平衡。 */
  | 'notional'
  | 'short'
  | 'otherCurrency'

export type TradeAllocation = {
  accountId: string
  code: string
  name: string
  qty: string
  /** 卖出：这个账户的可卖量（扣掉它已挂的在途卖单）；买入是 null。 */
  avail: string | null
}

export type RebalanceTrade = {
  side: Side
  /** 取整、受可卖限制之后的数量（十进制字符串，> 0）。 */
  qty: string
  /** 参考价（现价）：不是限价委托，价格类型留给篓子单。 */
  price: string
  value: string
  /** 按数量步长取整过（步长知道，且 |New Delta| 不是整手的倍数）。 */
  rounded: boolean
  lot: string | null
  /** 被可卖量限住了。 */
  capped: boolean
  /** 涨停价买 / 跌停价卖：可能不成。 */
  limit: 'up' | 'down' | null
  /** 涨停价、跌停价（有昨收与涨跌幅规则才有）。 */
  limits: { up: string; down: string } | null
  allocations: TradeAllocation[]
  /** 没分到账户的数量（多账户、没人持有的新建仓：待选账户）。 */
  unallocated: string
  fee: Money | null
}

/** 没出交易的原因（有 New Delta 但没生成交易）。 */
export type NoTrade = 'within' | 'lessThanLot' | 'noAvail' | 'noBase'

export type RebalanceRow = {
  instrument: string
  state: RowState
  inTarget: boolean
  price: string | null
  pricePlaces: number | null
  /** 数量写几位小数：数量步长的位数；不知道步长是 null（写最多 8 位）。 */
  qtyPlaces: number | null
  actual: string
  /** 可卖量（仓位簿口径）。 */
  avail: string
  inflight: string
  flightOrders: number
  projected: string
  /** 目标项填的原值（权重模式是百分数，数量模式是数量）；没设目标是 null。 */
  targetItem: string | null
  /** 这一项锁住了：拖别的行改权重时它不动，它自己也拖不动。 */
  locked: boolean
  /** 目标数量；没设目标、没有基数（权重模式没有持仓市值）、算不出是 null。 */
  target: string | null
  /** 小数（0.18 = 18%）。 */
  actualWeight: number | null
  projectedWeight: number | null
  targetWeight: number | null
  /** Projected 权重 − 目标权重。 */
  drift: number | null
  /** |drift| 在阈值内。 */
  within: boolean
  /** New Delta = Target − Projected（数量，有符号）。 */
  delta: string | null
  trade: RebalanceTrade | null
  noTrade: NoTrade | null
  /** 整行没有合规子单时，在行上保留无法分配的目标量。 */
  unallocated?: string
  /** 交易之后（Projected + 交易）的权重与对目标的剩余漂移。 */
  afterWeight: number | null
  afterDrift: number | null
}

export type RebalanceSummary = {
  currency: string
  /** 基数：范围内带行情的现货 / 股票持仓市值之和（十进制字符串）；没有是 null。 */
  base: string | null
  /** 权重模式：目标现金 = 100% − 合计目标（小数）；数量模式是 null。 */
  cashTarget: number | null
  trades: number
  /** 交易涉及的账户数（分到的）。 */
  accounts: number
  /** 买卖成交额合计 ÷ 基数。 */
  turnover: number | null
  /** 费用估计；任何一笔没有费率就是 null。 */
  fee: Money | null
  feeKnown: boolean
  /** 再平衡后（Projected + 交易）对目标的最大剩余漂移（绝对值）。 */
  maxDriftAfter: number | null
  /** 阈值内（不交易）的行数。 */
  withinCount: number
  /** 算不了的行（没规格、没行情、名义、空头、币种不同）。 */
  skipped: number
  /** 持有但没设目标的行（不动它们）。 */
  untargeted: number
  /** 有交易但没分到账户的数量之和不为 0 的行数。 */
  unallocatedRows: number
}

export type Rebalance = { rows: RebalanceRow[]; summary: RebalanceSummary }

export type RebalanceInput = {
  book: BookInput
  target: TargetPortfolio
  rules: TradeRules
  /** 漂移阈值，百分点（1.5 = ±1.5%）。 */
  threshold: number
}

const placesOf = (lot: string | null): number | null => (lot === null ? null : (dec(lot).decimalPlaces() ?? 0))
const stepOf = (lot: string | null): Dec => (lot === null ? new D(10).pow(-PLACES) : dec(lot))
const ratio = (part: Dec, whole: Dec): number => part.div(whole).toNumber()

/**
 * 按权重分给各账户，每张单都要满足起始数量、递增步长和账户的可卖上限。
 * 剩下的（上限不够）返回。纯函数，顺序稳定。
 */
export function splitQty(
  total: Dec,
  weights: readonly Dec[],
  caps: readonly (Dec | null)[],
  step: Dec,
  min?: Dec,
  holdings?: readonly Dec[],
): { shares: Dec[]; rest: Dec } {
  if (min) return splitLots(total, weights, step.toNumber(), min.toNumber(), holdings)
  const sum = weights.reduce((acc, weight) => acc.plus(weight), ZERO)
  if (sum.lte(0) || total.lte(0)) return { shares: weights.map(() => ZERO), rest: total }
  const allowed = (want: Dec, index: number) => {
    const cap = caps[index]
    return floorLot(cap !== null && want.gt(cap) ? cap : want, step)
  }
  const shares = weights.map((weight, index) => allowed(total.times(weight).div(sum), index))
  let rest = total.minus(shares.reduce((acc, share) => acc.plus(share), ZERO))
  const order = weights.map((_, index) => index).sort((a, b) => weights[b].comparedTo(weights[a]) || a - b)
  // 先按权重顺序各补一个单位，再把剩余量给能接下的账户。
  for (const index of order) {
    if (rest.lt(step)) break
    const share = allowed(shares[index].plus(step), index)
    rest = rest.minus(share.minus(shares[index]))
    shares[index] = share
  }
  for (const index of order) {
    if (rest.isZero()) break
    const want = shares[index].plus(rest)
    const cap = caps[index]
    // 只有步长、没有交易所规则时，清仓保留台账里的零头。
    const share = cap !== null && want.gt(cap) ? cap : want
    rest = want.minus(share)
    shares[index] = share
  }
  return { shares, rest }
}

export function buildRebalance({ book, target, rules, threshold }: RebalanceInput): Rebalance {
  const scope = new Set(target.accountIds)
  const scoped: BookInput = {
    ...book,
    positions: book.positions.filter((position) => scope.has(position.accountId)),
    liveOrders: book.liveOrders.filter((order) => scope.has(order.accountId)),
  }
  // 同一个聚合器：品种视角的分组行给 Actual / 可卖 / In-flight / 现价，叶行给账户明细（账户分配用）
  const groups = new Map(buildBook(scoped, 'symbol').groups.map((group) => [group.row.instrument!, group.row]))
  const leaves = new Map<string, BookLeaf[]>()
  for (const leaf of bookLeaves(scoped)) leaves.set(leaf.instrument, [...(leaves.get(leaf.instrument) ?? []), leaf])

  const targetItems = new Map(target.items.map((item) => [item.instrument, item]))
  const instruments = [...new Set([...target.items.map((item) => item.instrument), ...groups.keys()])]
  const limit = dec(String(threshold)).div(100)

  // 第一遍：每个品种能不能算、现在多少、值多少钱
  type Draft = {
    instrument: string
    spec: InstrumentSpec | undefined
    state: RowState
    price: string | null
    pricePlaces: number | null
    qtyPlaces: number | null
    actual: Dec
    avail: Dec
    inflight: Dec
    flightOrders: number
    mv: (qty: Dec) => Dec | null
  }
  const drafts = instruments.map((instrument): Draft => {
    const row = groups.get(instrument)
    const spec = book.specs.get(instrument)
    const price = row?.last ?? book.prices.get(instrument) ?? null
    const actual = dec(row?.qty ?? '0')
    const inflight = dec(row?.inflight ?? '0')
    let state: RowState = 'ok'
    if (!spec) state = 'noSpec'
    else if (pnlCurrency(spec) !== target.currency) state = 'otherCurrency'
    else if (isNotional(spec)) state = 'notional'
    else if (actual.lt(0) || actual.plus(inflight).lt(0)) state = 'short'
    else if (price === null) state = 'noQuote'
    const mv = (qty: Dec): Dec | null => {
      if (!spec || price === null) return null
      const value = marketValue(qty, price, spec)
      return value === null ? null : dec(value)
    }
    return {
      instrument,
      spec,
      state,
      price,
      pricePlaces: row?.pricePlaces ?? book.pricePlaces?.(instrument) ?? tickPlaces(spec),
      qtyPlaces: placesOf(rules.lot(instrument)?.step ?? null),
      actual,
      avail: dec(row?.avail ?? '0'),
      inflight,
      flightOrders: row?.flightOrders ?? 0,
      mv,
    }
  })

  // 基数：能算的行的 Actual 市值之和（跟仓位簿权重的分母同口径，只是不含名义行，它们不参与）
  let base = ZERO
  for (const draft of drafts)
    if (draft.state === 'ok' && draft.actual.gt(0)) base = base.plus(draft.mv(draft.actual) ?? ZERO)
  const hasBase = base.gt(0)

  const accountsById = new Map(
    book.accounts.map((account, index) => [account.id, { account, code: accountCode(index) }]),
  )

  const rows = drafts.map((draft): RebalanceRow => {
    const { instrument, spec, state, price } = draft
    const item = targetItems.get(instrument)
    const projected = draft.actual.plus(draft.inflight)
    const weightOf = (qty: Dec): number | null => {
      if (!hasBase) return null
      const value = draft.mv(qty)
      return value === null ? null : ratio(value, base)
    }
    const empty = {
      instrument,
      state,
      inTarget: item !== undefined,
      price,
      pricePlaces: draft.pricePlaces,
      qtyPlaces: draft.qtyPlaces,
      actual: canon(draft.actual),
      avail: canon(draft.avail),
      inflight: canon(draft.inflight),
      flightOrders: draft.flightOrders,
      projected: canon(projected),
      targetItem: item?.value ?? null,
      locked: item?.locked === true,
      target: null,
      actualWeight: null,
      projectedWeight: null,
      targetWeight: null,
      drift: null,
      within: false,
      delta: null,
      trade: null,
      noTrade: null,
      afterWeight: null,
      afterDrift: null,
    } satisfies RebalanceRow
    if (state !== 'ok' || !spec || price === null) return empty

    const size = dec(spec.contractSize).times(dec(price))
    const actualWeight = weightOf(draft.actual)
    const projectedWeight = weightOf(projected)
    // 目标数量：数量模式就是填的数；权重模式 = 目标权重 × 基数 ÷ (现价 × 合约乘数)，没有基数就没有目标数量
    let targetQty: Dec | null = null
    let targetWeight: number | null = null
    if (item) {
      if (target.mode === 'qty') {
        targetQty = dec(item.value)
        targetWeight = weightOf(targetQty)
      } else {
        targetWeight = dec(item.value).div(100).toNumber()
        if (hasBase) targetQty = dec(item.value).div(100).times(base).div(size)
      }
    }
    if (item === undefined || targetQty === null)
      return {
        ...empty,
        actualWeight,
        projectedWeight,
        targetWeight,
        noTrade: item !== undefined && !hasBase ? 'noBase' : null,
      }

    const delta = targetQty.minus(projected)
    const drift = projectedWeight === null || targetWeight === null ? null : projectedWeight - targetWeight
    const within = drift !== null && Math.abs(drift) <= limit.toNumber() + 1e-12
    const base0 = {
      ...empty,
      actualWeight,
      projectedWeight,
      targetWeight,
      target: canon(targetQty.decimalPlaces(PLACES + 4, D.ROUND_HALF_EVEN)),
      drift,
      within,
      delta: canon(delta.decimalPlaces(PLACES + 4, D.ROUND_HALF_EVEN)),
      afterWeight: projectedWeight,
      afterDrift: drift,
    }
    if (delta.isZero()) return base0
    if (within) return { ...base0, noTrade: 'within' }

    const side: Side = delta.gt(0) ? 'buy' : 'sell'
    const rule = rules.lot(instrument)
    const lot = rule?.step ?? null
    const min = rule?.min ? dec(rule.min) : undefined
    const step = stepOf(lot)
    const exit = side === 'sell' && targetQty.isZero()
    const raw = delta.abs()
    // 零股能否一次卖完要看每个账户的持仓，不能只看合计可卖量。
    const splitSell = side === 'sell' && min !== undefined
    let qty = exit || splitSell ? raw : floorLot(raw, step, min)
    // 卖出不超可卖量；已挂的在途卖单已经占了一部分
    let capped = false
    if (side === 'sell') {
      const room = D.maximum(draft.avail.plus(D.minimum(draft.inflight, ZERO)), ZERO)
      if (qty.gt(room)) {
        qty = exit || splitSell ? room : floorLot(room, step, min)
        capped = true
      }
    }
    if (qty.lte(0))
      return {
        ...base0,
        ...(min ? { unallocated: canon(raw) } : {}),
        noTrade: capped ? 'noAvail' : 'lessThanLot',
      }

    // 按现有持仓分账户：卖按各账户可卖量，买按各账户持仓；范围里只有一个账户时全给它，多账户没人持有的新建仓待选
    const mine = leaves.get(instrument) ?? []
    const byAccount = new Map<string, { held: Dec; room: Dec }>()
    for (const leaf of mine) {
      const entry = byAccount.get(leaf.account.id) ?? { held: ZERO, room: ZERO }
      const held = dec(leaf.qty).abs()
      const balance = splitSell
        ? liveSellBalance(held, scoped.reservationOrders ?? scoped.liveOrders, leaf.account.id, instrument)
        : held
      const room = splitSell
        ? dec(leaf.avail).minus(held.minus(balance))
        : dec(leaf.avail).plus(D.minimum(dec(leaf.inflight), ZERO))
      byAccount.set(leaf.account.id, {
        held: entry.held.plus(balance),
        room: entry.room.plus(D.maximum(room, ZERO)),
      })
    }
    let ids = [...byAccount.keys()]
    if (side === 'buy' && ids.every((id) => byAccount.get(id)!.held.isZero()) && target.accountIds.length === 1) {
      ids = [target.accountIds[0]]
      byAccount.set(ids[0], { held: ONE, room: ZERO })
    }
    const weights = ids.map((id) => (side === 'sell' ? byAccount.get(id)!.room : byAccount.get(id)!.held))
    const caps = ids.map((id) => (side === 'sell' ? byAccount.get(id)!.room : null))
    const holdings = splitSell ? ids.map((id) => byAccount.get(id)!.held) : undefined
    const split = splitQty(qty, weights, caps, step, min, holdings)
    if (splitSell) {
      qty = qty.minus(split.rest)
      if (qty.isZero()) return { ...base0, unallocated: canon(raw), noTrade: capped ? 'noAvail' : 'lessThanLot' }
    }
    const rounded = lot !== null && !capped && qty.lt(raw)
    const allocations = ids.flatMap((id, index): TradeAllocation[] => {
      const known = accountsById.get(id)
      return split.shares[index].gt(0) && known
        ? [
            {
              accountId: id,
              code: known.code,
              name: known.account.name,
              qty: canon(split.shares[index]),
              avail: side === 'sell' ? canon(byAccount.get(id)!.room) : null,
            },
          ]
        : []
    })
    const rest = min ? raw.minus(qty).plus(splitSell ? ZERO : split.rest) : split.rest

    const priceLimit = rules.priceLimit(instrument)
    const limitHit: 'up' | 'down' | null =
      priceLimit === null
        ? null
        : side === 'buy' && dec(price).gte(dec(priceLimit.up))
          ? 'up'
          : side === 'sell' && dec(price).lte(dec(priceLimit.down))
            ? 'down'
            : null
    const fee = rules.fee({ instrument, side, qty: canon(qty), price })
    const signed = side === 'buy' ? qty : qty.negated()
    const afterWeight = weightOf(projected.plus(signed))
    return {
      ...base0,
      trade: {
        side,
        qty: canon(qty),
        price,
        value: canon(qty.times(size)),
        rounded,
        lot,
        capped,
        limit: limitHit,
        limits: priceLimit,
        allocations,
        unallocated: canon(rest),
        fee,
      },
      afterWeight,
      afterDrift: afterWeight === null || targetWeight === null ? null : afterWeight - targetWeight,
    }
  })

  const traded = rows.filter((row) => row.trade !== null)
  const fees = traded.map((row) => row.trade!.fee)
  const feeKnown = traded.length > 0 && fees.every((fee) => fee !== null)
  let feeTotal: Money | null = null
  if (feeKnown) {
    const currencies = new Set(fees.map((fee) => fee!.currency))
    if (currencies.size === 1)
      feeTotal = {
        currency: [...currencies][0],
        amount: canon(fees.reduce((acc, fee) => acc.plus(dec(fee!.amount)), ZERO)),
      }
  }
  const afterDrifts = rows.flatMap((row) => (row.afterDrift === null ? [] : [Math.abs(row.afterDrift)]))
  const weightsMode = target.mode === 'weights'
  const valueTraded = traded.reduce((acc, row) => acc.plus(dec(row.trade!.value)), ZERO)
  return {
    rows,
    summary: {
      currency: target.currency,
      base: hasBase ? canon(base) : null,
      cashTarget: weightsMode
        ? 1 -
          target.items
            .reduce((acc, item) => acc.plus(dec(item.value)), ZERO)
            .div(100)
            .toNumber()
        : null,
      trades: traded.length,
      accounts: new Set(traded.flatMap((row) => row.trade!.allocations.map((entry) => entry.accountId))).size,
      turnover: hasBase ? ratio(valueTraded, base) : null,
      fee: feeTotal,
      feeKnown,
      maxDriftAfter: afterDrifts.length > 0 ? Math.max(...afterDrifts) : null,
      withinCount: rows.filter((row) => row.within && row.inTarget).length,
      skipped: rows.filter((row) => row.state !== 'ok').length,
      untargeted: rows.filter((row) => row.state === 'ok' && !row.inTarget && dec(row.actual).gt(0)).length,
      unallocatedRows: rows.filter((row) => dec(row.trade?.unallocated ?? row.unallocated ?? '0').gt(0)).length,
    },
  }
}
