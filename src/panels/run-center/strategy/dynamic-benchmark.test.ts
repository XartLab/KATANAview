// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dynamicBenchmark } from './dynamic-benchmark'

const target = (time: number, symbol: string, weight = 1) => ({ time, weights: new Map([[symbol, weight]]) })
const prices = new Map([
  [
    'A',
    new Map([
      [1, '10'],
      [2, '20'],
      [3, '30'],
      [4, '15'],
    ]),
  ],
  [
    'B',
    new Map([
      [2, '1'],
      [3, '5'],
      [4, '10'],
    ]),
  ],
])

it('先算原持仓收益，再使用已经生效的权重，现金不随资产漂移', () => {
  const r = dynamicBenchmark([0, 1, 2, 3, 4], prices, [target(2.5, 'B'), target(1, 'A', 0.5)])
  expect(r.values).toEqual([null, 0, 0.5, 1, 3])
  expect(r.weights[2].get('A')).toBeCloseTo(2 / 3)
  expect(r.weights[3].get('B')).toBe(1)
  expect(r.changes).toBe(1)
})

it('缺报价时整笔调仓暂缓，恢复后用原份额核算，不重置基准', () => {
  const gaps = new Map(prices)
  gaps.set(
    'B',
    new Map([
      [2, '0'],
      [3, '5'],
      [4, '10'],
    ]),
  )
  const r = dynamicBenchmark([1, 2, 3, 4], gaps, [target(1, 'A'), target(2, 'B')])
  expect(r.values).toEqual([0, null, 2, 5])
  expect(r.weights[1].size).toBe(0)
  expect(r.changes).toBe(1)
})

it('无效权重不建仓，下一份有效计划从零开始', () => {
  const r = dynamicBenchmark([1, 2, 3], prices, [target(1, 'A', 1.2), target(2, 'A', -0.1), target(3, 'B')])
  expect(r.values).toEqual([null, null, 0])
  expect(r.changes).toBe(0)
})
