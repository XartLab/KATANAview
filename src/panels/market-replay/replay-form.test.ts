import { SIM_EPOCH } from '@katanaview/market'
import { describe, expect, it } from 'vite-plus/test'
import { clockText, defaultStart, fromInput, progressOf, startProblem, toInput } from './replay-form'

const NOW = Date.UTC(2026, 9, 8, 3, 0, 30)

describe('市场回放面板的时刻', () => {
  it('输入框按 UTC 读写，到分钟；默认一小时前', () => {
    expect(toInput(defaultStart(NOW))).toBe('2026-10-08T02:00')
    expect(fromInput('2026-10-08T02:00')).toBe(Date.UTC(2026, 9, 8, 2))
    expect(fromInput('2026-10-08 02:00')).toBeNull()
    expect(clockText(NOW)).toBe('2026-10-08 03:00:30')
  })

  it('起始时刻要在模拟市场的起点之后、现在之前', () => {
    expect(startProblem(Date.UTC(2026, 9, 8, 2), NOW)).toBeNull()
    expect(startProblem(null, NOW)).toContain('年-月-日')
    expect(startProblem(SIM_EPOCH - 60_000, NOW)).toContain('不能更早')
    expect(startProblem(NOW, NOW)).toBe('要早于现在')
  })

  it('进度：从起点到现在走了多少', () => {
    expect(progressOf(0, 25, 100)).toBe(0.25)
    expect(progressOf(0, 150, 100)).toBe(1)
  })
})
