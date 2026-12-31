// SPDX-License-Identifier: AGPL-3.0-only
import { MIN_SAMPLE } from './execution-cost'
import { compareBenchmarks } from './strategy-benchmarks'

export type Observation = {
  start: number
  end: number
  amount: number
  liquidity: number
  slippage: number
  fee: number
}

export type EstimatesInput = Parameters<typeof compareBenchmarks>[0]

// 共享母单核对、限价轨迹和逐笔覆盖检查。历史费用只在原计价币内使用。
export function costHistory(entries: EstimatesInput) {
  const { groups } = compareBenchmarks(entries, 'vwap')
  const records = groups.flatMap(({ currency, items }) =>
    items.flatMap(({ sample, section, value }) => {
      const { row, window: w, fills } = sample
      const { stats } = section
      const spec = fills[0]?.spec
      if (
        !w ||
        !spec ||
        spec.kind === 'future' ||
        row.conflict ||
        row.remaining !== '0' ||
        !stats.feesComplete ||
        !value?.bench ||
        !value.volume ||
        w.end <= w.start
      )
        return []
      const amount = Number(stats.notional)
      const liquidity = Number(value.volume.eligible) * Number(value.bench.vwap)
      const slippage = Number(stats.bps),
        fee = Number(stats.fee)
      if (
        ![amount, liquidity, slippage, fee].every(Number.isFinite) ||
        amount <= 0 ||
        liquidity <= 0 ||
        amount > liquidity * (1 + 1e-12)
      )
        return []
      const method = row.order.executionMethod ?? fills[0].method
      const key = JSON.stringify([
        row.order.strategyId,
        w.instrument,
        row.venue,
        currency,
        w.side,
        w.limit !== null,
        method,
      ])
      return [
        {
          key,
          row,
          currency,
          method,
          instrument: w.instrument,
          side: w.side,
          limited: w.limit !== null,
          start: w.start,
          end: w.end,
          amount,
          liquidity,
          slippage,
          fee,
        },
      ]
    }),
  )
  const groupsByKey = new Map<string, typeof records>()
  for (const r of records) {
    const rows = groupsByKey.get(r.key)
    if (rows) rows.push(r)
    else groupsByKey.set(r.key, [r])
  }
  return Array.from(groupsByKey.values(), (rows) => rows.sort((a, b) => a.start - b.start)).sort(
    (a, b) => b.length - a.length,
  )
}

export const secondsOf = (o: Observation) => (o.end - o.start) / 1000
const rate = (o: Observation) => o.liquidity / secondsOf(o)
const median = (values: number[]) => {
  const a = values.sort((x, y) => x - y)
  return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2
}

// 可覆盖窗口仅度量历史流动性，不把实际已成交样本当作未来成交概率。
export function estimateCost<T extends Observation>(
  history: readonly T[],
  amount: number,
  seconds: number,
  cap: number,
) {
  if (!history.length || ![amount, seconds, cap].every((x) => Number.isFinite(x) && x > 0) || cap > 100) return null
  const flow = median(history.map(rate)) * seconds
  const participation = (100 * amount) / flow
  const capacity = (flow * cap) / 100
  if (![participation, capacity].every(Number.isFinite)) return null
  const covered = history.filter((r) => (rate(r) * seconds * cap) / 100 >= amount * (1 - 1e-12)).length
  const between = (v: number, fn: (o: T) => number) =>
    history.some((r) => fn(r) <= v * (1 + 1e-10)) && history.some((r) => fn(r) >= v * (1 - 1e-10))
  const issue =
    history.length < MIN_SAMPLE
      ? 'thin'
      : !between(amount, (r) => r.amount) || !between(seconds, secondsOf)
        ? 'range'
        : participation > cap + 1e-8
          ? 'cap'
          : null
  if (issue) return { participation, capacity, covered, issue, estimate: null } as const
  // 在相对尺度上寻找同等名义金额、时长与参与率的五笔母单，不按历史收益挑选。
  const distance = (r: T) =>
    Math.abs(Math.log(amount / r.amount)) +
    Math.abs(Math.log(seconds / secondsOf(r))) +
    Math.abs(Math.log(participation / ((100 * r.amount) / r.liquidity)))
  const peers = [...history].sort((a, b) => distance(a) - distance(b) || b.end - a.end).slice(0, MIN_SAMPLE)
  const slippage = median(peers.map((r) => r.slippage))
  const fee = median(peers.map((r) => r.fee))
  const cost = (amount * slippage) / 10000 + fee
  return {
    participation,
    capacity,
    covered,
    issue,
    estimate: { slippage, fee, cost, bp: (10000 * cost) / amount, peers },
  }
}

// 留出末段仅检验覆盖率，不能用它挑时长或参与上限。训练窗口必须在留出时刻之前结束。
function splitHistory<T extends Observation>(history: readonly T[]) {
  const sorted = [...history].sort((a, b) => a.start - b.start)
  const test = sorted.slice(Math.floor(sorted.length * 0.75))
  return { train: sorted.filter((o) => o.end < test[0]?.start), test }
}

// 逐笔可能分批到达。使用者未改输入前，默认金额和时长跟随可比样本更新。
export function trialSeed<T extends Observation>(history: readonly T[]) {
  const { train } = splitHistory(history)
  const rows = (train.length >= MIN_SAMPLE ? train : [...history]).sort((a, b) => a.amount - b.amount)
  return rows[Math.floor(rows.length / 2)]
}

// 只用训练期出现过的时长，在指定参与上限内先找最短的，再向上取整到 0.01 个百分点。
export function calibrateExecution(history: readonly Observation[], amount: number, cap: number) {
  const { train, test } = splitHistory(history)
  if (train.length < MIN_SAMPLE) return { issue: 'thin' } as const
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !train.some((r) => r.amount <= amount) ||
    !train.some((r) => r.amount >= amount)
  )
    return { issue: 'range' } as const
  if (!Number.isFinite(cap) || cap <= 0 || cap > 100) return { issue: 'cap' } as const
  const flow = train.map(rate).sort((a, b) => a - b)
  const durations = [...new Set(train.map(secondsOf))].sort((a, b) => a - b)
  const rows = [50, 75, 90, 100].map((target) => {
    const threshold = Math.min(median(flow), flow[flow.length - Math.ceil((target * flow.length) / 100)])
    const required = (seconds: number) => Math.ceil((amount * 10000) / (threshold * seconds) - 1e-9) / 100
    const seconds = durations.find((t) => required(t) <= cap)
    if (seconds === undefined) return { target, fit: null }
    const limit = Math.max(0.01, required(seconds))
    const fitted = estimateCost(train, amount, seconds, limit)
    if (!fitted?.estimate) return { target, fit: null }
    const held = test.filter((o) => (rate(o) * seconds * limit) / 100 >= amount * (1 - 1e-12)).length
    return { target, fit: { seconds, limit, covered: fitted.covered, held, bp: fitted.estimate.bp } }
  })
  return { issue: null, rows, train: train.length, test: test.length } as const
}

// 测试单的委托时长和金额视作输入，不能用其实际成交量、费率或重叠窗口拟合。
export function validationOrders<T extends Observation>(history: readonly T[]) {
  const { train, test } = splitHistory(history)
  return test.map((observation) => {
    const fitted = estimateCost(train, observation.amount, secondsOf(observation), 100)
    const estimated = fitted?.estimate?.bp ?? null
    const actual = observation.slippage + (observation.fee * 10000) / observation.amount
    return {
      observation,
      estimated,
      actual,
      error: estimated === null ? null : actual - estimated,
      issue: fitted?.issue ?? null,
      peers: fitted?.estimate?.peers ?? [],
    }
  })
}

export function validateCost(history: readonly Observation[]) {
  const test = validationOrders(history)
  const errors = test.flatMap(({ error }) => (error === null ? [] : [Math.abs(error)]))
  return {
    held: test.length,
    used: errors.length,
    mae: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
  }
}
