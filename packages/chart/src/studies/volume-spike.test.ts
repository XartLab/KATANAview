// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HISTORY } from '../../e2e/fixtures/btcusdt-1m'
import { computeStudy, studyDef } from './registry'
import { volumeZScores } from './volume-spike'

// 成交量异动（#591）：数据是录下的 BTCUSDT 1 分钟真实行情（e2e/fixtures/btcusdt-1m.ts，150 根）。
// 期望值在测试里按定义手算（前 N 根、不含这根，总体标准差），不调实现。

const volumes = HISTORY.map((bar) => bar.volume)
const run = (inputs = {}) => computeStudy(studyDef('volume-spike')!, HISTORY, inputs)

/** 手算第 index 根对前 length 根的 z。 */
function handZ(index: number, length = 20) {
  const window = volumes.slice(index - length, index)
  const mean = window.reduce((sum, value) => sum + value, 0) / length
  const variance = window.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / length
  return (volumes[index] - mean) / Math.sqrt(variance)
}

describe('成交量异动', () => {
  it('第 20 根：拿录下的前 20 根量逐个手算', () => {
    // 前 20 根的量（录制数据的原值，千分之一精度）
    const first = [
      7.269, 4.064, 6.117, 16.918, 3.169, 6.47, 9.124, 8.225, 17.481, 5.173, 5.873, 7.898, 2.155, 2.811, 6.649, 4.179,
      2.166, 4.397, 3.643, 2.59,
    ]
    expect(volumes.slice(0, 20)).toEqual(first)
    expect(volumes[20]).toBe(4.878)
    const mean = 126.371 / 20
    let squares = 0
    for (const value of first) squares += (value - mean) ** 2
    const expected = (4.878 - mean) / Math.sqrt(squares / 20)
    expect(expected).toBeCloseTo(-0.347, 3)
    expect(run().plots[0].values[20]).toBeCloseTo(expected, 10)
  })

  it('放量的几根与一根普通的：z 跟手算一致', () => {
    const z = run().plots[0].values
    for (const index of [24, 27, 53, 90, 100]) expect(z[index], `第 ${index} 根`).toBeCloseTo(handZ(index), 10)
    // 第 90 根约 3.9 个标准差，第 100 根不到阈值
    expect(handZ(90)).toBeGreaterThan(3.8)
    expect(handZ(100)).toBeLessThan(2.5)
  })

  it('不够 N 根的那几根是 null；回看根数改了跟着变', () => {
    const z = run().plots[0].values
    expect(z.slice(0, 20)).toEqual(new Array(20).fill(null))
    expect(z[20]).not.toBeNull()
    const short = run({ length: 5 }).plots[0].values
    expect(short.slice(0, 5)).toEqual(new Array(5).fill(null))
    expect(short[5]).toBeCloseTo(handZ(5, 5), 10)
  })

  it('前 N 根量全一样（标准差 0）时没有值', () => {
    // 录下的第一根的量重复 4 次：只用来走标准差为 0 的分支
    expect(volumeZScores(new Array(4).fill(volumes[0]), 3)).toEqual([null, null, null, null])
  })

  it('只有 z ≥ 阈值的根有标记，写几个标准差；副图柱过阈值换颜色', () => {
    const expected = volumes.map((_, index) => index).filter((index) => index >= 20 && handZ(index) >= 2.5)
    expect(expected).toEqual([24, 27, 53, 71, 88, 90, 121, 144, 146])
    const output = run()
    const shapes = output.marks!.shapes!
    expect(shapes.map((shape) => shape.index)).toEqual(expected)
    expect(shapes[0]).toEqual({ index: 24, position: 'above', shape: 'circle', color: '#e85a12', text: '2.9σ' })
    const colors = output.plots[0].colors!
    expect(colors.slice(0, 20)).toEqual(new Array(20).fill(null))
    for (let index = 20; index < HISTORY.length; index++)
      expect(colors[index], `第 ${index} 根`).toBe(expected.includes(index) ? '#e85a12' : 'rgba(237,230,214,0.35)')
    expect(output.levels).toEqual([{ value: 2.5, color: 'rgba(237,230,214,0.35)', dashed: true }])
  })

  it('阈值调高标记变少；标记可以放到 K 线下方；关了副图柱只剩标记', () => {
    expect(
      run({ threshold: 3.6 })
        .marks!.shapes!.map((shape) => shape.index)
        .sort((a, b) => a - b),
    ).toEqual([53, 90])
    expect(new Set(run({ position: 'below' }).marks!.shapes!.map((shape) => shape.position))).toEqual(
      new Set(['below']),
    )
    const quiet = run({ histogram: false })
    expect([quiet.plots, quiet.levels]).toEqual([[], []])
    expect(quiet.marks!.shapes).toHaveLength(9)
  })
})
