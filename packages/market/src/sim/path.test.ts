// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { minuteExtremes, minuteNodes, secondPath } from './path'

const SEED = 0x51a1
const FIRST = 1_000_000
const COUNT = 3000

describe('价格路径的秒点', () => {
  const nodes = minuteNodes(SEED, FIRST, FIRST + COUNT)
  const out = new Float64Array(61)

  it('首尾是分钟节点，最高、最低正好是这一分钟抽到的极值', () => {
    for (let m = 0; m < 200; m += 1) {
      secondPath(SEED, FIRST + m, nodes[m], nodes[m + 1], out)
      const { high, low } = minuteExtremes(SEED, FIRST + m, nodes[m], nodes[m + 1])
      expect([out[0], out[60]]).toEqual([nodes[m], nodes[m + 1]])
      expect(Math.max(...out)).toBe(high)
      expect(Math.min(...out)).toBe(low)
    }
  })

  // 一秒的标准差是 1/√60。纯布朗运动 60 步里最大的一步，99% 的分钟不到 3.6 个标准差；拉伸会放大一些，但不该拽出尖刺。
  it('平顺：不会只把一两秒拽出去成一根尖刺', () => {
    const jumps: number[] = []
    for (let m = 0; m < COUNT; m += 1) {
      secondPath(SEED, FIRST + m, nodes[m], nodes[m + 1], out)
      let jump = 0
      for (let i = 0; i < 60; i += 1) jump = Math.max(jump, Math.abs(out[i + 1] - out[i]) * Math.sqrt(60))
      jumps.push(jump)
    }
    jumps.sort((a, b) => a - b)
    expect(jumps[Math.floor(0.99 * (COUNT - 1))]).toBeLessThan(6)
    expect(jumps[COUNT - 1]).toBeLessThan(10)
  })
})
