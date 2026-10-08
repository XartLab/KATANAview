import { describe, expect, it } from 'vitest'
import { chartRule, footprintOptions, priceStep, tpoOptions, tradesFor } from './shared'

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

describe('价格步长（价位合并）', () => {
  it('最小价位按价格精度，乘价位合并；精度还不知道时没有', () => {
    expect(priceStep({}, 1)).toBe(0.1)
    expect(priceStep({ priceMerge: '10' }, 1)).toBe(1)
    expect(priceStep({ priceMerge: '25' }, 1)).toBe(2.5)
    expect(priceStep({ priceMerge: '5' }, 2)).toBe(0.05)
    expect(priceStep({ priceMerge: '10' }, null)).toBeNull()
    expect(footprintOptions({ priceMerge: '10' }, 1).tickSize).toBe(1)
  })
})

describe('TPO 的设置', () => {
  it('默认照 TradingView：1 天、价值区 70%、初始平衡 2 块、字母、合并、自动行高', () => {
    expect(tpoOptions({})).toEqual({ period: 'day', sessionStart: 0, rows: null, valueArea: 0.7, initialBalance: 2, display: 'letters', split: false })
  })

  it('改了的照设置；超出范围的夹住', () => {
    expect(tpoOptions({ tpoPeriod: 'week', tpoSessionStart: 30, tpoAutoRows: false, tpoRows: 5, tpoValueArea: 0, tpoInitialBalance: 0, tpoDisplay: 'blocks', tpoSplit: true }))
      .toEqual({ period: 'week', sessionStart: 23, rows: 5, valueArea: 0.01, initialBalance: 0, display: 'blocks', split: true })
  })
})
