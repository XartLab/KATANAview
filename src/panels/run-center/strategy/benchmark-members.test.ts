// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { memberSample, parseMembersCsv } from './benchmark-members'
import { dynamicBenchmark } from './dynamic-benchmark'

const symbols = ['A', 'B', 'C']
const start = '2026-01-02T00:00:00Z'
const change = '2026-01-03T00:00:00Z'
const csv = (rows: string[]) => parseMembersCsv(['time,symbol,action', ...rows].join('\n'), symbols)

it('按生效时间排序，同刻增删统一等权，变更前收益按原持仓计算', () => {
  const targets = csv([`${change},C,add`, `${start},A,add`, `${change},A,remove`, `${start},B,add`])
  expect([...targets[0].weights]).toEqual([
    ['A', 0.5],
    ['B', 0.5],
  ])
  expect([...targets[1].weights]).toEqual([
    ['B', 0.5],
    ['C', 0.5],
  ])
  expect(targets[1]).toMatchObject({ added: ['C'], removed: ['A'] })
  const t = Date.parse(start),
    u = Date.parse(change)
  const prices = new Map([
    [
      'A',
      new Map([
        [t, '10'],
        [u, '20'],
      ]),
    ],
    [
      'B',
      new Map([
        [t, '10'],
        [u, '10'],
      ]),
    ],
    ['C', new Map([[u, '5']])],
  ])
  expect(dynamicBenchmark([t, u], prices, targets).values).toEqual([0, 0.5])
})

it('样例带 BOM 可直接导入，最后一项移除后留现金', () => {
  const rows = parseMembersCsv('\uFEFF' + memberSample(['A'], Date.parse(change)), symbols)
  expect(rows[1].weights.size).toBe(0)
})

it('未知成分、重复增删、无时区和同刻冲突均拒绝整份导入', () => {
  for (const rows of [
    [`${start},D,add`],
    [`${start},A,remove`],
    [`${start},A,add`, `${change},A,add`],
    [`${start},A,add`, '2026-01-02T08:00:00+08:00,A,remove'],
    ['2026-01-02T00:00:00,A,add'],
  ])
    expect(() => csv(rows)).toThrow()
})
