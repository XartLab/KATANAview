// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from '../../i18n/text'
import { msg } from '@lingui/core/macro'
import type { AxisLabelMode, ChartColors, ChartOptions } from '@katanaview/chart'
import type { FieldSpec } from '../kit/types'
import { clamped, colorOrNull, LINE_STYLES } from './canvas-appearance'
import { LIMIT_LINE_PARTS } from './limit-lines'

// 设置 › 样式的线类图颜色与线宽、设置 › 价格轴的最新价颜色与线型。
// 照 TradingView 的 Chart settings（2026-10-10 读自
// https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ ）：Symbol 页「调颜色、透明度、宽度」，
// Scales and lines 里品种的价格标签与线「能调格式、显隐、颜色」。帮助页没列取值：线宽 1–4px、线型三种沿用画布页十字线的取值
// （TradingView 界面上线宽 1–4、实线 / 虚线 / 点线，见 canvas-appearance.ts）。
// 照 ATAS 的 Visual settings（对齐表 docs/parity/atas-x.md 第 2.89、2.95 行，2026-10-09 读自
// https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart ；2026-10-10 这页没能重新打开，没有再核对）：
// Line Chart 能改 Color；Current Price 能改 Color、Dash Style、Width、Extend Price Line。这里补了颜色和线型，线宽（现价线固定 1px）与延伸没做。
// 最新价标签的数字、前一天收盘，照 TradingView 价格轴设置里的 Symbol 一行和 Previous day close price（对齐表第 4.24、4.26 行；
// 帮助中心 Chart settings 页 2026-10-16 没能打开，选项名与形状以 2026-10-15 在 cn.tradingview.com 的实测为准，默认值待核对）。
// 「商品代码」是 TradingView 坐标和线条页里的一个多选下拉，选项「名称 / 值 / 线形图」，触发器写已选项、一个都没选写「隐藏」
// （2026-10-15 在 cn.tradingview.com 实测，#294 的评论；那次读到的「值, 线形图」是那个账户当前的值，不是出厂默认）：
// 名称 = 价格轴上写品种名，值 = 价格轴上的最新价标签，线形图 = 最新价横线。名称与值都勾：品种名带在最新价标签上；只勾名称：最新价那一行画一块只写品种名的标签
// （图表包 lastPrice.name，颜色与位置同最新价标签）。TradingView 里名称与值都勾时画成一块还是两块标签没有看到，待核对。
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）。
// 默认值就是加这些设置之前图上画的样子（线类图主题橙、2px；现价线跟最新一根的涨跌色、虚线），
// 所以默认设置下引擎拿到的选项跟以前一样（style-appearance.test.ts 对着以前的值断言）。

const DEFAULT = { lineWidth: 2, lineOpacity: 100, lastPriceStyle: 'dashed', lastPriceFormat: 'scale' } as const

/**
 * 最新价标签上的数字：下拉写「根据坐标值」或「价格和百分比值」，名字照 TradingView（2026-10-15 在 cn.tradingview.com 实测，#294 的评论）。
 * 意思照 TradingView 博客「Percentage & Price Value is now displayed on the chart」（2018-10-10，2026-10-16 读自
 * https://tradingview.com/blog/en/show-last-price-and-percentage-value-9239 ）：「价格和百分比值」在价格标签上同时写价格与百分比，
 * 百分比是可见范围第一根收盘到现价的涨跌，不用把价格轴切成百分比；「根据坐标值」按价格轴写（百分比、以 100 为基准的轴上写那个轴的值）。
 */
export const LAST_PRICE_FORMATS = [
  ['scale', msg`根据坐标值`],
  ['priceAndPercent', msg`价格和百分比值`],
] as const satisfies readonly (readonly [ChartOptions['lastPrice']['format'], Text])[]

/** 商品代码（最新价）的三个部分：标签上的品种名、价格轴上的最新价标签、最新价横线。 */
export const SYMBOL_LABEL_PARTS = [
  ['name', msg`名称`],
  ['value', msg`值`],
  ['line', msg`线形图`],
] as const satisfies readonly (readonly [string, Text])[]
export type SymbolLabelPart = (typeof SYMBOL_LABEL_PARTS)[number][0]
/** 出厂：价格轴上有最新价标签和横线，标签上不带品种名（跟加这项设置之前图上画的一样）。 */
const DEFAULT_SYMBOL_LABEL: readonly SymbolLabelPart[] = ['value', 'line']

/** 设置里「商品代码」勾了哪几部分（设置里没有、不是列表按默认；列表里认不得的项丢掉）。 */
export function symbolLabelParts(settings: Record<string, unknown>): Record<SymbolLabelPart, boolean> {
  const chosen = Array.isArray(settings.symbolLabel) ? settings.symbolLabel : DEFAULT_SYMBOL_LABEL
  return { name: chosen.includes('name'), value: chosen.includes('value'), line: chosen.includes('line') }
}

/**
 * 「商品代码」换成引擎的最新价选项：标签（值）与横线（线形图）各自开关，凑成引擎的 off / label / line / both；设置 › 来源的「现价线」关了，
 * 标签和线都不画（一直如此）。line：引擎里横线另有一个总开关，跟「现价线」和线形图一起。
 */
export function lastPriceShown(settings: Record<string, unknown>): { label: AxisLabelMode; line: boolean } {
  if (settings.priceLine === false) return { label: 'off', line: false }
  const { value, line } = symbolLabelParts(settings)
  return { label: value && line ? 'both' : value ? 'label' : line ? 'line' : 'off', line }
}

/** 线类图：折线、带标记折线、阶梯线、面积图。基线图用涨跌色，不在其中。 */

/** 设置 › 样式，放在涨跌色的后面。 */
export const lineChartFields: FieldSpec[] = [
  {
    key: 'lineChartColor',
    label: msg`线类图颜色`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({
      message: '折线、带标记折线、阶梯线、面积图的线、面积和最新点的脉冲；留空用主题的橙色',
      context: 'tooltip',
    }),
  },
  {
    key: 'lineChartWidth',
    label: msg`线类图线宽`,
    tab: 'style',
    type: 'number',
    default: DEFAULT.lineWidth,
    min: 1,
    max: 4,
    unit: 'px',
    tip: msg({ message: '折线、带标记折线、阶梯线、面积图的线宽', context: 'tooltip' }),
  },
  {
    key: 'lineChartOpacity',
    label: msg`线类图透明度`,
    tab: 'style',
    type: 'number',
    default: DEFAULT.lineOpacity,
    min: 0,
    max: 100,
    unit: '%',
    tip: msg({
      message:
        '折线、带标记折线、阶梯线、面积图的线、面积、标记的不透明度，100% 是不透明（照 TradingView 线类图的「透明度」）',
      context: 'tooltip',
    }),
  },
  {
    key: 'baselineAtPrevClose',
    label: msg`昨收为基准`,
    hint: msg({
      message: '基线图的基准线画在行情里交易所给的昨收上，价格轴围绕它上下对称（A 股的分时）',
      context: 'tooltip',
    }),
    tab: 'style',
    type: 'bool',
    default: false,
    requires: 'priceLimit',
    tip: msg({
      message:
        '昨收是行情里交易所给的那个价（除权日是除权参考价），不从 K 线推；行情没给昨收时回到基线在窗格正中。只在基线图下起作用',
      context: 'tooltip',
    }),
  },
  {
    key: 'baselineUpColor',
    label: msg`基线图上涨线色`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '基线图零线以上的线与面积；留空跟上涨实体的颜色', context: 'tooltip' }),
  },
  {
    key: 'baselineDownColor',
    label: msg`基线图下跌线色`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '基线图零线以下的线与面积；留空跟下跌实体的颜色', context: 'tooltip' }),
  },
]

/**
 * K 线着色方式（照 ATAS 的 Candle Direction Mode，8.0.12 起有多种模式；对齐表 docs/parity/atas-x.md 第 2.8 行，帮助中心「Visual settings」页没写
 * 全部模式的名字，这里只做两种能从价格直接判出来的：开收比较、收盘比上一根收盘，其余待核对）。
 */
export const CANDLE_DIRECTIONS = [
  ['openClose', msg`收盘比开盘`],
  ['prevClose', msg`收盘比上一根收盘`],
] as const satisfies readonly (readonly [ChartOptions['candleDirection'], Text])[]

/**
 * 美国线、K 线着色、读数与成交量颜色（设置 › 样式）。
 * 照 ATAS 的 Visual settings（2026-10-09 读自 https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart ）：
 * Main 里的 OHLC Color、Candles Direction Mode，Bars 里的 Bar Width、Doji 色、Show Open/Close；成交量柱的涨跌色照 OpenMarket 的
 * Advanced Settings → Main → Style（对齐表 docs/parity/openmarket.md 第 C62 行，出处 https://openmarket.xyz/learn/charting/themes-and-appearance ）。
 * 帮助页没给线宽的范围，沿用线类图的 1–4px。
 */
export const barStyleFields: FieldSpec[] = [
  {
    key: 'candleDirection',
    label: msg`K 线着色方式`,
    tab: 'style',
    type: 'enum',
    default: 'openClose',
    options: CANDLE_DIRECTIONS,
    tip: msg({
      message:
        '收盘比开盘：收盘不低于开盘算涨；收盘比上一根收盘：收盘不低于上一根的收盘算涨。蜡烛、美国线、高低柱、成交量柱都按它着色（空心蜡烛本来就按上一根收盘）',
      context: 'tooltip',
    }),
  },
  {
    key: 'barsWidth',
    label: msg`美国线线宽`,
    tab: 'style',
    type: 'number',
    default: 1,
    min: 1,
    max: 4,
    unit: 'px',
    tip: msg({ message: '图表类型选「美国线」时竖线与开收短横的粗细', context: 'tooltip' }),
  },
  {
    key: 'barsDoji',
    label: msg`美国线十字星色`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '美国线开盘等于收盘的那根的颜色；留空跟上涨实体的颜色', context: 'tooltip' }),
  },
  {
    key: 'barsOpenTick',
    label: msg`美国线开盘短横`,
    tab: 'style',
    type: 'bool',
    default: true,
    tip: msg({ message: '竖线左边那条，在开盘价上；两条都关只画竖线（高低）', context: 'tooltip' }),
  },
  {
    key: 'barsCloseTick',
    label: msg`美国线收盘短横`,
    tab: 'style',
    type: 'bool',
    default: true,
    tip: msg({ message: '竖线右边那条，在收盘价上；两条都关只画竖线（高低）', context: 'tooltip' }),
  },
  {
    key: 'ohlcColor',
    label: msg`开高低收读数颜色`,
    tab: 'style',
    type: 'color',
    default: '',
    tip: msg({ message: '图例里「开 高 低 收」四个读数的字色；留空用主题的正文色', context: 'tooltip' }),
  },
  {
    key: 'volumeUpColor',
    label: msg`上涨成交量颜色`,
    tab: 'style',
    type: 'color',
    default: '',
    themeVar: '--pnl-up',
    tip: msg({
      message: '成交量柱里涨的那根；留空用上涨实体的颜色压 28% 透明，给了就按这个颜色（不透明）画',
      context: 'tooltip',
    }),
  },
  {
    key: 'volumeDownColor',
    label: msg`下跌成交量颜色`,
    tab: 'style',
    type: 'color',
    default: '',
    themeVar: '--pnl-down',
    tip: msg({
      message: '成交量柱里跌的那根；留空用下跌实体的颜色压 28% 透明，给了就按这个颜色（不透明）画',
      context: 'tooltip',
    }),
  },
]

/** 设置 › 价格轴的最新价：商品代码（标签与线各自开关）、颜色、线型、数字。 */
export const lastPriceFields: FieldSpec[] = [
  {
    key: 'symbolLabel',
    label: msg`商品代码`,
    tab: 'priceAxis',
    type: 'multi',
    default: [...DEFAULT_SYMBOL_LABEL],
    options: SYMBOL_LABEL_PARTS,
    dropdown: { empty: msg`隐藏` },
    tip: msg({
      message:
        '名称：价格轴上写品种名（跟「值」一起勾带在最新价标签上，只勾名称就是一块只写品种名的标签）；值：价格轴上的最新价标签；线形图：最新价横线。都不选就是隐藏',
      context: 'tooltip',
    }),
  },
  {
    key: 'lastPriceColor',
    label: msg`最新价颜色`,
    tab: 'priceAxis',
    type: 'color',
    default: '',
    tip: msg({
      message: '现价线和价格轴上现价标签的颜色；留空跟涨跌：最新一根涨用上涨色、跌用下跌色',
      context: 'tooltip',
    }),
  },
  {
    key: 'lastPriceStyle',
    label: msg`最新价线型`,
    tab: 'priceAxis',
    type: 'enum',
    default: DEFAULT.lastPriceStyle,
    options: LINE_STYLES,
    tip: msg({ message: '现价线的线型；上面的「商品代码」选了「线形图」才看得到', context: 'tooltip' }),
  },
  {
    key: 'lastPriceFormat',
    label: msg`最新价数字`,
    tab: 'priceAxis',
    type: 'enum',
    default: DEFAULT.lastPriceFormat,
    options: LAST_PRICE_FORMATS,
    tip: msg({
      message:
        '根据坐标值：价格轴是百分比或以 100 为基准时，标签写那个轴上的值；价格和百分比值：标签上写价格，下面再写一行百分比（可见范围第一根收盘到现价的涨跌），不用把价格轴切成百分比',
      context: 'tooltip',
    }),
  },
]

/**
 * 前一天收盘（TradingView 的 Previous day close price，设置里叫「前一天收盘」）的两个部分：价格轴上的标签（值）、横线（线形图）。
 * 形状照 TradingView 的多选下拉「值 / 线形图」加颜色，一个都没选写「隐藏」（2026-10-15 在 cn.tradingview.com 实测，#294 的评论）。
 */
export const PREV_CLOSE_PARTS = [
  ['value', msg`值`],
  ['line', msg`线形图`],
] as const satisfies readonly (readonly [string, Text])[]

/** 设置里「前一天收盘」勾了哪几部分，凑成引擎的 off / label / line / both。设置里没有、不是列表都当隐藏（默认就是隐藏，跟加这项之前一样）。 */
export function prevCloseShown(settings: Record<string, unknown>): AxisLabelMode {
  const chosen = Array.isArray(settings.prevClose) ? settings.prevClose : []
  const value = chosen.includes('value')
  const line = chosen.includes('line')
  return value && line ? 'both' : value ? 'label' : line ? 'line' : 'off'
}

/** 设置 › 价格轴：前一天收盘（标签、横线各自开关）和它的颜色。 */
export const prevCloseFields: FieldSpec[] = [
  {
    key: 'prevClose',
    label: msg`前一天收盘`,
    tab: 'priceAxis',
    type: 'multi',
    default: [],
    options: PREV_CLOSE_PARTS,
    dropdown: { empty: msg`隐藏` },
    tip: msg({
      message:
        '前一天最后一根的收盘价：值是价格轴上的标签（写「昨收」），线形图是横线，都不选就是隐藏。前一天按 UTC 0 点切（交易所日历 #193 之后再改）；3 日以上的周期没有',
      context: 'tooltip',
    }),
  },
  {
    key: 'prevCloseColor',
    label: msg`前一天收盘颜色`,
    tab: 'priceAxis',
    type: 'color',
    default: '',
    tip: msg({ message: '前一天收盘的线和价格轴标签的颜色；留空用主题的次要文字色', context: 'tooltip' }),
  },
]

/**
 * 设置 › 价格轴：涨跌停价线（#458，limit-lines.ts）。形状同「前一天收盘」：值（价格轴标签）、线形图（横线）多选，加一个颜色。
 * 只在品种的交易规则设了涨跌幅时显示（requires）。颜色留空：涨停线用涨色、跌停线用跌色。
 */
export const limitLineFields: FieldSpec[] = [
  {
    key: 'limitLines',
    label: msg`涨跌停价`,
    tab: 'priceAxis',
    type: 'multi',
    default: [],
    options: LIMIT_LINE_PARTS,
    dropdown: { empty: msg`隐藏` },
    requires: 'priceLimit',
    tip: msg({
      message:
        '涨停价和跌停价：值是价格轴上的标签，线形图是横线，都不选就是隐藏。价按交易规则的涨跌幅乘行情里交易所给的昨收算（除权日是除权参考价），取整到最小变动价位；新股不设涨跌幅的那几天不画',
      context: 'tooltip',
    }),
  },
  {
    key: 'limitLinesColor',
    label: msg`涨跌停价颜色`,
    tab: 'priceAxis',
    type: 'color',
    default: '',
    requires: 'priceLimit',
    tip: msg({ message: '涨停线、跌停线和价格轴标签的颜色；留空涨停用涨色、跌停用跌色', context: 'tooltip' }),
  },
]

/** 这些设置换成的那部分引擎选项。 */
export type StyleOptions = {
  colors: Pick<ChartColors, 'lineSeries' | 'lastPrice' | 'baselineUp' | 'baselineDown' | 'doji'>
  lineWidth: number
  lineOpacity: number
  candleDirection: ChartOptions['candleDirection']
  ohlcBars: ChartOptions['ohlcBars']
  lastPrice: Pick<ChartOptions['lastPrice'], 'lineStyle' | 'format'>
}

/** 设置 → 引擎选项。颜色留空给 null：引擎里线类图色跟 colors.line（主题橙）、现价色跟最新一根的涨跌色，不在这里重读一遍主题。 */
export function styleOptions(settings: Record<string, unknown>): StyleOptions {
  const barsWidth = Math.round(clamped(settings.barsWidth, 1, 1, 4))
  return {
    colors: {
      lineSeries: colorOrNull(settings.lineChartColor),
      lastPrice: colorOrNull(settings.lastPriceColor),
      baselineUp: colorOrNull(settings.baselineUpColor),
      baselineDown: colorOrNull(settings.baselineDownColor),
      doji: colorOrNull(settings.barsDoji),
    },
    lineWidth: Math.round(clamped(settings.lineChartWidth, DEFAULT.lineWidth, 1, 4)),
    lineOpacity: clamped(settings.lineChartOpacity, DEFAULT.lineOpacity, 0, 100) / 100,
    candleDirection: CANDLE_DIRECTIONS.find(([id]) => id === settings.candleDirection)?.[0] ?? 'openClose',
    // 线宽 1 就是以前的细线（引擎按设备像素取整），给 null 保持逐像素不变。
    ohlcBars: {
      width: barsWidth === 1 ? null : barsWidth,
      openTick: settings.barsOpenTick !== false,
      closeTick: settings.barsCloseTick !== false,
    },
    lastPrice: {
      lineStyle: LINE_STYLES.find(([id]) => id === settings.lastPriceStyle)?.[0] ?? DEFAULT.lastPriceStyle,
      format: LAST_PRICE_FORMATS.find(([id]) => id === settings.lastPriceFormat)?.[0] ?? DEFAULT.lastPriceFormat,
    },
  }
}
