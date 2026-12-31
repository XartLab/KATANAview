// SPDX-License-Identifier: AGPL-3.0-only
import type { replayEquity } from './equity-replay'
import { combinedReturn, type ReplayConfig } from './merge-replay'

export type JobInputs = {
  account: string
  currency: string
  selected: ReturnType<typeof replayEquity>
  prices: Map<string, Map<number, string>>
  schedules: ReplayConfig['schedules']
}
type State = 'queued' | 'running' | 'paused' | 'cancelled' | 'completed' | 'failed'
type Change = 'start' | 'pause' | 'resume' | 'cancel'
type Mark = { time: number; nav: number; amount: number; fee: number }
type Job = {
  every: number
  state: State
  done: number
  cash: number
  holdings: number[]
  nav: number
  peak: number
  drawdown: number
  fee: number
  turnover: number
  changes: number
  path: Mark[]
  missing?: string
}
type Close = { time: number; prices: number[]; weights: number[] }
export type JobBatch = {
  owner: string
  account: string
  currency: string
  feeBp: number
  imported: boolean
  start: number
  end: number
  skipped: number
  opening: number
  actual: number
  symbols: string[]
  frames: Close[]
  jobs: Job[]
}

const total = (xs: number[]) => xs.reduce((sum, v) => sum + v, 0)
const priceOk = (v: number) => Number.isFinite(v) && v > 0

// 创建时截取所选快照、已换汇价格与当时生效的权重。续跑时不再读取界面上的行情或选区。
export function createBatch(
  input: JobInputs,
  owner: string,
  feeBp: number,
): JobBatch | 'inputs' | 'data' | 'weights' | 'equity' {
  const { account, currency, selected, prices, schedules } = input
  if (!owner.trim() || !(feeBp >= 0 && feeBp < 10000)) return 'inputs'
  if (
    selected.length < 2 ||
    !prices.size ||
    selected.some(
      ({ snapshot: s }, i) =>
        !Number.isSafeInteger(s.time) ||
        s.currency !== currency ||
        s.accountId !== selected[0].snapshot.accountId ||
        (i > 0 && s.time <= selected[i - 1].snapshot.time),
    )
  )
    return 'data'
  const symbols = [...prices.keys()]
  const targets = schedules.slice().sort((a, b) => a.time - b.time)
  if (
    targets.some(
      ({ time, weights }, i) =>
        !Number.isSafeInteger(time) ||
        time === targets[i - 1]?.time ||
        [...weights].some(([symbol, w]) => !prices.has(symbol) || !(w >= 0 && w <= 1)) ||
        total([...weights.values()]) > 1 + 1e-12,
    )
  )
    return 'weights'
  const frames: Close[] = []
  let next = 0
  let weights = symbols.map(() => 1 / symbols.length)
  for (const {
    snapshot: { time },
  } of selected) {
    while (next < targets.length && targets[next].time <= time) {
      const target = targets[next++]
      weights = symbols.map((s) => target.weights.get(s) ?? 0)
    }
    if (targets.length && !next) continue
    const values = symbols.map((s) => Number(prices.get(s)?.get(time)))
    // 回放首点可能只有入金或起始权益。只允许略过无法建仓的前缀，期中的持仓缺价必须报告。
    if (!frames.length && weights.some((w, i) => w > 0 && !priceOk(values[i]))) continue
    frames.push({ time, prices: values, weights })
  }
  if (frames.length < 2) return 'data'
  const skipped = selected.length - frames.length
  const opening = Number(selected[skipped].snapshot.equity)
  const twr = combinedReturn(selected.slice(skipped))
  if (!priceOk(opening) || twr === null || !Number.isFinite(Number(twr))) return 'equity'
  const start = frames[0].time
  return {
    owner: owner.trim(),
    account,
    currency,
    feeBp,
    imported: !!targets.length,
    start,
    end: frames.at(-1)!.time,
    skipped,
    opening,
    actual: Number(twr),
    symbols,
    frames,
    jobs: [1, 5, 20, 0].map((every) => ({
      every,
      state: 'queued',
      done: 0,
      nav: opening,
      peak: opening,
      drawdown: 0,
      fee: 0,
      turnover: 0,
      changes: 0,
      holdings: frames[0].weights.map((w) => opening * w),
      cash: opening * Math.max(0, 1 - total(frames[0].weights)),
      path: [{ time: start, nav: opening, amount: 0, fee: 0 }],
    })),
  }
}

export function changeJobs(batch: JobBatch, change: Change, every?: number): JobBatch {
  const jobs = batch.jobs.map((job): Job => {
    if (every !== undefined && job.every !== every) return job
    const state = job.state
    if ((change === 'start' && state === 'queued') || (change === 'resume' && state === 'paused'))
      return { ...job, state: 'running' }
    if (change === 'pause' && state === 'running') return { ...job, state: 'paused' }
    if (change === 'cancel' && (state === 'running' || state === 'paused' || state === 'queued'))
      return { ...job, state: 'cancelled' }
    return job
  })
  return { ...batch, jobs }
}

// 扣费后再达到权重。解 N + 费率 × Σ|N × 目标权重 - 旧市值| = 调仓前净值。
// 权重合计不超过一、费率小于一，方程严格递增，未配置部分保留为现金。
function reset(holdings: number[], weights: number[], before: number, rate: number) {
  const traded = (nav: number) => holdings.reduce((sum, h, i) => sum + Math.abs(weights[i] * nav - h), 0)
  let left = 0,
    right = before
  if (rate > 0)
    for (let i = 0; i < 55; i++) {
      const n = (left + right) / 2
      if (n + rate * traded(n) > before) right = n
      else left = n
    }
  const amount = traded(right)
  const fee = amount * rate
  const nav = before - fee
  return { amount, fee, nav, cash: nav * Math.max(0, 1 - total(weights)), holdings: weights.map((w) => nav * w) }
}

// 始终按旧持仓计入本期涨跌，再在本期收盘执行已知调权。末点不为样本外的下一期交易。
function step(batch: JobBatch, job: Job, limit: number): Job {
  const next = { ...job, path: job.path.slice() }
  const last = batch.frames.length - 1
  const stop = Math.min(last, job.done + limit)
  for (let k = job.done + 1; k <= stop; k++) {
    const prior = batch.frames[k - 1],
      frame = batch.frames[k]
    const adjust = job.every > 0 && k % job.every === 0 && k < last
    const missing = next.holdings.findIndex(
      (h, i) =>
        (h > 0 && (!priceOk(prior.prices[i]) || !priceOk(frame.prices[i]))) ||
        (adjust && frame.weights[i] > 0 && !priceOk(frame.prices[i])),
    )
    if (missing >= 0) return { ...next, state: 'failed', missing: batch.symbols[missing] }
    const holdings = next.holdings.map((h, i) => (h > 0 ? h * (frame.prices[i] / prior.prices[i]) : 0))
    const before = next.cash + total(holdings)
    const result = adjust
      ? reset(holdings, frame.weights, before, batch.feeBp / 10000)
      : { holdings, cash: next.cash, nav: before, amount: 0, fee: 0 }
    if (!priceOk(result.nav) || !Number.isFinite(result.amount + result.fee)) return { ...next, state: 'failed' }
    next.holdings = result.holdings
    next.cash = result.cash
    next.nav = result.nav
    next.peak = Math.max(next.peak, result.nav)
    next.drawdown = Math.max(next.drawdown, 1 - result.nav / next.peak)
    next.turnover += result.amount
    next.fee += result.fee
    if (result.amount > before * 1e-12) next.changes++
    next.done = k
    next.path.push({ time: frame.time, nav: result.nav, amount: result.amount, fee: result.fee })
  }
  if (next.done === last) next.state = 'completed'
  return next
}

// 只推进运行中的任务。每次交还控制权时 done 都是已完成估值的真实区间数。
export function advanceJobs(batch: JobBatch, limit: number): JobBatch {
  if (!Number.isSafeInteger(limit) || limit < 1) return batch
  return { ...batch, jobs: batch.jobs.map((j) => (j.state === 'running' ? step(batch, j, limit) : j)) }
}
