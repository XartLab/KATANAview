import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig, resolveSettings, setSetting } from '../kit/config'
import { settingsPages } from '../kit/settings-model'
import { chartSpec } from './spec'
import { lastPriceFields, lineChartFields, prevCloseFields, styleOptions } from './style-appearance'

const defaults = resolveSettings(chartSpec, {})

describe('线类图与最新价设置 → 引擎选项', () => {
  it('默认设置换成的选项，跟加这些设置之前图上画的一样：线类图 2px 跟 colors.line（null）、现价线跟涨跌色（null）、虚线', () => {
    expect(styleOptions(defaults)).toEqual({
      colors: { lineSeries: null, lastPrice: null },
      lineWidth: 2,
      lastPrice: { lineStyle: 'dashed', format: 'scale' },
    })
    // 空设置（老存档里没有这些键）也一样。
    expect(styleOptions({})).toEqual(styleOptions(defaults))
  })

  it('线类图：颜色原样给引擎（留空是 null），线宽取整、夹在 1–4px', () => {
    expect(styleOptions({ ...defaults, lineChartColor: '#336699' }).colors.lineSeries).toBe('#336699')
    expect(styleOptions({ ...defaults, lineChartColor: '' }).colors.lineSeries).toBeNull()
    const width = (value: unknown) => styleOptions({ ...defaults, lineChartWidth: value }).lineWidth
    expect(width(3)).toBe(3)
    expect(width(2.6)).toBe(3)
    expect(width(9)).toBe(4)
    expect(width(0)).toBe(1)
    expect(width('abc')).toBe(2)
  })

  it('现价线：颜色原样给引擎（留空是 null），线型三选一，不认识的回到虚线；线类图的设置互不相干', () => {
    expect(styleOptions({ ...defaults, lastPriceColor: '#ffcc00' }).colors.lastPrice).toBe('#ffcc00')
    expect(styleOptions({ ...defaults, lastPriceColor: '' }).colors.lastPrice).toBeNull()
    const style = (value: unknown) => styleOptions({ ...defaults, lastPriceStyle: value }).lastPrice.lineStyle
    expect(style('solid')).toBe('solid')
    expect(style('dotted')).toBe('dotted')
    expect(style('dashed')).toBe('dashed')
    expect(style('zigzag')).toBe('dashed')
    const both = styleOptions({ ...defaults, lastPriceColor: '#ffcc00', lineChartColor: '#336699' })
    expect(both.colors).toEqual({ lineSeries: '#336699', lastPrice: '#ffcc00' })
  })
})

describe('线类图与最新价设置页', () => {
  const sections = () => settingsPages(chartSpec, emptyConfig(), () => '')[0].sections

  it('线类图的颜色与线宽在「样式」里、涨跌色后面；最新价的颜色与线型在「价格轴」里、紧挨着「最新价」', () => {
    const keys = (id: string) =>
      sections()
        .find((section) => section.id === id)!
        .fields.map((field) => field.key)
    const style = keys('style')
    expect(style.slice(style.indexOf('downWick') + 1, style.indexOf('downWick') + 3)).toEqual([
      'lineChartColor',
      'lineChartWidth',
    ])
    const axis = keys('priceAxis')
    expect(axis.slice(axis.indexOf('axisLastPrice'), axis.indexOf('axisLastPrice') + 3)).toEqual([
      'axisLastPrice',
      'lastPriceColor',
      'lastPriceStyle',
    ])
    expect(lineChartFields.map((field) => field.key)).toEqual(['lineChartColor', 'lineChartWidth'])
    expect(lastPriceFields.map((field) => field.key)).toEqual([
      'lastPriceColor',
      'lastPriceStyle',
      'lastPriceFormat',
      'lastPriceName',
    ])
    // 昨收的颜色紧挨着「昨收」。
    expect(axis.slice(axis.indexOf('axisPrevClose'), axis.indexOf('axisPrevClose') + 2)).toEqual([
      'axisPrevClose',
      'prevCloseColor',
    ])
    expect(prevCloseFields.map((field) => field.key)).toEqual(['prevCloseColor'])
  })

  it('最新价标签的数字：按价格轴或价格，不认识的回到按价格轴', () => {
    const format = (value: unknown) => styleOptions({ ...defaults, lastPriceFormat: value }).lastPrice.format
    expect(format('price')).toBe('price')
    expect(format('scale')).toBe('scale')
    expect(format('percent')).toBe('scale')
  })

  it('键不跟别的设置重名；默认值都在字段的范围里', () => {
    const keys = chartSpec.fields.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const field of [...lineChartFields, ...lastPriceFields])
      if (field.type === 'number') expect(field.default).toBeGreaterThanOrEqual(field.min ?? -Infinity)
  })

  it('改设置存得进去（线宽夹在范围里），非法的线型被拒，设成默认值就不再存', () => {
    const config = emptyConfig()
    const wide = setSetting(chartSpec, config, 'lineChartWidth', 9)
    expect(typeof wide === 'string' ? wide : wide.settings).toEqual({ lineChartWidth: 4 })
    const color = setSetting(chartSpec, config, 'lastPriceColor', '#ffcc00')
    expect(typeof color === 'string' ? color : color.settings).toEqual({ lastPriceColor: '#ffcc00' })
    expect(setSetting(chartSpec, config, 'lastPriceStyle', 'zigzag')).toContain('不合法')
    expect(setSetting(chartSpec, config, 'lineChartWidth', 2)).toBe(config)
    expect(setSetting(chartSpec, config, 'lastPriceStyle', 'dashed')).toBe(config)
  })
})
