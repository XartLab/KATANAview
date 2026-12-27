// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO, type Dec } from './num.ts'
import {
  pairFills,
  pnlCurrency,
  prepare,
  takeShare,
  type FeeBag,
  type FillIn,
  type Leg,
  type SpecIn,
} from './pairing.ts'
import type { CostMethod, Fee, Money, Side, TradePricing } from './types.ts'

// 「一笔交易」（#390，决策记录 0027）：一个账户 × 品种（× 对冲账户的一条腿）的成交序列里，从空仓开始、回到空仓结束的一个来回。
// 纯函数，字符串进、字符串出，不落盘（同 pairing.ts）：复盘笔记、错误类型是另外存的记录，按这里的 id 关联。
//
// 分笔规则（我们自定的；参照 2026-10-18 读到的几家，只参考规则，没有抄代码）：
// - 数量从 0 变成非 0 开一笔，加仓、减仓都留在这一笔里，回到 0 关掉。TradesViz 默认也是「平仓到空仓」就切一笔，
//   中途加减仓不切（https://www.tradesviz.com/blog/import-settings-guide/，2026-10-18 读）。
// - 一笔成交跨过零点（反手）拆成两笔：平掉旧仓的那一段属于旧的一笔，剩下的那一段开新的一笔，手续费按数量比例分，
//   尾差归后一段（同 pairing.ts 的 takeShare，一分不差）。Tradervue 的帮助页写「换边（多变空）就开新的一笔」
//   （https://help.tradervue.com/article/3480-split-merge-trades，2026-10-18 读），但没写一次成交同时平旧仓又开新仓怎么算：待核对。
//   TradesViz 的页面同样没写反手成交怎么分（待核对）。拆成两段是 0014 配对已有的规则，这里和它保持一致。
// - 还没回到空仓的是「进行中」的一笔（status: 'open'）：已实现盈亏只含已经平掉的部分。
// - 平的比持仓多、又不能反手开仓（现货、对冲的一条腿）时，多出的部分缺开仓数据：这笔照常关掉，标 missingOpen（同日志，
//   统计时由调用方决定排不排除）；空仓时来的平仓（没有持仓可平）不属于任何一笔。
// - 现货买入的手续费扣币，卖完常留下不足一个数量步长的零头，交易所下不了这么小的单：剩下的小于 dustBelow 就算平完，
//   下一次买入另起一笔。零头记在留下它的那一笔上（residue）；以后随别的卖单一起卖掉了，按它原来的买价算进卖掉它的那一笔（carriedIn）。
// - 盈亏、手续费不另算：把这一笔自己的成交段交给 pairFills 配对，用的就是整组配对的同一套代码；
//   每一笔的盈亏、手续费加起来等于整组配对的结果（trips.test.ts 对拍）。
// - 分笔只看成交的数量，不看记账方法（FIFO / 均价）：均价法的账户分出来的笔和 FIFO 一样。

/** 成交，加上交易所成交号（算 id 用）、成交价的来历（认强平用）。 */
export type TripFill = FillIn & { execId?: string | null; pricing?: TradePricing | null }

/** 这一笔里的一步：一次开仓 / 加仓（open），或一次减仓 / 平仓（close）。反手的成交在两笔里各出现一步，数量是各自那一段。 */
export type TripStep = {
  fillId: string
  time: number
  effect: 'open' | 'close'
  /** 这一步的数量（绝对值）。 */
  qty: string
  price: string
  /** 这一步之后这一笔的持仓量（绝对值），平完是 "0"。 */
  qtyAfter: string
  /** 这笔成交是反手、只有一段算在这一笔里：整笔成交多大，和这一段分到的手续费。不是反手的没有。 */
  part?: { fillQty: string; fees: Fee[] }
  /** 这一步卖出里含以前几笔留下的零头：各多少、当初什么价买的。没有零头的没有。 */
  carried?: CarriedLot[]
}

export type CarriedLot = { qty: string; price: string }

export type TripFlag =
  /** 平的比持仓多、多出的部分没有开仓数据（不配对、不算盈亏）。 */
  | 'missingOpen'
  /** 这一笔从期初持仓（kind: 'opening'）开始，开仓价是对账单给的，不是真实成交。 */
  | 'fromOpening'
  /** 这一笔是反手开出来的：它的开仓成交同时平了上一笔。 */
  | 'reversedIn'
  /** 这一笔是被反手平掉的：它的平仓成交同时开了下一笔。 */
  | 'reversedOut'
  /** 这一笔（或它的一部分）是被本机模拟盘强平掉的。 */
  | 'liquidated'

export type Trip = {
  /**
   * 稳定的 id：`账户|品种|腿|开仓的第一笔成交`，成交那段有交易所成交号就写 `x:成交号`，没有写 `t:台账成交 id`。
   * 复盘记录（TripReview）的 id 就是它。为什么这样派生，见决策记录 0027。
   */
  id: string
  accountId: string
  instrument: string
  leg: Leg
  direction: 'long' | 'short'
  status: 'open' | 'closed'
  openTime: number
  /** 回到空仓的那一刻；进行中的是 null。 */
  closeTime: number | null
  /** 持仓时长（毫秒）；进行中的是 null。 */
  holdMs: number | null
  /** 这一笔里持仓量（绝对值）的最大值。 */
  maxQty: string
  /** 全部开仓 / 加仓的加权均价。 */
  avgEntry: string
  /** 全部减仓 / 平仓的加权均价；还没平过是 null。 */
  avgExit: string | null
  /** 本笔涉及的成交 id（按出现的先后，不重复）。 */
  fillIds: string[]
  steps: TripStep[]
  /** 已实现的毛盈亏（进行中的只含已平的部分），币种见 pnlCurrency。 */
  pnl: string
  pnlCurrency: string
  /** 这一笔全部成交产生的手续费，按币种（含进行中还没平的那部分的）。 */
  fees: Money[]
  /** fees 里已平部分分摊到的（开仓的按平掉的数量分）：平完的和 fees 一样，进行中的只有一部分。 */
  closedFees: Money[]
  /** 现货平完后还留着的零头（基础币，不足一个数量步长，卖不掉）；没有是 "0"。 */
  residue: string
  /** 这一笔卖出里含以前几笔留下的零头多少（基础币）；没有是 "0"。 */
  carriedIn: string
  /**
   * 净盈亏 = 毛盈亏 − 同币种的手续费（同 journal-stats 的 resultOf；别的币种的手续费单列，不折算）。
   * 进行中的只扣已平部分分摊的（closedFees），跟毛盈亏是同一段。
   */
  net: string
  /**
   * 成交额：本笔每一步的 数量 × 合约乘数 × 价格 加起来（开仓价、平仓价各算一次，同日志行的口径），币种是品种的计价币。
   * 统计页按品种看资金分布时用（统计按一笔算，#579）。
   */
  notional: string
  notionalCurrency: string
  flags: TripFlag[]
}

export type TripScope = { accountId: string; instrument: string }

const bySequence = (a: FillIn, b: FillIn) =>
  a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** 补入的零头的序号往前挪多少：比一笔里的成交数大就行。 */
const DUST_SEQ_OFFSET = 1_000_000_000

const feesOf = (bag: FeeBag): Fee[] =>
  [...bag]
    .filter(([, amount]) => !amount.isZero())
    .map(([currency, amount]) => ({ kind: 'commission' as const, amount: canon(amount), currency }))

export const tripIdOf = (scope: TripScope, leg: Leg, first: Pick<TripFill, 'id' | 'execId'>): string =>
  `${scope.accountId}|${scope.instrument}|${leg}|${first.execId ? `x:${first.execId}` : `t:${first.id}`}`

type Building = {
  direction: 1 | -1
  first: TripFill
  pieces: FillIn[]
  steps: TripStep[]
  fillIds: string[]
  position: Dec
  maxQty: Dec
  flags: Set<TripFlag>
  residue: Dec
  carriedIn: Dec
  closeTime: number | null
}

/** 一腿上的分笔。fills 不用排好序（内部按 time、seq、id 排）；结果按开仓时间排。 */
export function buildTrips(
  fills: readonly TripFill[],
  spec: SpecIn,
  scope: TripScope,
  method: CostMethod = 'fifo',
  leg: Leg = 'net',
): Trip[] {
  const done: Building[] = []
  let current: Building | null = null
  // 各笔留下、还没卖掉的零头：谁留的、多少、什么价买的
  const dust: { owner: Building; qty: Dec; price: string }[] = []
  const floor = spec.kind === 'spot' ? dec(spec.dustBelow ?? '0') : ZERO

  /** trip 要多卖 wanted：从零头里按先后拿，按原来的买价垫成它的开仓；返回垫了哪些。零头本来就是它自己留的不用垫。 */
  const useDust = (trip: Building, wanted: Dec): CarriedLot[] => {
    let got = ZERO
    const carried: CarriedLot[] = []
    while (dust.length > 0 && got.lt(wanted)) {
      const lot = dust[0]!
      const part = wanted.minus(got).lt(lot.qty) ? wanted.minus(got) : lot.qty
      if (lot.owner !== trip) {
        trip.pieces.push({
          id: `${lot.owner.first.id}:dust`,
          kind: 'opening',
          side: 'buy',
          qty: canon(part),
          price: lot.price,
          time: trip.first.time,
          // 零头都比本笔的开仓买得早：序号排在 first 前面，先垫的在前，不靠成交 id 分先后
          seq: trip.first.seq - DUST_SEQ_OFFSET + trip.pieces.length,
          fees: [],
        })
        trip.carriedIn = trip.carriedIn.plus(part)
        carried.push({ qty: canon(part), price: lot.price })
      }
      lot.owner.residue = lot.owner.residue.minus(part)
      lot.qty = lot.qty.minus(part)
      if (lot.qty.isZero()) dust.shift()
      got = got.plus(part)
    }
    trip.position = trip.position.plus(got)
    return carried
  }

  const canOpen = (side: Side): boolean =>
    leg === 'long' ? side === 'buy' : leg === 'short' ? side === 'sell' : side === 'buy' || spec.allowShort

  const start = (raw: TripFill, direction: 1 | -1, flags: TripFlag[] = []): Building => ({
    direction,
    first: raw,
    pieces: [],
    steps: [],
    fillIds: [],
    position: ZERO,
    maxQty: ZERO,
    flags: new Set(flags),
    residue: ZERO,
    carriedIn: ZERO,
    closeTime: null,
  })

  const take = (
    trip: Building,
    raw: TripFill,
    effect: 'open' | 'close',
    qty: Dec,
    price: Dec,
    piece: { qty: Dec; bag: FeeBag },
    extra: { part?: { fillQty: string }; carried?: CarriedLot[] } = {},
  ) => {
    const fees = feesOf(piece.bag)
    trip.pieces.push({
      id: raw.id,
      kind: raw.kind,
      side: raw.side,
      qty: canon(piece.qty),
      price: raw.price,
      time: raw.time,
      seq: raw.seq,
      fees,
    })
    trip.position = effect === 'open' ? trip.position.plus(qty) : trip.position.minus(qty)
    if (trip.position.gt(trip.maxQty)) trip.maxQty = trip.position
    if (effect === 'close' && raw.pricing?.basis === 'liquidation') trip.flags.add('liquidated')
    if (!trip.fillIds.includes(raw.id)) trip.fillIds.push(raw.id)
    trip.steps.push({
      fillId: raw.id,
      time: raw.time,
      effect,
      qty: canon(qty),
      price: canon(price),
      qtyAfter: canon(trip.position),
      ...(extra.part ? { part: { ...extra.part, fees } } : {}),
      ...(extra.carried?.length ? { carried: extra.carried } : {}),
    })
  }

  for (const raw of [...fills].sort(bySequence)) {
    const { price, bag, qty } = prepare(raw, spec)
    const direction: 1 | -1 = raw.side === 'buy' ? 1 : -1
    const opening = current ? (leg === 'net' ? direction === current.direction : canOpen(raw.side)) : canOpen(raw.side)

    if (opening) {
      if (!current) current = start(raw, direction, raw.kind === 'opening' ? ['fromOpening'] : [])
      take(current, raw, 'open', qty, price, { qty, bag })
      continue
    }
    if (!current) {
      // 空仓时来的平仓：卖的是以前留下的零头就补到最后那一笔里；别的没有持仓可平，不属于任何一笔
      const last = done.at(-1)
      const left = dust.reduce((sum, lot) => sum.plus(lot.qty), ZERO)
      if (last && qty.lte(left)) {
        const carried = useDust(last, qty)
        take(last, raw, 'close', qty, price, { qty, bag }, { carried })
      }
      continue
    }

    const carried = qty.gt(current.position) && dust.length > 0 ? useDust(current, qty.minus(current.position)) : []
    const closed = qty.lt(current.position) ? qty : current.position
    const excess = qty.minus(closed)
    if (excess.gt(0) && leg === 'net' && canOpen(raw.side)) {
      // 反手：平掉的那一段留在旧的一笔，剩下的开新的一笔
      const closing = takeShare(bag, closed, qty)
      take(current, raw, 'close', closed, price, { qty: closed, bag: closing }, { part: { fillQty: raw.qty }, carried })
      current.flags.add('reversedOut')
      current.closeTime = raw.time
      done.push(current)
      current = start(raw, direction, ['reversedIn'])
      take(current, raw, 'open', excess, price, { qty: excess, bag }, { part: { fillQty: raw.qty } })
      continue
    }
    if (excess.gt(0)) {
      // 多出的部分没有开仓数据：整笔成交交给配对，它会把多出的标成缺开仓数据
      current.flags.add('missingOpen')
      take(current, raw, 'close', closed, price, { qty, bag }, { carried })
    } else {
      take(current, raw, 'close', closed, price, { qty: closed, bag }, { carried })
    }
    if (current.position.lt(floor) || current.position.isZero()) {
      if (current.position.gt(0)) {
        const { avgPrice } = pairFills(current.pieces, spec, method, leg).position
        current.residue = current.position
        dust.push({ owner: current, qty: current.position, price: avgPrice ?? canon(price) })
        current.position = ZERO
      }
      current.closeTime = raw.time
      done.push(current)
      current = null
    }
  }
  if (current) done.push(current)

  return done.map((trip) => finish(trip, spec, scope, method, leg))
}

const sumMoney = (list: readonly Money[]): Money[] => {
  const bag: FeeBag = new Map()
  for (const { currency, amount } of list) bag.set(currency, (bag.get(currency) ?? ZERO).plus(dec(amount)))
  return [...bag].map(([currency, amount]) => ({ currency, amount: canon(amount) }))
}

function finish(trip: Building, spec: SpecIn, scope: TripScope, method: CostMethod, leg: Leg): Trip {
  const paired = pairFills(trip.pieces, spec, method, leg)
  const currency = pnlCurrency(spec)
  const pnl = dec(paired.realizedPnl.find((money) => money.currency === currency)?.amount ?? '0')
  const closed = trip.closeTime !== null
  const closedFees = closed ? paired.fees : sumMoney(paired.matches.flatMap((match) => match.fees))
  const feeInPnlCurrency = closedFees.reduce(
    (sum, fee) => (fee.currency === currency ? sum.plus(dec(fee.amount)) : sum),
    ZERO,
  )

  let entryQty = ZERO
  let entryCost = ZERO
  let exitQty = ZERO
  let exitCost = ZERO
  let notional = ZERO
  for (const step of trip.steps) {
    const q = dec(step.qty)
    const cost = q.times(dec(step.price))
    notional = notional.plus(cost.times(dec(spec.contractSize)))
    if (step.effect === 'open') {
      entryQty = entryQty.plus(q)
      entryCost = entryCost.plus(cost)
    } else {
      exitQty = exitQty.plus(q)
      exitCost = exitCost.plus(cost)
    }
  }
  const openTime = trip.first.time
  return {
    id: tripIdOf(scope, leg, trip.first),
    accountId: scope.accountId,
    instrument: scope.instrument,
    leg,
    direction: trip.direction > 0 ? 'long' : 'short',
    status: closed ? 'closed' : 'open',
    openTime,
    closeTime: trip.closeTime,
    holdMs: trip.closeTime === null ? null : trip.closeTime - openTime,
    maxQty: canon(trip.maxQty),
    avgEntry: canon(entryCost.div(entryQty)),
    avgExit: exitQty.gt(0) ? canon(exitCost.div(exitQty)) : null,
    fillIds: trip.fillIds,
    steps: trip.steps,
    pnl: canon(pnl),
    pnlCurrency: currency,
    fees: paired.fees,
    closedFees,
    residue: canon(trip.residue),
    carriedIn: canon(trip.carriedIn),
    net: canon(pnl.minus(feeInPnlCurrency)),
    notional: canon(notional),
    notionalCurrency: spec.quote,
    flags: [...trip.flags],
  }
}
