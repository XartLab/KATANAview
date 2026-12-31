// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dec, type AccountSnapshot } from '@katanaview/ledger'
import { dynamicBenchmark } from './dynamic-benchmark'
import { advanceJobs, changeJobs, createBatch, type JobInputs } from './portfolio-jobs'

function input(count = 3): JobInputs {
  const selected = Array.from({ length: count }, (_, time) => {
    const equity = time === 0 ? 1000 : time === 1 ? 1100 : 1210
    const external = dec(time === 0 ? '0' : '100')
    const snapshot: AccountSnapshot = {
      id: String(time),
      accountId: 'A',
      rev: 0,
      deletedAt: null,
      batchId: 'sim',
      currency: 'CNY',
      origin: 'ui',
      source: 'derived',
      reason: 'timer',
      time,
      wallet: String(equity),
      equity: String(equity),
      unrealized: '0',
    }
    return { snapshot, external, adjusted: dec(String(equity)).minus(external), marks: new Map(), bySource: new Map() }
  })
  const prices = new Map([
    ['A', new Map(selected.map((_, i) => [i, i % 2 ? '200' : '100']))],
    ['B', new Map(selected.map((_, i) => [i, '100']))],
  ])
  return { account: '测试账户', currency: 'CNY', selected, prices, schedules: [] }
}

function batch(source = input(), fee = 0) {
  const result = createBatch(source, '  复盘组  ', fee)
  if (typeof result === 'string') throw Error(result)
  return result
}

it('按实际估值推进进度，暂停期间不读新选区，取消与暂停不影响同批其他任务', () => {
  const data = input()
  const original = batch(data, 10)
  expect(original.owner).toBe('复盘组')
  expect(original.actual).toBeCloseTo(0.1, 10)
  expect(advanceJobs(original, 5).jobs.every((j) => j.done === 0)).toBe(true)
  const part = advanceJobs(changeJobs(original, 'start'), 1)
  expect(part.jobs[0]).toMatchObject({ state: 'running', done: 1, changes: 1 })
  expect(part.jobs[0].nav).toBeCloseTo(1499.5, 8)
  expect(part.jobs[0].fee).toBeCloseTo(0.5, 8)
  expect(part.jobs[0].turnover).toBeCloseTo(500, 8)
  const paused = changeJobs(part, 'pause', 1)
  const rest = advanceJobs(changeJobs(paused, 'cancel', 5), 10)
  expect(rest.jobs[0]).toBe(paused.jobs[0])
  expect(rest.jobs[1]).toMatchObject({ state: 'cancelled', done: 1 })
  expect(rest.jobs[3]).toMatchObject({ state: 'completed', done: 2, nav: 1000, turnover: 0 })
  data.prices.get('A')!.set(2, '888')
  data.selected.pop()
  const done = advanceJobs(changeJobs(rest, 'resume'), 10)
  expect(done.jobs[0].nav).toBeCloseTo(1124.625, 8)
  expect(done.jobs[0].drawdown).toBeCloseTo(0.25, 8)
  expect(done.jobs[0].path).toHaveLength(3)
  expect(done.jobs[1].state).toBe('cancelled')
  expect(done.jobs[0]).toEqual(advanceJobs(changeJobs(original, 'start'), 2).jobs[0])
})

it('四档频率的零费结果与既有逐时点基准一致，源账户出入金不作为策略收益', () => {
  const data = input(23)
  const replay = advanceJobs(changeJobs(batch(data), 'start'), 100)
  const times = data.selected.map((p) => p.snapshot.time)
  for (const job of replay.jobs) {
    const targets = times
      .filter((_, i) => i === 0 || (job.every > 0 && i % job.every === 0))
      .map((time) => ({
        time,
        weights: new Map([
          ['A', 0.5],
          ['B', 0.5],
        ]),
      }))
    const reference = dynamicBenchmark(times, data.prices, targets)
    expect(job.state).toBe('completed')
    expect(job.done).toBe(22)
    for (const [i, x] of job.path.entries()) expect(x.nav / 1000 - 1).toBeCloseTo(reference.values[i]!, 9)
  }
  expect(new Set(replay.jobs.map((j) => j.changes)).size).toBeGreaterThan(1)
})

it('只使用已生效目标，现金保留；仅阻断需要缺失报价的任务，不把进度记到失败时点', () => {
  const data = input()
  data.schedules = [
    { time: 0, weights: new Map([['A', 1]]) },
    { time: 1, weights: new Map([['B', 0.5]]) },
  ]
  const complete = advanceJobs(changeJobs(batch(data), 'start'), 2)
  expect(complete.jobs[0]).toMatchObject({ cash: 1000, nav: 2000 })
  expect(complete.jobs[3]).toMatchObject({ cash: 0, nav: 1000 })
  data.prices.get('B')!.delete(1)
  const rest = advanceJobs(changeJobs(batch(data), 'start'), 2)
  expect(rest.jobs[0]).toMatchObject({ state: 'failed', missing: 'B', done: 0 })
  expect(rest.jobs[3]).toMatchObject({ state: 'completed', done: 2 })
})

it('排除未有报价的前缀快照，并拒绝混用账户、币种、无效输入与未来才生效的目标', () => {
  const data = input()
  data.prices.get('A')!.delete(0)
  expect(batch(data)).toMatchObject({ start: 1, end: 2, opening: 1100, skipped: 1 })
  expect(createBatch(data, ' ', 1)).toBe('inputs')
  expect(createBatch(data, 'x', 10000)).toBe('inputs')
  data.schedules = [{ time: 3, weights: new Map([['A', 1]]) }]
  expect(createBatch(data, 'x', 1)).toBe('data')
  data.schedules = [
    {
      time: 0,
      weights: new Map([
        ['A', 0.8],
        ['B', 0.9],
      ]),
    },
  ]
  expect(createBatch(data, 'x', 1)).toBe('weights')
  data.schedules = []
  data.selected[1].snapshot.currency = 'USD'
  expect(createBatch(data, 'x', 1)).toBe('data')
  data.selected[1].snapshot.currency = 'CNY'
  data.selected[1].snapshot.accountId = 'B'
  expect(createBatch(data, 'x', 1)).toBe('data')
})
