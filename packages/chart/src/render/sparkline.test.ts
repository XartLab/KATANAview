// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Ctx } from './canvas'
import { drawSparkline } from './sparkline'

// 记录型画布：只记路径上的点与描线、填充，不画像素。
function recorder() {
  const calls: { op: string; args: number[]; stroke?: unknown }[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key === 'createLinearGradient') return () => ({ addColorStop: () => {} })
      return (...args: number[]) => calls.push({ op: key, args, stroke: target.strokeStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as Ctx
  return { ctx, calls }
}

const STYLE = { width: 100, height: 20, dpr: 2, color: '#22c55e' }

describe('drawSparkline', () => {
  it('左右铺满、上下按最高最低：最高在上沿、最低在下沿（设备像素）', () => {
    const { ctx, calls } = recorder()
    expect(drawSparkline(ctx, [1, 3, 2], { ...STYLE, fill: false })).toBe(true)
    const path = calls.filter((call) => call.op === 'moveTo' || call.op === 'lineTo').map((call) => call.args)
    // 左右各留圆点的半径 1.75，上下各留 2.5；dpr 2。
    expect(path).toEqual([
      [3.5, 35],
      [100, 5],
      [196.5, 20],
    ])
    expect(calls.filter((call) => call.op === 'stroke')).toEqual([{ op: 'stroke', args: [], stroke: '#22c55e' }])
    // 最后一个点上一个圆点。
    expect(calls.find((call) => call.op === 'arc')?.args.slice(0, 3)).toEqual([196.5, 20, 3.5])
  })

  it('一样高的一列画在正中间', () => {
    const { ctx, calls } = recorder()
    drawSparkline(ctx, [5, 5, 5, 5], { ...STYLE, fill: false })
    const ys = calls.filter((call) => call.op === 'lineTo').map((call) => call.args[1])
    expect(new Set(ys)).toEqual(new Set([20]))
  })

  it('默认先铺面积再描线', () => {
    const { ctx, calls } = recorder()
    drawSparkline(ctx, [1, 2], STYLE)
    const ops = calls.map((call) => call.op).filter((op) => op === 'fill' || op === 'stroke')
    expect(ops).toEqual(['fill', 'stroke', 'fill'])
  })

  it('少于两个数、或有不是有限数的值：什么也不画', () => {
    for (const values of [[], [1], [1, Number.NaN, 2], [1, Infinity]]) {
      const { ctx, calls } = recorder()
      expect(drawSparkline(ctx, values, STYLE)).toBe(false)
      expect(calls).toEqual([])
    }
  })
})
