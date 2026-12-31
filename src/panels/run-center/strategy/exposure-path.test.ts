// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { exposurePath } from './exposure-path'

it('按期初权益链接各项贡献，现金不产生收益，回撤从初始净值开始并在新高重置', () => {
  const p = exposurePath(
    [
      [-0.2, 0.4, 0],
      [0, 0, 0.1],
    ],
    [0.5, 0.25],
  )
  expect(p.points.map((x) => x.duration)).toEqual([1, 0, 0])
  expect(p.points[0].drawdown).toBeCloseTo(-0.1)
  expect(p.gains[0]).toBeCloseTo(0.08)
  expect(p.gains[1]).toBeCloseTo(0.027)
  expect(p.total).toBeCloseTo(0.107)
  expect(p.gains[0] + p.gains[1]).toBeCloseTo(p.total)
})
