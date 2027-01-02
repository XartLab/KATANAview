// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { nearestCurve, versionCurves } from './version-curves'

const result = (equity: (number | null)[]) => ({ cell: { net: 0, trades: 1, drawdown: 0 }, equity, capital: 100 })

test('曲线从本金算盈亏，缺的那根接着上一根，保本线一定在画面里', () => {
  const { curves, low, high } = versionCurves([result([100, null, 130]), null, result([100, 110, 120])])
  expect(curves).toEqual([[0, 0, 30], null, [0, 10, 20]])
  expect([low, high]).toEqual([0, 30])
})

test('点图认最近的那条线', () => {
  const view = versionCurves([result([100, 110, 130]), null, result([100, 90, 70])])
  expect(nearestCurve(view, 1, 0.95)).toBe(0)
  expect(nearestCurve(view, 1, 0.1)).toBe(2)
  expect(nearestCurve(versionCurves([null]), 0.5, 0.5)).toBe(null)
})
