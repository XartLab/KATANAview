// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, type Dec, ZERO } from './num.ts'
import type { CostMethod, Fee, InstrumentKind, Money, Side } from './types.ts'
import { at } from './at.ts'
import { apportion, type CorpAdjust } from './corp-actions.ts'

// 开平仓配对与盈亏（纯函数，字符串进、字符串出；决策记录 0014）。以后慢了只把这一个函数换成别的实现（Rust / WASM），调用方不动。
// 规则的参照（2026-10-11，凭文档记忆，待核对）：Beancount 的 booking 方法（FIFO、AVERAGE；一笔分录不能同时减仓又加仓，要拆成两段）、
// ATAS Journal 的列（开平两端的时间与价、盈亏跳数、盈亏、佣金）。没有抄任何代码。

export type FillIn = {
  id: string
  kind: 'fill' | 'opening'
  side: Side
  qty: string
  price: string
  time: number
  seq: number
  fees: readonly Fee[]
  /**
   * 公司行为（#2984，corp-actions.ts）：送转（split）按前后股数把原有批次的股数摊大、成本不变；红利应收（income）按登记股数摊进批次，
   * 平仓时按这一段的数量带进 Match.income。带这一项的不开仓、不平仓，数量、价格、费用都不看。
   */
  corp?: CorpAdjust | null
}

export type SpecIn = {
  kind: InstrumentKind
  base: string
  quote: string
  /** "0" 是不知道：不算跳数。 */
  tickSize: string
  contractSize: string
  allowShort: boolean
}

/** net：净头寸，一条腿；long / short：对冲账户的两条腿，各自只做一个方向。 */
export type Leg = 'net' | 'long' | 'short'
export type MatchFlag = 'missingOpen' | 'averaged'

export type Match = {
  closeId: string
  /** 均价法没有具体的开仓成交；缺开仓数据时也是 null。 */
  openId: string | null
  direction: 'long' | 'short'
  qty: string
  openPrice: string | null
  closePrice: string
  openTime: number | null
  closeTime: number
  /** 每合约的价差跳数；不知道最小价位或缺开仓数据时是 null。 */
  ticks: string | null
  /** 毛盈亏，币种见 pnlCurrency；缺开仓数据时是 null（不猜）。 */
  pnl: string | null
  pnlCurrency: string
  /** 这一段分摊到的手续费（开仓那笔的一份加平仓那笔的一份），按币种。 */
  fees: Money[]
  /** fees 里开仓那笔的一份（FIFO 是这一批分到的；均价法是均价仓位里按数量分到的；缺开仓数据是空）。平仓那笔的一份 = fees − openFees。 */
  openFees: Money[]
  flags: MatchFlag[]
  /** 这一段带着的现金红利（税前，盈亏币种，#2984）：开仓批次在除权日分到的红利按这一段的数量拆出来。没有就没有这一项。 */
  income?: string
}

export type Lot = { id: string; direction: 'long' | 'short'; qty: string; price: string; time: number }

export type PairResult = {
  matches: Match[]
  /** 有符号数量：多头正、空头负。 */
  position: { qty: string; avgPrice: string | null; lots: Lot[] }
  realizedPnl: Money[]
  /** 这些成交产生的全部手续费，按币种（含还没平的仓位上的）。 */
  fees: Money[]
}

export type FeeBag = Map<string, Dec>

const bagOf = (fees: readonly Fee[]): FeeBag => {
  const bag: FeeBag = new Map()
  for (const fee of fees) bag.set(fee.currency, (bag.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
  return bag
}

const addBag = (into: FeeBag, from: FeeBag) => {
  for (const [currency, amount] of from) into.set(currency, (into.get(currency) ?? ZERO).plus(amount))
}

/**
 * 从 bag 里拿走 part / left 的一份，剩下的留在 bag 里。每次都从剩余里按比例拿、再把拿走的减掉，
 * 所以一笔手续费被拆成几段时各段加起来恰好等于原值，不丢不多（舍入的尾差自然落在后面的段里，最后一段拿走的就是剩下的全部）。
 */
export function takeShare(bag: FeeBag, part: Dec, left: Dec): FeeBag {
  const taken: FeeBag = new Map()
  for (const [currency, amount] of bag) {
    const share = amount.times(part).div(left)
    taken.set(currency, share)
    bag.set(currency, amount.minus(share))
  }
  return taken
}

const moneyOf = (bag: FeeBag): Money[] =>
  [...bag]
    .filter(([, amount]) => !amount.isZero())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, amount]) => ({ currency, amount: canon(amount) }))

export type Prepared = { fill: FillIn; qty: Dec; price: Dec; bag: FeeBag }

/**
 * 现货买入、手续费用基础币扣：到手的数量要减去手续费，这笔费用按成交价折成计价币。
 * 其余情况（手续费是计价币、BNB 抵扣等别的币）原样，不折算。
 */
export function prepare(fill: FillIn, spec: SpecIn): Prepared {
  let qty = dec(fill.qty)
  const price = dec(fill.price)
  const bag = bagOf(fill.fees)
  if (spec.kind === 'spot' && fill.side === 'buy' && fill.kind === 'fill') {
    const inBase = bag.get(spec.base)
    if (inBase && inBase.gt(0) && inBase.lt(qty)) {
      qty = qty.minus(inBase)
      bag.delete(spec.base)
      bag.set(spec.quote, (bag.get(spec.quote) ?? ZERO).plus(inBase.times(price)))
    }
  }
  return { fill, qty, price, bag }
}

const sorted = (fills: readonly FillIn[]): FillIn[] =>
  [...fills].sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/** 盈亏、市值用什么币计：反向（币本位）合约是基础币，其余是计价币。 */
export const pnlCurrency = (spec: Pick<SpecIn, 'kind' | 'base' | 'quote'>): string =>
  spec.kind === 'inverse' ? spec.base : spec.quote

function pnlOf(spec: SpecIn, direction: 1 | -1, open: Dec, close: Dec, qty: Dec): { pnl: Dec; currency: string } {
  const size = qty.times(dec(spec.contractSize))
  if (spec.kind === 'inverse') {
    // 反向（币本位）合约：盈亏用基础币，随价位不是线性的。
    return {
      pnl: size.times(new D(1).div(open).minus(new D(1).div(close))).times(direction),
      currency: pnlCurrency(spec),
    }
  }
  return { pnl: close.minus(open).times(size).times(direction), currency: pnlCurrency(spec) }
}

function ticksOf(spec: SpecIn, direction: 1 | -1, open: Dec, close: Dec): string | null {
  const tick = dec(spec.tickSize)
  return tick.gt(0) ? canon(close.minus(open).times(direction).div(tick)) : null
}

type Open = { id: string; direction: 1 | -1; qty: Dec; price: Dec; time: number; bag: FeeBag; income: Dec }

/** 批次按公司行为调整（corp-actions.ts 的 apportion）：股数按累计分摊，成本、费用、红利跟着批次走，总数不变。 */
function adjustLots(lots: Open[], corp: CorpAdjust): Open[] {
  const before = dec(corp.before)
  const after = corp.kind === 'split' ? dec(corp.after) : before
  const cash = corp.kind === 'income' ? dec(corp.cash) : ZERO
  const work = lots.map((lot) => ({
    lot,
    qty: lot.qty,
    cost: lot.price.times(lot.qty),
    income: lot.income,
    bags: [lot.bag],
  }))
  // 分到 0 股的批次（折算比例小于 1）并进下一批：费用也跟着并
  const kept = apportion(work, before, after, cash)
  const keptSet = new Set(kept)
  let pending: FeeBag[] = []
  for (const item of work) {
    if (!keptSet.has(item)) {
      pending.push(...item.bags)
      continue
    }
    for (const bag of pending) addBag(item.lot.bag, bag)
    pending = []
  }
  const last = kept.at(-1)
  if (last) for (const bag of pending) addBag(last.lot.bag, bag)
  return kept.map((item) => {
    const lot = item.lot
    lot.price = item.qty.gt(0) ? item.cost.div(item.qty) : lot.price
    lot.qty = item.qty
    lot.income = item.income
    return lot
  })
}

/** 一腿上的配对。fills 不用排好序（内部按 time、seq、id 排）。 */
export function pairFills(
  fills: readonly FillIn[],
  spec: SpecIn,
  method: CostMethod = 'fifo',
  leg: Leg = 'net',
): PairResult {
  const matches: Match[] = []
  const realized = new Map<string, Dec>()
  const totalFees: FeeBag = new Map()
  const lots: Open[] = []
  // 均价法：只有一个持仓均价
  let avg: Open | null = null

  // 这一边的成交能不能开新仓
  const canOpen = (side: Side): boolean =>
    leg === 'long' ? side === 'buy' : leg === 'short' ? side === 'sell' : side === 'buy' || spec.allowShort
  const directionOf = (side: Side): 1 | -1 => (side === 'buy' ? 1 : -1)
  const name = (direction: 1 | -1) => (direction > 0 ? ('long' as const) : ('short' as const))
  // 这一笔是在开 / 加仓，还是在平仓。净头寸空仓时只有能开的方向才算开仓（现货卖出没有持仓可平，走缺开仓数据）；
  // 对冲的一条腿里开仓方向固定，反方向只能平。
  const isOpening = (side: Side, current: 1 | -1 | 0): boolean =>
    leg === 'net'
      ? current === 0
        ? canOpen(side)
        : directionOf(side) === current
      : leg === 'long'
        ? side === 'buy'
        : side === 'sell'

  const record = (match: Match, pnl: Dec | null) => {
    matches.push(match)
    if (pnl) realized.set(match.pnlCurrency, (realized.get(match.pnlCurrency) ?? ZERO).plus(pnl))
  }

  for (const raw of sorted(fills)) {
    if (raw.corp) {
      // 公司行为只调整现有批次（A 股模拟盘只有多头）；空仓时没有可调的
      if (method === 'fifo') lots.splice(0, lots.length, ...adjustLots(lots, raw.corp))
      else if (avg) avg = adjustLots([avg], raw.corp)[0] ?? null
      continue
    }
    const { fill, price, bag, qty } = prepare(raw, spec)
    let left = qty
    addBag(totalFees, bag)
    const side = fill.side
    const direction = directionOf(side)

    const current: 1 | -1 | 0 =
      method === 'fifo' ? (lots.length ? at(lots, 0).direction : 0) : avg && avg.qty.gt(0) ? avg.direction : 0

    if (!isOpening(side, current)) {
      // 平仓：对着 current 方向的持仓
      let closing = true
      while (closing && left.gt(0)) {
        const has = method === 'fifo' ? lots.length > 0 : !!avg && avg.qty.gt(0)
        if (!has) break
        if (method === 'fifo') {
          const lot = at(lots, 0)
          const m = left.lt(lot.qty) ? left : lot.qty
          const lotFees = takeShare(lot.bag, m, lot.qty)
          const openFees = moneyOf(lotFees)
          const closeFees = takeShare(bag, m, left)
          addBag(lotFees, closeFees)
          const { pnl, currency } = pnlOf(spec, lot.direction, lot.price, price, m)
          const income = lot.income.isZero() ? ZERO : lot.income.times(m).div(lot.qty)
          lot.income = lot.income.minus(income)
          record(
            {
              ...(income.isZero() ? {} : { income: canon(income) }),
              closeId: fill.id,
              openId: lot.id,
              direction: name(lot.direction),
              qty: canon(m),
              openPrice: canon(lot.price),
              closePrice: canon(price),
              openTime: lot.time,
              closeTime: fill.time,
              ticks: ticksOf(spec, lot.direction, lot.price, price),
              pnl: canon(pnl),
              pnlCurrency: currency,
              fees: moneyOf(lotFees),
              openFees,
              flags: [],
            },
            pnl,
          )
          lot.qty = lot.qty.minus(m)
          left = left.minus(m)
          if (lot.qty.isZero()) lots.shift()
        } else if (avg) {
          const m = left.lt(avg.qty) ? left : avg.qty
          const openBag = takeShare(avg.bag, m, avg.qty)
          const openFees = moneyOf(openBag)
          const closeFees = takeShare(bag, m, left)
          addBag(openBag, closeFees)
          const { pnl, currency } = pnlOf(spec, avg.direction, avg.price, price, m)
          const income = avg.income.isZero() ? ZERO : avg.income.times(m).div(avg.qty)
          avg.income = avg.income.minus(income)
          record(
            {
              ...(income.isZero() ? {} : { income: canon(income) }),
              closeId: fill.id,
              openId: null,
              direction: name(avg.direction),
              qty: canon(m),
              openPrice: canon(avg.price),
              closePrice: canon(price),
              openTime: avg.time,
              closeTime: fill.time,
              ticks: ticksOf(spec, avg.direction, avg.price, price),
              pnl: canon(pnl),
              pnlCurrency: currency,
              fees: moneyOf(openBag),
              openFees,
              flags: ['averaged'],
            },
            pnl,
          )
          avg.qty = avg.qty.minus(m)
          left = left.minus(m)
          if (avg.qty.isZero()) avg = null
        }
        closing = left.gt(0)
      }
      if (left.gt(0)) {
        // 平的比持仓多（或根本没有持仓）：能开仓的方向，余量反手开仓（下面）；否则缺开仓数据，不配对、不算盈亏
        if (!canOpen(side)) {
          record(
            {
              closeId: fill.id,
              openId: null,
              direction: name(direction === 1 ? -1 : 1),
              qty: canon(left),
              openPrice: null,
              closePrice: canon(price),
              openTime: null,
              closeTime: fill.time,
              ticks: null,
              pnl: null,
              pnlCurrency: spec.kind === 'inverse' ? spec.base : spec.quote,
              fees: moneyOf(takeShare(bag, left, left)),
              openFees: [],
              flags: ['missingOpen'],
            },
            null,
          )
          left = ZERO
        }
      }
    }
    if (left.gt(0)) {
      // 开仓（含反手后的余量）
      const share = takeShare(bag, left, left)
      if (method === 'fifo') {
        lots.push({ id: fill.id, direction, qty: left, price, time: fill.time, bag: share, income: ZERO })
      } else if (avg && avg.qty.gt(0) && avg.direction === direction) {
        avg.price = avg.price.times(avg.qty).plus(price.times(left)).div(avg.qty.plus(left))
        avg.qty = avg.qty.plus(left)
        addBag(avg.bag, share)
      } else {
        avg = { id: 'average', direction, qty: left, price, time: fill.time, bag: share, income: ZERO }
      }
    }
  }

  const open: Lot[] =
    method === 'fifo'
      ? lots.map((lot) => ({
          id: lot.id,
          direction: name(lot.direction),
          qty: canon(lot.qty),
          price: canon(lot.price),
          time: lot.time,
        }))
      : avg
        ? [
            {
              id: 'average',
              direction: name(avg.direction),
              qty: canon(avg.qty),
              price: canon(avg.price),
              time: avg.time,
            },
          ]
        : []
  let signed = ZERO
  let cost = ZERO
  let size = ZERO
  for (const lot of open) {
    const q = dec(lot.qty)
    signed = signed.plus(lot.direction === 'long' ? q : q.negated())
    cost = cost.plus(dec(lot.price).times(q))
    size = size.plus(q)
  }
  return {
    matches,
    position: { qty: canon(signed), avgPrice: size.gt(0) ? canon(cost.div(size)) : null, lots: open },
    realizedPnl: [...realized].map(([currency, amount]) => ({ currency, amount: canon(amount) })),
    fees: moneyOf(totalFees),
  }
}

/** 浮动盈亏：要最新价，没有就是 null（不猜）。币种同 pnlOf。 */
export function unrealizedPnl(position: PairResult['position'], spec: SpecIn, last: string | null): Money | null {
  if (last === null || position.lots.length === 0) return null
  const price = dec(last)
  let total = ZERO
  let currency = pnlCurrency(spec)
  for (const lot of position.lots) {
    const result = pnlOf(spec, lot.direction === 'long' ? 1 : -1, dec(lot.price), price, dec(lot.qty))
    total = total.plus(result.pnl)
    currency = result.currency
  }
  return { currency, amount: canon(total) }
}
