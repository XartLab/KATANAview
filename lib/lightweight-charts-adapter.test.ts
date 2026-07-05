// LightweightChartsAdapter 形状测试：确认实现完整覆盖 ChartEngineAdapter 契约的每个方法。
// 不测真实渲染（真实渲染需要真 DOM canvas + lightweight-charts 的浏览器环境，超出 node 环境 vitest 范围，
// 由 pnpm dev 真机 QA 覆盖，见 issue #11 REPORT 的 eyeball-QA 项）。
import { describe, expect, it } from 'vitest'
import type { ChartEngineAdapter } from './chart-engine'
import { LightweightChartsAdapter } from './lightweight-charts-adapter'

// ChartEngineAdapter 接口的完整方法名清单，逐个断言存在，防止某次重构悄悄漏掉一个方法
// issue #19 追加 upsertIndicatorSeries/removeIndicatorSeries（指标叠加线增删改）；
// issue #8 收尾追加 applyCandleStyle（K线试点：实心/空心蜡烛切换）
const ADAPTER_METHODS: (keyof ChartEngineAdapter)[] = [
  'create',
  'resize',
  'destroy',
  'setCandles',
  'updateLastCandle',
  'appendCandle',
  'setVolume',
  'applyTheme',
  'onCrosshairMove',
  'upsertIndicatorSeries',
  'removeIndicatorSeries',
  'applyCandleStyle',
]

describe('LightweightChartsAdapter conformance', () => {
  it('implements every ChartEngineAdapter method as a function', () => {
    const adapter = new LightweightChartsAdapter()
    for (const method of ADAPTER_METHODS) {
      expect(typeof adapter[method], `adapter.${method}`).toBe('function')
    }
  })

  it('is assignable to the ChartEngineAdapter type (compile-time conformance)', () => {
    const adapter: ChartEngineAdapter = new LightweightChartsAdapter()
    expect(adapter).toBeInstanceOf(LightweightChartsAdapter)
  })

  it('destroy() before create() does not throw (defensive lifecycle)', () => {
    const adapter = new LightweightChartsAdapter()
    expect(() => adapter.destroy()).not.toThrow()
  })

  it('resize()/setCandles()/updateLastCandle()/appendCandle()/setVolume()/applyTheme() before create() are safe no-ops', () => {
    const adapter = new LightweightChartsAdapter()
    const candle = { time: 0, open: 1, high: 2, low: 0, close: 1.5, volume: 100 }
    expect(() => adapter.resize(100, 100)).not.toThrow()
    expect(() => adapter.setCandles([candle])).not.toThrow()
    expect(() => adapter.updateLastCandle(candle)).not.toThrow()
    expect(() => adapter.appendCandle(candle)).not.toThrow()
    expect(() => adapter.setVolume([candle])).not.toThrow()
    expect(() => adapter.setVolume(null)).not.toThrow()
    expect(() =>
      adapter.applyTheme({ up: '#000', down: '#fff', text: '#999', grid: '#111' }),
    ).not.toThrow()
  })

  it('upsertIndicatorSeries()/removeIndicatorSeries() before create() are safe no-ops', () => {
    const adapter = new LightweightChartsAdapter()
    expect(() =>
      adapter.upsertIndicatorSeries('sma-1:sma', [{ time: 0, value: 10 }], { color: '#fff' }, 'price'),
    ).not.toThrow()
    expect(() => adapter.removeIndicatorSeries('sma-1:sma')).not.toThrow()
    // removing an id that was never added is also a safe no-op
    expect(() => adapter.removeIndicatorSeries('never-added')).not.toThrow()
  })

  it('onCrosshairMove() returns an unsubscribe function that is itself callable', () => {
    const adapter = new LightweightChartsAdapter()
    const unsub = adapter.onCrosshairMove(() => {})
    expect(typeof unsub).toBe('function')
    expect(() => unsub()).not.toThrow()
  })

  it('getSeriesForVendorExtensions() escape hatch returns null before create()', () => {
    const adapter = new LightweightChartsAdapter()
    expect(adapter.getSeriesForVendorExtensions()).toBeNull()
  })

  it('applyCandleStyle() before create() is a safe no-op (series not mounted yet)', () => {
    const adapter = new LightweightChartsAdapter()
    expect(() => adapter.applyCandleStyle('hollow')).not.toThrow()
    expect(() => adapter.applyCandleStyle('solid')).not.toThrow()
  })
})
