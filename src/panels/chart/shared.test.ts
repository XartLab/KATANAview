import { describe, expect, it } from 'vitest'
import { chartRule, tradesFor } from './shared'

const layer = (ref: string) => ({ id: ref, ref, hidden: false })

describe('图表什么时候从逐笔建柱', () => {
  it('足迹图型、或图上有集群统计（隐藏了也算）时，时间柱也从逐笔建，只到日线', () => {
    const time = { barType: 'time', timeframe: 'M5', chartType: 'candles' }
    expect(tradesFor(time, [])).toBeNull()
    expect(chartRule(time, [layer('rsi')])).toBeNull()
    expect(tradesFor({ ...time, chartType: 'footprint' }, [])).toBe('足迹')
    expect(tradesFor(time, [{ ...layer('cluster-statistics'), hidden: true }])).toBe('集群统计')
    expect(chartRule(time, [layer('cluster-statistics')])).toEqual({ type: 'time', ms: 5 * 60_000 })
    expect(chartRule({ ...time, timeframe: 'W' }, [layer('cluster-statistics')])).toBeNull()
  })
})
