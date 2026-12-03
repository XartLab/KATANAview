// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { alertOf, filterScan, parseScanConditions, passes, type ScanCondition } from './scan-model'

const row = (values: (number | null)[], previous: (number | null)[]) => ({ symbol: 'X', time: 0, values, previous })

describe('脚本扫描的条件', () => {
  it('高于、低于比这一根；上穿、下穿要前一根在另一边', () => {
    const value = (op: ScanCondition['op'], target: number): ScanCondition => ({
      output: 0,
      op,
      target: { kind: 'value', value: target },
    })
    expect(passes(row([11], [9]), value('above', 10))).toBe(true)
    expect(passes(row([11], [9]), value('below', 10))).toBe(false)
    expect(passes(row([11], [9]), value('crossUp', 10))).toBe(true)
    expect(passes(row([11], [10.5]), value('crossUp', 10))).toBe(false)
    expect(passes(row([9], [10]), value('crossDown', 10))).toBe(true)
    expect(passes(row([null], [10]), value('above', 1))).toBe(false)
  })

  it('比另一个输出：快线上穿慢线（两条线前一根、这一根都看）', () => {
    const cross: ScanCondition = { output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } }
    expect(passes(row([12, 11], [10, 10.5]), cross)).toBe(true)
    expect(passes(row([12, 11], [11, 10.5]), cross)).toBe(false)
    expect(passes(row([12, null], [10, 10.5]), cross)).toBe(false)
  })

  it('全部条件都满足才留；取不到数据的行另交', () => {
    const { hits, failed } = filterScan(
      [row([5], [4]), row([15], [14]), { symbol: 'Y', error: 'no_bars' }],
      [{ output: 0, op: 'above', target: { kind: 'value', value: 10 } }],
    )
    expect(hits.map((hit) => hit.values[0])).toEqual([15])
    expect(failed).toEqual([{ symbol: 'Y', error: 'no_bars' }])
  })

  it('设置里的 JSON：坏的项丢掉', () => {
    const text = JSON.stringify([
      { output: 0, op: 'above', target: { kind: 'value', value: 1 } },
      { output: -1, op: 'above', target: { kind: 'value', value: 1 } },
      { output: 0, op: 'nope', target: { kind: 'value', value: 1 } },
      { output: 1, op: 'crossUp', target: { kind: 'output', index: 0 } },
    ])
    expect(parseScanConditions(text)).toHaveLength(2)
    expect(parseScanConditions('{')).toEqual([])
  })

  it('比数值的条件能挂成价位告警，比输出的不能', () => {
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'value', value: 3 } })).toEqual({
      condition: 'above',
      price: 3,
    })
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } })).toBeNull()
  })
})
