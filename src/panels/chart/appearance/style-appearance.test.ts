// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { textOf } from '../../../i18n/text'
import { emptyConfig, resolveSettings, setSetting } from '../../kit/config'
import { settingsObjects } from '../../kit/settings/settings-model'
import { chartSpec } from '../spec'
import {
  lastPriceFields,
  LAST_PRICE_FORMATS,
  lastPriceShown,
  lineChartFields,
  PREV_CLOSE_PARTS,
  prevCloseFields,
  prevCloseShown,
  styleOptions,
  SYMBOL_LABEL_PARTS,
  symbolLabelParts,
} from './style-appearance'

const defaults = resolveSettings(chartSpec, {})

describe('线类图与最新价设置 → 引擎选项', () => {
  it('默认设置换成的选项，跟加这些设置之前图上画的一样：线类图 2px 跟 colors.line（null）、现价线跟涨跌色（null）、虚线', () => {
    expect(styleOptions(defaults)).toEqual({
      colors: { lineSeries: null, lastPrice: null, baselineUp: null, baselineDown: null, doji: null },
      lineWidth: 2,
      lineOpacity: 1,
      candleDirection: 'openClose',
      ohlcBars: { width: null, openTick: true, closeTick: true },
      lastPrice: { lineStyle: 'dashed', format: 'scale' },
    })
    // 空设置（老存档里没有这些键）也一样。
    expect(styleOptions({})).toEqual(styleOptions(defaults))
  })

  it('线类图透明度、基线图颜色、K 线着色方式、美国线：取整夹范围，认不得的值回到默认', () => {
    const opacity = (value: unknown) => styleOptions({ ...defaults, lineChartOpacity: value }).lineOpacity
    expect(opacity(50)).toBe(0.5)
    expect(opacity(0)).toBe(0)
    expect(opacity(250)).toBe(1)
    expect(opacity('abc')).toBe(1)
    const colors = styleOptions({
      ...defaults,
      baselineUpColor: '#00ccff',
      baselineDownColor: '#ff00ff',
      barsDoji: '#ffcc00',
    }).colors
    expect(colors).toMatchObject({ baselineUp: '#00ccff', baselineDown: '#ff00ff', doji: '#ffcc00' })
    const direction = (value: unknown) => styleOptions({ ...defaults, candleDirection: value }).candleDirection
    expect(direction('prevClose')).toBe('prevClose')
    expect(direction('nope')).toBe('openClose')
    const bars = (patch: Record<string, unknown>) => styleOptions({ ...defaults, ...patch }).ohlcBars
    expect(bars({ barsWidth: 1 })).toEqual({ width: null, openTick: true, closeTick: true })
    expect(bars({ barsWidth: 3.4, barsOpenTick: false })).toEqual({ width: 3, openTick: false, closeTick: true })
    expect(bars({ barsWidth: 9 }).width).toBe(4)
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
    expect(both.colors).toMatchObject({ lineSeries: '#336699', lastPrice: '#ffcc00' })
  })
})

describe('线类图与最新价设置页', () => {
  const sections = () => settingsObjects(chartSpec, emptyConfig(), () => '')[0].tabs

  it('线类图的颜色与线宽在「样式」里、涨跌色后面；最新价的颜色与线型在「价格轴」里、紧挨着「商品代码」', () => {
    const keys = (id: string) =>
      sections()
        .find((section) => section.id === id)!
        .groups.flatMap((group) => group.fields)
        .map((field) => field.key)
    const style = keys('style')
    expect(style.slice(style.indexOf('downWick') + 1, style.indexOf('downWick') + 3)).toEqual([
      'lineChartColor',
      'lineChartWidth',
    ])
    const axis = keys('priceAxis')
    expect(axis.slice(axis.indexOf('symbolLabel'), axis.indexOf('symbolLabel') + 3)).toEqual([
      'symbolLabel',
      'lastPriceColor',
      'lastPriceStyle',
    ])
    expect(lineChartFields.map((field) => field.key)).toEqual([
      'lineChartColor',
      'lineChartWidth',
      'lineChartOpacity',
      'baselineAtPrevClose',
      'baselineUpColor',
      'baselineDownColor',
    ])
    expect(lastPriceFields.map((field) => field.key)).toEqual([
      'symbolLabel',
      'lastPriceColor',
      'lastPriceStyle',
      'lastPriceFormat',
    ])
    // 前一天收盘的颜色紧挨着「前一天收盘」。
    expect(axis.slice(axis.indexOf('prevClose'), axis.indexOf('prevClose') + 2)).toEqual([
      'prevClose',
      'prevCloseColor',
    ])
    expect(prevCloseFields.map((field) => field.key)).toEqual(['prevClose', 'prevCloseColor'])
  })

  it('前一天收盘是「值 / 线形图」多选下拉（照 TradingView），默认什么都不选写「隐藏」；旧的昨收键不再是设置项', () => {
    const field = chartSpec.fields.find((item) => item.key === 'prevClose')
    expect(field).toMatchObject({
      label: { message: '前一天收盘' },
      type: 'multi',
      default: [],
      dropdown: { empty: { message: '隐藏' } },
      options: [
        ['value', { message: '值' }],
        ['line', { message: '线形图' }],
      ],
    })
    expect(chartSpec.fields.find((item) => item.key === 'prevCloseColor')?.label).toMatchObject({
      message: '前一天收盘颜色',
    })
    expect(PREV_CLOSE_PARTS.map(([id]) => id)).toEqual(['value', 'line'])
    expect(chartSpec.fields.some((item) => item.key === 'axisPrevClose')).toBe(false)
    // 旧存档里的旧键直接丢掉，按默认读（不保留兼容层）。
    expect(resolveSettings(chartSpec, { axisPrevClose: 'both' })).toEqual(defaults)
    expect('axisPrevClose' in defaults).toBe(false)
  })

  it('前一天收盘 → 引擎：值是标签，线形图是横线，两个都勾才是 both；默认、不是列表都当隐藏', () => {
    expect(prevCloseShown(defaults)).toBe('off')
    expect(prevCloseShown({})).toBe('off')
    const shown = (prevClose: unknown) => prevCloseShown({ prevClose })
    expect(shown(['value'])).toBe('label')
    expect(shown(['line'])).toBe('line')
    expect(shown(['value', 'line'])).toBe('both')
    expect(shown(['bogus'])).toBe('off')
    expect(shown('both')).toBe('off')
  })

  it('商品代码是「名称 / 值 / 线形图」多选下拉（照 TradingView），默认值、线形图，一个都没选写「隐藏」；旧的最新价键不再是设置项', () => {
    const field = chartSpec.fields.find((item) => item.key === 'symbolLabel')
    expect(field).toMatchObject({
      type: 'multi',
      default: ['value', 'line'],
      dropdown: { empty: { message: '隐藏' } },
      options: [
        ['name', { message: '名称' }],
        ['value', { message: '值' }],
        ['line', { message: '线形图' }],
      ],
    })
    expect(SYMBOL_LABEL_PARTS.map(([id]) => id)).toEqual(['name', 'value', 'line'])
    for (const old of ['axisLastPrice', 'lastPriceName'])
      expect(chartSpec.fields.some((item) => item.key === old)).toBe(false)
    // 旧存档里的旧键直接丢掉，按默认读（不保留兼容层）。
    expect(resolveSettings(chartSpec, { axisLastPrice: 'off', lastPriceName: true })).toEqual(defaults)
    expect('axisLastPrice' in defaults).toBe(false)
  })

  it('商品代码 → 引擎：值是标签，线形图是横线，名称带在标签上；两个同时开才是 both；「现价线」关了全不画', () => {
    expect(symbolLabelParts(defaults)).toEqual({ name: false, value: true, line: true })
    expect(symbolLabelParts({})).toEqual({ name: false, value: true, line: true })
    expect(lastPriceShown(defaults)).toEqual({ label: 'both', line: true })
    const shown = (symbolLabel: unknown, priceLine?: boolean) => lastPriceShown({ symbolLabel, priceLine })
    expect(shown(['value'])).toEqual({ label: 'label', line: false })
    expect(shown(['line'])).toEqual({ label: 'line', line: true })
    expect(shown([])).toEqual({ label: 'off', line: false })
    expect(shown(['name'])).toEqual({ label: 'off', line: false })
    expect(shown(['name', 'value', 'line'])).toEqual({ label: 'both', line: true })
    expect(shown(['value', 'line'], false)).toEqual({ label: 'off', line: false })
    expect(symbolLabelParts({ symbolLabel: ['name', 'bogus'] })).toEqual({ name: true, value: false, line: false })
    // 不是列表（Agent、导入的模板塞了别的）按默认读。
    expect(lastPriceShown({ symbolLabel: 'both' })).toEqual({ label: 'both', line: true })
  })

  it('最新价标签的数字：「根据坐标值 / 价格和百分比值」（TradingView 的名字），不认识的（含旧的「价格」）回到根据坐标值', () => {
    const format = (value: unknown) => styleOptions({ ...defaults, lastPriceFormat: value }).lastPrice.format
    expect(format('priceAndPercent')).toBe('priceAndPercent')
    expect(format('scale')).toBe('scale')
    expect(format('price')).toBe('scale')
    expect(format('percent')).toBe('scale')
    expect(LAST_PRICE_FORMATS.map(([, label]) => textOf(label))).toEqual(['根据坐标值', '价格和百分比值'])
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
