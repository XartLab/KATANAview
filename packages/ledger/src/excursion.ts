// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO, type Dec } from './num.ts'
import type { SpecIn } from './pairing.ts'
import type { Trip } from './trips.ts'
import { at } from './at.ts'

// MAE / MFE：一笔交易持仓期间的最大浮亏、最大浮盈（#390，决策记录 0027）。纯函数，行情由调用方给，这一层不拿行情。
//
// 口径（我们自定的）：
// - 浮动盈亏取「整笔的累计盈亏」：每一刻 P = 已经成交的部分的现金流 + 手里持仓按那一刻的价平掉的价值，
//   即 P = 当时持仓 × g(价) − Σ(每步成交的量 × g(成交价))，线性合约 g(x) = x × 合约乘数，反向（币本位）合约 g(x) = −乘数 ÷ x。
//   这个量不依赖记账方法（FIFO / 均价）：已实现 + 未实现的总和，只看成交，不看怎么配对。
//   中途加仓、减仓都按当时的持仓量算：加仓后加的那一份也在浮盈亏里，减仓后只剩没平的那一份在浮动，平掉的那一份已经落进 P 里。
//   不含手续费（毛的；手续费在 Trip 上单列）。
// - 最大浮亏 mae ≤ 0、最大浮盈 mfe ≥ 0：开仓那一刻 P = 0，所以两个值一定把 0 包在里面。
//   每一步成交那一刻按成交价算一次（是真实的成交，不是猜的），再加上行情给的每个价位：
//   逐笔（只有 time）在那一刻的持仓上算；K 线（带 endTime）取最高价和最低价，在它覆盖到的每一段持仓上都算
//   （K 线里分不出成交前后，所以是「偏宽」的上下界，approximate 标出来）。
// - 没有任何行情落在持仓期间（或持仓期间长度为零）时返回 null，不拿成交价顶替：只看成交的极值会显得「没逆行过」。
// - 百分比 = 金额 ÷ 开仓成本（所有开仓 / 加仓步的 数量 × 乘数 × 价，反向合约是 数量 × 乘数 ÷ 价）× 100，
//   单次开平时就是价格相对开仓均价的涨跌幅。
// 出处与待核对：Tradervue 的帮助页只给了定义（持仓期间最大浮亏 / 浮盈），没写数据来源和算法
// （https://help.tradervue.com/article/3440-mfe-and-mae-calculations，2026-10-18 读自 #390 调研），
// 加仓后怎么算它没写；这套口径是我们自定的，也没有在 Edgewonk / TraderSync 的帮助页上核对过。

/**
 * 一个价位点。逐笔：只有 time，价位取 high = low = 成交价。K 线：time 是开盘时刻，endTime 是收盘时刻（不含），high、low 是这根的最高最低价。
 * 不用排序，不在持仓期间的会被忽略。
 */
export type PricePoint = { time: number; high: string; low: string; endTime?: number }

export type Excursion = {
  /** 金额的币种（同 Trip.pnlCurrency）。 */
  currency: string
  /** 最大浮亏，≤ 0。 */
  mae: string
  /** 最大浮盈，≥ 0。 */
  mfe: string
  /** mae / mfe 占开仓成本的百分数（−1.5 是 −1.5%）；开仓成本为零时是 null。 */
  maePct: number | null
  mfePct: number | null
  /** 极值出现在哪个价位、哪个时刻（逐笔是那一笔的时刻，K 线是开盘时刻，成交是成交时刻）：图上画线用。 */
  maePrice: string
  maeTime: number
  mfePrice: string
  mfeTime: number
  /** 用到了 K 线（高低价分不出先后）：界面要写明「按 K 线，偏宽」。 */
  approximate: boolean
}

type State = { from: number; to: number; signed: Dec; cash: Dec }
type Hit = { value: Dec; price: Dec; time: number }

/** 开仓成本：所有开仓 / 加仓步的 数量 × 乘数 × 价（反向合约是 数量 × 乘数 ÷ 价）；百分比（最大浮盈浮亏、图上一笔的净盈亏占比）都除以它。 */
export function tripEntryCost(trip: Trip, spec: Pick<SpecIn, 'kind' | 'contractSize'>): Dec {
  const size = dec(spec.contractSize)
  let cost = ZERO
  for (const step of trip.steps) {
    if (step.effect !== 'open') continue
    const price = dec(step.price)
    cost = cost.plus(dec(step.qty).times((spec.kind === 'inverse' ? size.div(price) : price.times(size)).abs()))
  }
  return cost
}

export function tripExcursion(
  trip: Trip,
  spec: Pick<SpecIn, 'kind' | 'contractSize'>,
  prices: readonly PricePoint[],
): Excursion | null {
  const size = dec(spec.contractSize)
  const inverse = spec.kind === 'inverse'
  const g = (price: Dec): Dec => (inverse ? size.div(price).negated() : price.times(size))
  const direction = trip.direction === 'long' ? 1 : -1

  // 每一步之后的持仓状态：持仓量（带方向）、到这一步为止的成交现金流，以及这个状态持续的时间段 [from, to)
  const states: State[] = []
  let cash = ZERO
  let entryCost = ZERO
  for (const [index, step] of trip.steps.entries()) {
    const qty = dec(step.qty)
    const price = dec(step.price)
    const delta = qty.times(step.effect === 'open' ? direction : -direction)
    cash = cash.minus(delta.times(g(price)))
    // 卖出里含以前留下的零头：它的买价也是成本，不减掉就凭空多出一截浮盈
    for (const lot of step.carried ?? [])
      cash = cash.minus(
        dec(lot.qty)
          .times(direction)
          .times(g(dec(lot.price))),
      )
    if (step.effect === 'open') entryCost = entryCost.plus(qty.times(g(price).abs()))
    const next = trip.steps[index + 1]
    states.push({
      from: step.time,
      // 平完以后才卖掉的零头也是一步，这一笔的浮动只看到平完为止
      to: Math.min(next?.time ?? Number.POSITIVE_INFINITY, trip.closeTime ?? Number.POSITIVE_INFINITY),
      signed: dec(step.qtyAfter).times(direction),
      cash,
    })
  }

  const extreme: { low?: Hit; high?: Hit } = {}
  const see = (value: Dec, price: Dec, time: number) => {
    if (!extreme.low || value.lt(extreme.low.value)) extreme.low = { value, price, time }
    if (!extreme.high || value.gt(extreme.high.value)) extreme.high = { value, price, time }
  }
  const valueAt = (state: State, price: Dec): Dec => state.signed.times(g(price)).plus(state.cash)

  let covered = false
  let approximate = false
  for (const point of prices) {
    const a = parseDec(point.high)
    const b = parseDec(point.low)
    if (!a || !b || a.lte(0) || b.lte(0)) continue
    const bar = point.endTime !== undefined
    for (const state of states) {
      if (state.signed.isZero() || state.to <= state.from) continue
      const overlaps = bar
        ? state.from < (point.endTime as number) && state.to > point.time
        : state.from <= point.time && point.time < state.to
      if (!overlaps) continue
      covered = true
      if (bar) approximate = true
      see(valueAt(state, a), a, point.time)
      see(valueAt(state, b), b, point.time)
    }
  }
  if (!covered) return null

  for (const [index, step] of trip.steps.entries()) {
    // 平完以后才卖掉的零头不在持仓期间
    if (trip.closeTime !== null && step.time > trip.closeTime) continue
    see(valueAt(at(states, index), dec(step.price)), dec(step.price), step.time)
  }

  const { low: lowest, high: highest } = extreme
  if (!lowest || !highest) return null
  const pct = (amount: Dec): number | null => (entryCost.gt(0) ? amount.div(entryCost).times(100).toNumber() : null)
  return {
    currency: trip.pnlCurrency,
    mae: canon(lowest.value),
    mfe: canon(highest.value),
    maePct: pct(lowest.value),
    mfePct: pct(highest.value),
    maePrice: canon(lowest.price),
    maeTime: lowest.time,
    mfePrice: canon(highest.price),
    mfeTime: highest.time,
    approximate,
  }
}
