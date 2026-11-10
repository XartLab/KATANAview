// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'
import { textOf } from '../../i18n/text'
import { sourceText } from '../kit/label-text'
import type { FieldSpec, Settings } from '../kit/types'
import { CHART_TYPES } from './shared'

// 图表设置窗的版面（#1745）：每个字段放在哪个分类、哪一组、什么顺序，写什么说明。分类与分段照 TradingView 设置窗的目录：
// 品种 · 状态行 · 坐标轴 · 画布 · 交易 · 提醒 · 事件 ｜ 足迹图 · TPO · Order Flow ｜ 绘图。
// 字段的 key 与存档里的值一概不动，这里只换它在窗里的位置与说明（旧的「面板」「来源」两页拆进这些分类，没有合适分类的归画布 › 其他）。
// 说明（tip）是给人读的一句话：这一项是什么、改了会怎样；写之前读过消费这个设置的代码，还没接到图上的写明「还没接到图上」。
// 版面表的顺序就是窗里的顺序：同一分类里组按第一次出现的先后，组里字段按这里的先后；不在表里的字段（周期、最大化的窗格、收藏的图表类型）不进设置窗。

type Place = {
  tab: string
  group: Text
  tip: Text
  label?: Text
  /** 一行里合了两个色块时这一行的名称。 */
  rowLabel?: Text
  pairedWith?: string
  visibleWhen?: FieldSpec['visibleWhen']
}

const chartType = (settings: Readonly<Record<string, unknown>>) =>
  typeof settings.chartType === 'string' ? settings.chartType : 'candles'
/** 蜡烛类（有实体、边框、影线）。 */
const CANDLE_TYPES = ['candles', 'hollow', 'volumeBars', 'heikinAshi']
/** 线类图（折线、带标记折线、阶梯线、面积图）。 */
const LINE_TYPES = ['line', 'lineMarkers', 'step', 'area']
/** 只用涨跌实体色的图型（美国线、柱状、高低、HLC 面积），实体色之外没有边框与影线。出处：packages/chart/src/render/series.ts，2026-11-11 读。 */
const BODY_ONLY_TYPES = ['bars', 'columns', 'highLow', 'hlcArea']
const bodyShown: FieldSpec['visibleWhen'] = (settings) =>
  [...CANDLE_TYPES, ...BODY_ONLY_TYPES].includes(chartType(settings))
const candleShown: FieldSpec['visibleWhen'] = (settings) => CANDLE_TYPES.includes(chartType(settings))
const lineShown: FieldSpec['visibleWhen'] = (settings) => LINE_TYPES.includes(chartType(settings))
const baselineShown: FieldSpec['visibleWhen'] = (settings) => chartType(settings) === 'baseline'
const barsShown: FieldSpec['visibleWhen'] = (settings) => chartType(settings) === 'bars'

const GROUP_0 = msg`图表类型`
const GROUP_1 = msg`K 线样式`
const GROUP_2 = msg`线类样式`
const GROUP_3 = msg`基线样式`
const GROUP_4 = msg`美国线样式`
const GROUP_5 = msg`成交量`
const GROUP_6 = msg`数据`
const GROUP_7 = msg`品种信息`
const GROUP_8 = msg`价格读数`
const GROUP_9 = msg`指标`
const GROUP_10 = msg`数据窗口`
const GROUP_11 = msg`价格轴`
const GROUP_12 = msg`最新价`
const GROUP_13 = msg`价位标签`
const GROUP_14 = msg`时间轴`
const GROUP_15 = msg`坐标轴外观`
const GROUP_16 = msg`背景`
const GROUP_17 = msg`网格`
const GROUP_18 = msg`十字线`
const GROUP_19 = msg`窗格与边距`
const GROUP_20 = msg`水印`
const GROUP_21 = msg`图上标注`
const GROUP_22 = msg`按钮与滚轮`
const GROUP_23 = msg`其他`
const GROUP_24 = msg`下单`
const GROUP_25 = msg`仓位与委托`
const GROUP_26 = msg`成交标记`
const GROUP_27 = msg`提醒线与提示`
const GROUP_28 = msg`显示`
const GROUP_29 = msg`行`
const GROUP_30 = msg`失衡`
const GROUP_31 = msg`叠加`
const GROUP_32 = msg`时段`
const GROUP_33 = msg`成交`
const GROUP_34 = msg`绘图栏`
const GROUP_35 = msg`磁吸`
const GROUP_36 = msg`绘图行为`

/** 时间轴右键菜单「更多设置…」的目标：坐标轴页里的时间轴一组。 */
export const TIME_AXIS_TARGET = `scales:${sourceText(GROUP_14)}`

/** 品种页里随图表类型出现的几组：组名就是当前图表类型的名字（spec.groupTitle）。 */
const TYPE_STYLE_GROUPS = new Set([GROUP_1, GROUP_2, GROUP_3, GROUP_4].map(sourceText))
export function chartStyleGroupTitle(group: string, settings: Settings): string | undefined {
  if (!TYPE_STYLE_GROUPS.has(group)) return undefined
  const type = CHART_TYPES.find(([id]) => id === chartType(settings))
  return type ? textOf(type[1]) : undefined
}

/** 设置窗里不列的字段所在的 tab（周期在工具条里改、最大化窗格是视图状态、收藏的图表类型在图型菜单里改）。 */
export const HIDDEN_TABS: readonly string[] = ['interval', 'layout', 'chartType']

const PLACES: readonly (readonly [string, Place])[] = [
  [
    'chartType',
    {
      tab: 'symbol',
      group: GROUP_0,
      tip: msg`主图用哪种图表画价格；足迹图、TPO、Order Flow 的细项在左边各自的分类里。`,
    },
  ],
  [
    'candleDirection',
    {
      tab: 'symbol',
      group: GROUP_0,
      tip: msg`决定一根算涨还是算跌：收盘比开盘，或收盘比上一根收盘；蜡烛、美国线、高低柱和成交量柱都按它着色。`,
    },
  ],
  [
    'upBody',
    {
      tab: 'symbol',
      group: GROUP_1,
      tip: msg`涨和跌的实体颜色；留空用主题色。`,
      rowLabel: msg`实体`,
      pairedWith: 'downBody',
      visibleWhen: bodyShown,
    },
  ],
  ['downBody', { tab: 'symbol', group: GROUP_1, tip: msg`涨和跌的实体颜色；留空用主题色。`, visibleWhen: bodyShown }],
  [
    'upBorder',
    {
      tab: 'symbol',
      group: GROUP_1,
      tip: msg`涨和跌的实体边框颜色；留空跟实体。`,
      rowLabel: msg`边框`,
      pairedWith: 'downBorder',
      visibleWhen: candleShown,
    },
  ],
  [
    'downBorder',
    { tab: 'symbol', group: GROUP_1, tip: msg`涨和跌的实体边框颜色；留空跟实体。`, visibleWhen: candleShown },
  ],
  [
    'upWick',
    {
      tab: 'symbol',
      group: GROUP_1,
      tip: msg`涨和跌的上下影线颜色；留空跟实体。`,
      rowLabel: msg`影线`,
      pairedWith: 'downWick',
      visibleWhen: candleShown,
    },
  ],
  [
    'downWick',
    { tab: 'symbol', group: GROUP_1, tip: msg`涨和跌的上下影线颜色；留空跟实体。`, visibleWhen: candleShown },
  ],
  [
    'lineChartColor',
    {
      tab: 'symbol',
      group: GROUP_2,
      tip: msg`线、带标记的线、阶梯线和面积图的线与面积颜色；留空用主题的橙色。`,
      visibleWhen: lineShown,
    },
  ],
  [
    'lineChartWidth',
    { tab: 'symbol', group: GROUP_2, tip: msg`线类图表的线有多粗，1 到 4 像素。`, visibleWhen: lineShown },
  ],
  [
    'lineChartOpacity',
    {
      tab: 'symbol',
      group: GROUP_2,
      tip: msg`线类图表的线、面积和标记有多不透明，100% 是完全不透明。`,
      visibleWhen: lineShown,
    },
  ],
  [
    'baselineAtPrevClose',
    {
      tab: 'symbol',
      group: GROUP_3,
      tip: msg`开着时基线画在交易所给的昨收上，价格轴围绕它上下对称；行情没给昨收时基线在窗格正中。`,
      visibleWhen: baselineShown,
    },
  ],
  [
    'baselineUpColor',
    {
      tab: 'symbol',
      group: GROUP_3,
      tip: msg`基线以上的线与面积的颜色；留空跟上涨实体的颜色。`,
      rowLabel: msg`基线颜色`,
      pairedWith: 'baselineDownColor',
      visibleWhen: baselineShown,
    },
  ],
  [
    'baselineDownColor',
    {
      tab: 'symbol',
      group: GROUP_3,
      tip: msg`基线以下的线与面积的颜色；留空跟下跌实体的颜色。`,
      visibleWhen: baselineShown,
    },
  ],
  [
    'barsWidth',
    { tab: 'symbol', group: GROUP_4, tip: msg`美国线的竖线和短横有多粗，1 到 4 像素。`, visibleWhen: barsShown },
  ],
  [
    'barsDoji',
    {
      tab: 'symbol',
      group: GROUP_4,
      tip: msg`开盘等于收盘的那根美国线的颜色；留空跟上涨实体的颜色。`,
      visibleWhen: barsShown,
    },
  ],
  [
    'barsOpenTick',
    {
      tab: 'symbol',
      group: GROUP_4,
      tip: msg`竖线左边画一条开盘价短横；两条短横都关就只画高低竖线。`,
      visibleWhen: barsShown,
    },
  ],
  [
    'barsCloseTick',
    {
      tab: 'symbol',
      group: GROUP_4,
      tip: msg`竖线右边画一条收盘价短横；两条短横都关就只画高低竖线。`,
      visibleWhen: barsShown,
    },
  ],
  ['showVolume', { tab: 'symbol', group: GROUP_5, tip: msg`在主图下方画成交量柱；图例里要不要写量在状态行分类里设。` }],
  ['volumeHeight', { tab: 'symbol', group: GROUP_5, tip: msg`成交量柱占主图高度的百分比。` }],
  [
    'volumeMa',
    { tab: 'symbol', group: GROUP_5, tip: msg`在成交量柱上叠一条均线；这一项还没接到图上，改了暂时没有效果。` },
  ],
  [
    'volumeUpColor',
    {
      tab: 'symbol',
      group: GROUP_5,
      tip: msg`涨和跌的成交量柱颜色；留空用对应实体颜色压 28% 透明度，给了颜色就按它不透明地画。`,
      rowLabel: msg`成交量颜色`,
      pairedWith: 'volumeDownColor',
    },
  ],
  [
    'volumeDownColor',
    {
      tab: 'symbol',
      group: GROUP_5,
      tip: msg`涨和跌的成交量柱颜色；留空用对应实体颜色压 28% 透明度，给了颜色就按它不透明地画。`,
    },
  ],
  [
    'precision',
    { tab: 'symbol', group: GROUP_6, tip: msg`价格轴、标签和读数保留几位小数；自动按品种的最小变动价位。` },
  ],
  [
    'priceMerge',
    { tab: 'symbol', group: GROUP_6, tip: msg`把几个最小价位并成一档来建柱；足迹和订单流指标都按并好的价位汇总。` },
  ],
  [
    'adjust',
    {
      tab: 'symbol',
      group: GROUP_6,
      tip: msg`除权除息前的价格按复权因子调整，让前后接得上；只对时间柱有效，数据源不支持时不出现。`,
    },
  ],
  [
    'weekendFilter',
    { tab: 'symbol', group: GROUP_6, tip: msg`隐藏周末没有成交的空档；这一项还没接到图上，改了暂时没有效果。` },
  ],
  [
    'barSize',
    {
      tab: 'symbol',
      group: GROUP_6,
      tip: msg`非时间柱的大小：笔数柱按笔数、成交量柱按成交量、范围柱和砖形柱按最小价位数，随柱类型而定。`,
    },
  ],
  ['reversalValue', { tab: 'symbol', group: GROUP_6, tip: msg`Reversal 柱收柱前要回撤多少个最小价位。` }],
  ['lineBreakMinutes', { tab: 'symbol', group: GROUP_6, tip: msg`新价线图表取每根几分钟的时间柱收盘价来画线。` }],
  ['pnfReversal', { tab: 'symbol', group: GROUP_6, tip: msg`点数图价格反向走几格才换一列，经典值是 3 格。` }],
  [
    'loadDays',
    { tab: 'symbol', group: GROUP_6, tip: msg`非时间柱从逐笔成交建起，这里决定加载几天的逐笔；今天从 UTC 0 点算起。` },
  ],
  ['legendLogo', { tab: 'statusLine', group: GROUP_7, tip: msg`品种名后面显示交易所图标，点它可以换品种。` }],
  [
    'legendTitle',
    { tab: 'statusLine', group: GROUP_7, tip: msg`状态行里品种怎么写：只写代码、只写描述，或两个都写。` },
  ],
  [
    'legendMarketStatus',
    {
      tab: 'statusLine',
      group: GROUP_7,
      tip: msg`在周期后面写市场状态（开盘、午休、休市等），按品种所在交易所的时段算；数据源没连上时不写。`,
    },
  ],
  ['legendOhlc', { tab: 'statusLine', group: GROUP_8, tip: msg`状态行里显示十字线所在那一根的开、高、低、收。` }],
  ['ohlcColor', { tab: 'statusLine', group: GROUP_8, tip: msg`开高低收四个读数的字色；留空用主题的正文色。` }],
  ['legendBarChange', { tab: 'statusLine', group: GROUP_8, tip: msg`显示这一根的收盘比上一根收盘涨跌了多少。` }],
  [
    'legendDayChange',
    {
      tab: 'statusLine',
      group: GROUP_8,
      tip: msg`显示这一根的收盘比昨天最后一根收盘涨跌了多少；3 日以上的周期没有昨天，写「—」。`,
    },
  ],
  [
    'legendVolume',
    { tab: 'statusLine', group: GROUP_8, tip: msg`状态行里显示这一根的成交量；图上的成交量柱在品种分类里开关。` },
  ],
  [
    'legendTradeButtons',
    {
      tab: 'statusLine',
      group: GROUP_8,
      tip: msg`在状态行下面显示买入和卖出按钮；只管显示，下单仍走下单网关与交易锁。`,
    },
  ],
  ['legendIndicatorTitle', { tab: 'statusLine', group: GROUP_9, tip: msg`指标行里显示指标名。` }],
  [
    'legendIndicatorArgs',
    { tab: 'statusLine', group: GROUP_9, tip: msg`指标名后面显示它的参数，例如 RSI 14 收盘里的 14 和收盘。` },
  ],
  ['legendIndicatorValues', { tab: 'statusLine', group: GROUP_9, tip: msg`指标行里显示十字线所在那一根的指标值。` }],
  [
    'legendIndicatorBg',
    { tab: 'statusLine', group: GROUP_9, tip: msg`给指标行垫一层半透明的图表底色，压在 K 线上也读得清。` },
  ],
  [
    'legendIndicatorBgOpacity',
    { tab: 'statusLine', group: GROUP_9, tip: msg`指标行底色有多不透明，0 是全透明；要先开「指标背景」。` },
  ],
  [
    'showDataWindow',
    {
      tab: 'statusLine',
      group: GROUP_10,
      tip: msg`在图右侧停靠一栏读数：十字线那一根的时间、开高低收、成交量和各指标的值；十字线不在图上时读最新一根。`,
    },
  ],
  ['priceScale', { tab: 'scales', group: GROUP_11, tip: msg`价格轴的刻度方式：常规、对数、百分比，或以 100 为基准。` }],
  [
    'scaleMode',
    { tab: 'scales', group: GROUP_11, tip: msg`选手动后价格轴不再随可见的 K 线自动伸缩，效果同关掉自动缩放。` },
  ],
  [
    'autoScale',
    { tab: 'scales', group: GROUP_11, tip: msg`价格轴的范围跟着可见的 K 线自动调整；关了就固定在现在的范围。` },
  ],
  ['invertScale', { tab: 'scales', group: GROUP_11, tip: msg`把价格轴上下翻转，价格越高越靠下。` }],
  [
    'lockPriceRatio',
    {
      tab: 'scales',
      group: GROUP_11,
      tip: msg`缩放时间轴时价格范围跟着伸缩，图形的纵横比不变；锁定时自动缩放不起作用。`,
    },
  ],
  [
    'scalePriceOnly',
    {
      tab: 'scales',
      group: GROUP_11,
      tip: msg`价格轴的范围只看主图的 K 线，不把指标、比较品种和其他叠加的东西算进去。`,
    },
  ],
  ['priceScaleSide', { tab: 'scales', group: GROUP_11, tip: msg`价格轴放在图的右边还是左边。` }],
  ['linkPriceAxis', { tab: 'scales', group: GROUP_11, tip: msg`让联动组里的图共用同一个价格范围。` }],
  [
    'plusButton',
    {
      tab: 'scales',
      group: GROUP_11,
      tip: msg`指针在图上时，价格轴边上那一价会出现「+」，点它在这一价加提醒；回放交易时也能挂单。`,
    },
  ],
  [
    'symbolLabel',
    {
      tab: 'scales',
      group: GROUP_12,
      tip: msg`选最新价显示哪几部分：品种名、价格轴上的价格标签、横线；都不选就是隐藏。`,
    },
  ],
  ['priceLine', { tab: 'scales', group: GROUP_12, tip: msg`总开关：关了最新价的标签和横线都不画。` }],
  [
    'lastPriceColor',
    { tab: 'scales', group: GROUP_12, tip: msg`最新价横线和价格标签的颜色；留空跟最新一根的涨跌色。` },
  ],
  [
    'lastPriceStyle',
    { tab: 'scales', group: GROUP_12, tip: msg`最新价横线是实线、虚线还是点线；要先在「商品代码」里勾上线形图。` },
  ],
  [
    'lastPriceFormat',
    { tab: 'scales', group: GROUP_12, tip: msg`最新价标签写什么数字：按坐标轴的值，或同时写价格和百分比。` },
  ],
  [
    'countdown',
    {
      tab: 'scales',
      group: GROUP_12,
      tip: msg`在最新价标签下面一行写离收柱还有多久；非时间柱写还差几笔、多少量或几跳。`,
    },
  ],
  [
    'axisCountdown',
    { tab: 'scales', group: GROUP_12, tip: msg`倒计时画成价格轴上的标签、图上的线，或两者都画；关了就不画。` },
  ],
  [
    'prevClose',
    {
      tab: 'scales',
      group: GROUP_13,
      tip: msg`前一天最后一根的收盘价：标签写在价格轴上，线是横线；前一天按 UTC 0 点切。`,
    },
  ],
  ['prevCloseColor', { tab: 'scales', group: GROUP_13, tip: msg`前一天收盘线和标签的颜色；留空用主题的次要文字色。` }],
  [
    'highLow',
    { tab: 'scales', group: GROUP_13, tip: msg`可见范围内的最高价和最低价：标签带「最高」「最低」，线是横线。` },
  ],
  [
    'highLowColor',
    { tab: 'scales', group: GROUP_13, tip: msg`最高、最低线和标签的颜色；留空最高用上涨色、最低用下跌色。` },
  ],
  [
    'bidAsk',
    {
      tab: 'scales',
      group: GROUP_13,
      tip: msg`实时订单簿的最优买价和卖价：标签写在价格轴上，线是横线；没有订单簿时不画。`,
    },
  ],
  [
    'bidColor',
    {
      tab: 'scales',
      group: GROUP_13,
      tip: msg`买价和卖价标签与线的颜色；留空用主题的买方、卖方色。`,
      rowLabel: msg`Bid / Ask 颜色`,
      pairedWith: 'askColor',
    },
  ],
  ['askColor', { tab: 'scales', group: GROUP_13, tip: msg`买价和卖价标签与线的颜色；留空用主题的买方、卖方色。` }],
  ['studyLabels', { tab: 'scales', group: GROUP_13, tip: msg`价格轴上给指标显示名称和最新一根的值；都不选就是隐藏。` }],
  [
    'limitLines',
    {
      tab: 'scales',
      group: GROUP_13,
      tip: msg`涨停价和跌停价：标签写在价格轴上，线是横线；按交易规则的涨跌幅乘昨收算，没设涨跌幅的品种不出现。`,
    },
  ],
  [
    'limitLinesColor',
    { tab: 'scales', group: GROUP_13, tip: msg`涨停、跌停线和标签的颜色；留空涨停用涨色、跌停用跌色。` },
  ],
  [
    'timezone',
    {
      tab: 'scales',
      group: GROUP_14,
      tip: msg`图上时间用哪个时区：跟随全局、交易所所在时区、UTC 或本机；日线及以上按 UTC 0 点标日期。`,
    },
  ],
  [
    'sessionBreaks',
    { tab: 'scales', group: GROUP_14, tip: msg`日内周期每个日界画一条竖线，日线及以上不画；日界按 UTC 0 点切。` },
  ],
  ['timeWeekday', { tab: 'scales', group: GROUP_14, tip: msg`十字线的时间标签和数据窗口的日期前面带上周几。` }],
  [
    'dateFormat',
    {
      tab: 'scales',
      group: GROUP_14,
      tip: msg`十字线时间标签和数据窗口里日期的写法，下拉里用 1997 年 9 月 29 日举例。`,
    },
  ],
  ['hourFormat', { tab: 'scales', group: GROUP_14, tip: msg`时间用 24 小时制（14:30）还是 12 小时制（2:30 PM）。` }],
  [
    'pinLeftOnIntervalChange',
    { tab: 'scales', group: GROUP_14, tip: msg`换周期后图的左边一刻保持不动，而不是跳到最新一根。` },
  ],
  [
    'scalesFontSize',
    { tab: 'scales', group: GROUP_15, tip: msg`价格轴、时间轴和图上标签（现价、十字线、极值）的字号。` },
  ],
  ['scalesTextColor', { tab: 'scales', group: GROUP_15, tip: msg`价格轴和时间轴刻度字的颜色；留空用主题色。` }],
  ['axisBackground', { tab: 'scales', group: GROUP_15, tip: msg`价格轴和时间轴的底色；留空跟图的背景。` }],
  ['axisBorders', { tab: 'scales', group: GROUP_15, tip: msg`价格轴、时间轴旁边的那条分隔线；关了只剩底色和刻度字。` }],
  [
    'scalesLineColor',
    { tab: 'scales', group: GROUP_15, tip: msg`坐标轴线的颜色，面积图基线和表格格线也用它；留空是 8% 的白。` },
  ],
  ['backgroundMode', { tab: 'canvas', group: GROUP_16, tip: msg`背景用纯色，或从上到下的渐变。` }],
  ['background', { tab: 'canvas', group: GROUP_16, tip: msg`图的背景色，渐变时是上端的颜色；留空用主题色。` }],
  [
    'backgroundEnd',
    { tab: 'canvas', group: GROUP_16, tip: msg`渐变下端的颜色，背景类型选渐变才有效果；留空用主题的次级底色。` },
  ],
  ['grid', { tab: 'canvas', group: GROUP_17, tip: msg`主图画纵横网格、只画横线、只画竖线，或不画。` }],
  ['gridStyle', { tab: 'canvas', group: GROUP_17, tip: msg`网格线是实线、虚线还是点线。` }],
  ['gridColor', { tab: 'canvas', group: GROUP_17, tip: msg`网格线的颜色；留空是白色，网格选「无」时看不到。` }],
  ['gridOpacity', { tab: 'canvas', group: GROUP_17, tip: msg`网格线有多不透明。` }],
  [
    'gridStep',
    { tab: 'canvas', group: GROUP_17, tip: msg`横线隔多少价格画一条；0 是按价格轴刻度自动，一屏超过 200 条就当没设。` },
  ],
  ['gridBars', { tab: 'canvas', group: GROUP_17, tip: msg`竖线隔多少根 K 线画一条；0 是按时间轴刻度自动。` }],
  ['cursor', { tab: 'canvas', group: GROUP_18, tip: msg`鼠标在图上是十字线、圆点还是箭头；圆点和箭头都不画十字线。` }],
  ['crosshairColor', { tab: 'canvas', group: GROUP_18, tip: msg`十字线的颜色；留空用主题的正文色。` }],
  ['crosshairOpacity', { tab: 'canvas', group: GROUP_18, tip: msg`十字线有多不透明。` }],
  ['crosshairWidth', { tab: 'canvas', group: GROUP_18, tip: msg`十字线有多粗，1 到 4 像素。` }],
  ['crosshairStyle', { tab: 'canvas', group: GROUP_18, tip: msg`十字线是实线、虚线还是点线。` }],
  [
    'crosshairLabelBackground',
    { tab: 'canvas', group: GROUP_18, tip: msg`十字线在价格轴和时间轴上的标签底色；留空用主题色。` },
  ],
  [
    'crosshairLabelText',
    { tab: 'canvas', group: GROUP_18, tip: msg`十字线在两条轴上的标签字色；留空用主题的正文色。` },
  ],
  [
    'valuesTooltip',
    { tab: 'canvas', group: GROUP_18, tip: msg`在图上按住左键时，光标下方出现一个浮动数据窗，松开就收。` },
  ],
  [
    'lockCursor',
    {
      tab: 'canvas',
      group: GROUP_18,
      tip: msg`锁定纵向光标线，图上右键菜单里也有这一项；还没接到图上，改了暂时没有效果。`,
    },
  ],
  ['marginTop', { tab: 'canvas', group: GROUP_19, tip: msg`主图上方留出多少空白，按窗格高度的百分比算。` }],
  ['marginBottom', { tab: 'canvas', group: GROUP_19, tip: msg`主图下方留出多少空白，按窗格高度的百分比算。` }],
  ['rightMarginBars', { tab: 'canvas', group: GROUP_19, tip: msg`最新一根右边留出几根 K 线宽的空白。` }],
  ['panePadding', { tab: 'canvas', group: GROUP_19, tip: msg`窗格内边距；这一项还没接到图上，改了暂时没有效果。` }],
  [
    'separatorColor',
    { tab: 'canvas', group: GROUP_19, tip: msg`主图与副图之间分隔线的颜色；留空是白色，没有副图时看不到。` },
  ],
  ['separatorOpacity', { tab: 'canvas', group: GROUP_19, tip: msg`窗格分隔线有多不透明。` }],
  ['watermark', { tab: 'canvas', group: GROUP_20, tip: msg`在主图正中、K 线下面写品种和周期。` }],
  ['watermarkColor', { tab: 'canvas', group: GROUP_20, tip: msg`水印的颜色；留空用主题的正文色。` }],
  ['watermarkOpacity', { tab: 'canvas', group: GROUP_20, tip: msg`水印有多不透明。` }],
  [
    'maxima',
    { tab: 'canvas', group: GROUP_21, tip: msg`标出可见范围的最高最低价，或每个波段的高低点和涨跌幅；也可以关掉。` },
  ],
  [
    'heatmapLayer',
    {
      tab: 'canvas',
      group: GROUP_21,
      tip: msg`订单簿热力层，现在只有快捷键能切它；这一项还没接到图上，改了暂时没有效果。`,
    },
  ],
  [
    'navButtons',
    {
      tab: 'canvas',
      group: GROUP_22,
      tip: msg`图下方的缩放、滚动、重置按钮什么时候出现：总是、悬停在图上时，或隐藏。`,
    },
  ],
  [
    'paneButtons',
    {
      tab: 'canvas',
      group: GROUP_22,
      tip: msg`副图右上角的上移、下移、折叠、最大化按钮什么时候出现：总是、悬停在那一格时，或隐藏。`,
    },
  ],
  [
    'wheelMode',
    {
      tab: 'canvas',
      group: GROUP_22,
      tip: msg`鼠标滚轮做什么：缩放时间轴、左右平移，或两条轴一起缩放；触控板的横滑和捏合不变。`,
    },
  ],
  [
    'lightCharts',
    {
      tab: 'canvas',
      group: GROUP_23,
      tip: msg`关闭热力层和装饰动画，给没有独显的机器用；这一项还没接到图上，改了暂时没有效果。`,
    },
  ],
  [
    'orderQty',
    { tab: 'trading', group: GROUP_24, tip: msg`图上买卖条中间的数量框改的就是它；留 0 用品种的默认数量。` },
  ],
  ['showTradingPanel', { tab: 'trading', group: GROUP_24, tip: msg`在图里显示账户条。` }],
  [
    'oneTap',
    { tab: 'trading', group: GROUP_24, tip: msg`开着时平仓、反手点了就发，不再确认；所有图和仓位表共用这一个开关。` },
  ],
  [
    'positionAccount',
    {
      tab: 'trading',
      group: GROUP_25,
      tip: msg`同一个品种有几个账户持仓时，图上画哪个账户的仓位线；自动是回放中画回放账户，平时画第一个有仓位的账户。`,
    },
  ],
  [
    'reverseButton',
    { tab: 'trading', group: GROUP_25, tip: msg`仓位线左边显示反手按钮，点一下反手；一键交易关着时先弹确认。` },
  ],
  [
    'tradesAccount',
    {
      tab: 'trading',
      group: GROUP_25,
      tip: msg`图上画哪些账户的成交箭头和挂单（挂单只读）：全部账户，或只看一个；回放交易中只画回放账户。`,
    },
  ],
  ['positionPnl', { tab: 'trading', group: GROUP_25, tip: msg`仓位线上的盈亏用金额、跳数还是百分比表示。` }],
  [
    'bracketPnl',
    {
      tab: 'trading',
      group: GROUP_25,
      tip: msg`止盈止损线上写的盈亏用金额、跳数还是百分比：成交在那个价上会赚或亏多少。`,
    },
  ],
  [
    'showExecutions',
    { tab: 'trading', group: GROUP_26, tip: msg`在图上画台账里这个品种的成交：买入向上的箭头、卖出向下的箭头。` },
  ],
  [
    'showExecutionLabels',
    { tab: 'trading', group: GROUP_26, tip: msg`成交箭头旁写「数量 @ 价」；关了成交标记就没有箭头，也就没有标签。` },
  ],
  [
    'alertOnlyActive',
    {
      tab: 'alerts',
      group: GROUP_27,
      tip: msg`图上只画生效的提醒线；关了，停止、已触发和已过期的也画，颜色淡一些、不能拖。`,
      label: msg`只画生效的提醒`,
    },
  ],
  [
    'alertAutoHide',
    {
      tab: 'alerts',
      group: GROUP_27,
      tip: msg`提醒触发后弹出的提示过几秒自己收起；关了一直留着，点 × 或「全部关掉」才收。`,
      label: msg`提示自动收起`,
    },
  ],
  [
    'footprintContent',
    {
      tab: 'footprint',
      group: GROUP_28,
      tip: msg`每个价位格子里写什么：成交量、笔数、Delta、Bid × Ask 等，选无就不写。`,
    },
  ],
  [
    'footprintMode',
    {
      tab: 'footprint',
      group: GROUP_28,
      tip: msg`格子怎么画：整行、按成交量或笔数的分布条、Delta 分布、Bid/Ask 阶梯等。`,
    },
  ],
  [
    'footprintColors',
    {
      tab: 'footprint',
      group: GROUP_28,
      tip: msg`格子按什么着色：Delta、纯色、各种占比，或成交量、笔数、Delta 的热力。`,
    },
  ],
  ['footprintBorders', { tab: 'footprint', group: GROUP_28, tip: msg`给每个价位格子画边框。` }],
  [
    'footprintValueArea',
    { tab: 'footprint', group: GROUP_28, tip: msg`在每根柱左边画一道竖条，标出成交量占七成的那段价位。` },
  ],
  ['pocHighlight', { tab: 'footprint', group: GROUP_28, tip: msg`高亮每根柱里成交量最大的那个价位（POC）。` }],
  [
    'footprintAutoScale',
    { tab: 'footprint', group: GROUP_29, tip: msg`按画面上一行至少多高，自己挑几个最小价位并成一行。` },
  ],
  ['footprintScale', { tab: 'footprint', group: GROUP_29, tip: msg`一行并几个最小价位；关了自动行高才用这个数。` }],
  ['imbalance', { tab: 'footprint', group: GROUP_30, tip: msg`高亮买卖量相差悬殊的价位格子。` }],
  [
    'imbalanceRate',
    { tab: 'footprint', group: GROUP_30, tip: msg`一边的量是另一边的多少百分比才算失衡，例如 150% 就是 1.5 倍。` },
  ],
  [
    'imbalanceVolumeFilter',
    { tab: 'footprint', group: GROUP_30, tip: msg`格子里的量低于这个数就不算失衡；0 不过滤。` },
  ],
  ['imbalanceMinDiff', { tab: 'footprint', group: GROUP_30, tip: msg`买卖两边的量差低于这个数就不算失衡；0 不限制。` }],
  ['imbalanceIgnoreZero', { tab: 'footprint', group: GROUP_30, tip: msg`一边为零的价位不参与失衡判断。` }],
  ['imbalanceBold', { tab: 'footprint', group: GROUP_30, tip: msg`失衡的数值用粗体写。` }],
  [
    'additionalFootprint',
    { tab: 'footprint', group: GROUP_31, tip: msg`在同一根柱上按另一种显示方式再画一层，叠在第一层上面。` },
  ],
  ['additionalMode', { tab: 'footprint', group: GROUP_31, tip: msg`第二层的显示方式。` }],
  ['additionalColors', { tab: 'footprint', group: GROUP_31, tip: msg`第二层的着色方式。` }],
  ['additionalContent', { tab: 'footprint', group: GROUP_31, tip: msg`第二层格子里写什么，选无就不写。` }],
  [
    'tpoPeriod',
    {
      tab: 'tpo',
      group: GROUP_32,
      tip: msg`一个轮廓合并多长时间：日、周或月；日按 UTC，周从周一起，月从 1 号起。`,
      label: msg`轮廓周期`,
    },
  ],
  ['tpoSessionStart', { tab: 'tpo', group: GROUP_32, tip: msg`日和周的轮廓从 UTC 几点开始。` }],
  ['tpoInitialBalance', { tab: 'tpo', group: GROUP_32, tip: msg`在轮廓左边画一道竖线，标出开头几块的高低；0 不画。` }],
  [
    'tpoDisplay',
    {
      tab: 'tpo',
      group: GROUP_28,
      tip: msg`轮廓里每个时间块写成字母，或画成色块；字母写不下时自动画色块。`,
      label: msg`显示方式`,
    },
  ],
  [
    'tpoSplit',
    { tab: 'tpo', group: GROUP_28, tip: msg`把每一块放在它自己的时间位置上；默认合并成轮廓，从时段开始往右排。` },
  ],
  ['tpoValueArea', { tab: 'tpo', group: GROUP_28, tip: msg`价值区占 TPO 总数的百分比，区外的字母淡一些。` }],
  ['tpoAutoRows', { tab: 'tpo', group: GROUP_29, tip: msg`按画面上一行至少多高，自己挑几个最小价位并成一行。` }],
  ['tpoRows', { tab: 'tpo', group: GROUP_29, tip: msg`一行并几个最小价位；关了自动行高才用这个数。` }],
  [
    'orderFlowTrades',
    {
      tab: 'orderFlow',
      group: GROUP_33,
      tip: msg`合并是把同一毫秒、同一方向连着的几笔当作一张单画成一个；分开是一笔一个。`,
    },
  ],
  ['orderFlowMinutes', { tab: 'orderFlow', group: GROUP_33, tip: msg`只加载最近这么久的逐笔，之后实时接着来。` }],
  [
    'orderFlowMinVolume',
    {
      tab: 'orderFlow',
      group: GROUP_33,
      tip: msg`到这个量的成交画成写着量的大圆；0 是自动，取看得见的这些笔平均量的 5 倍。`,
    },
  ],
  ['orderFlowShape', { tab: 'orderFlow', group: GROUP_28, tip: msg`成交画成圆还是方块。` }],
  ['orderFlowSize', { tab: 'orderFlow', group: GROUP_28, tip: msg`大圆比里面的字宽出多少像素。` }],
  ['orderFlowSmall', { tab: 'orderFlow', group: GROUP_28, tip: msg`没到大单起点的小单画成小点。` }],
  ['orderFlowLine', { tab: 'orderFlow', group: GROUP_28, tip: msg`把各笔成交的价格连成一条线。` }],
  ['showDrawingRail', { tab: 'drawing', group: GROUP_34, tip: msg`在图左边显示绘图工具栏。` }],
  ['railCollapsed', { tab: 'drawing', group: GROUP_34, tip: msg`把绘图栏收成一个小按钮。` }],
  ['showFavoritesStrip', { tab: 'drawing', group: GROUP_34, tip: msg`在图上显示收藏的绘图工具条。` }],
  ['drawingFavorites', { tab: 'drawing', group: GROUP_34, tip: msg`选哪些绘图工具放进收藏条。` }],
  [
    'magnet',
    {
      tab: 'drawing',
      group: GROUP_35,
      tip: msg`让十字线和画图的落点吸到最近的开高低收：弱是靠近才吸，强是一律吸最近的；线类图只吸收盘价。`,
    },
  ],
  [
    'magnetRadius',
    {
      tab: 'drawing',
      group: GROUP_35,
      tip: msg`弱磁吸的吸附范围（像素）：画图时离最近的开高低收不到这个距离才吸；磁吸选关或强时不起作用。`,
    },
  ],
  [
    'snapToIndicators',
    {
      tab: 'drawing',
      group: GROUP_35,
      tip: msg`磁吸开着时，画图的落点也吸主图上叠加的指标值（均线、布林带、VWAP 等）；副图里的指标不算。`,
    },
  ],
  ['keepDrawing', { tab: 'drawing', group: GROUP_36, tip: msg`画完一个图形后继续留在绘图模式，接着画同一种。` }],
  ['lockDrawings', { tab: 'drawing', group: GROUP_36, tip: msg`锁住所有绘图，不能再选中、拖动或删除。` }],
  ['hideDrawings', { tab: 'drawing', group: GROUP_36, tip: msg`隐藏所有绘图；绘图本身还在。` }],
  ['hideIndicators', { tab: 'drawing', group: GROUP_36, tip: msg`隐藏图上所有指标；指标本身还在。` }],
]

/** 全局设置「提醒」两项：值在个人偏好里（pref），不存进图表配置；窗里「提醒」分类画它们。 */
export const alertFields: FieldSpec[] = [
  {
    key: 'alertOnlyActive',
    label: msg`只画生效的提醒`,
    tab: 'alerts',
    type: 'bool',
    default: true,
    pref: 'alertOnlyActive',
  },
  { key: 'alertAutoHide', label: msg`提示自动收起`, tab: 'alerts', type: 'bool', default: true, pref: 'alertAutoHide' },
]

const own = (value: unknown): PropertyDescriptor => ({ value, enumerable: true, writable: true, configurable: true })

/** 按版面表重排字段：换 tab、group、说明、行名与色块配对，去掉行内灰字 hint（说明统一在窗底的说明区）。getter（如周期的选项）原样保留。 */
export function arrangeFields(raw: readonly FieldSpec[]): FieldSpec[] {
  const byKey = new Map(raw.map((field) => [field.key, field]))
  const placed = new Set<string>()
  const out: FieldSpec[] = []
  for (const [key, place] of PLACES) {
    const field = byKey.get(key)
    if (!field) throw new Error(`版面表里的 ${key} 不在图表字段里`)
    placed.add(key)
    const extra: PropertyDescriptorMap = {
      tab: own(place.tab),
      group: own(place.group),
      tip: own(place.tip),
      hint: own(undefined),
    }
    if (place.label !== undefined) extra.label = own(place.label)
    if (place.rowLabel !== undefined) extra.rowLabel = own(place.rowLabel)
    if (place.pairedWith !== undefined) extra.pairedWith = own(place.pairedWith)
    if (place.visibleWhen !== undefined) extra.visibleWhen = own(place.visibleWhen)
    out.push(Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(field), ...extra }) as FieldSpec)
  }
  return [...out, ...raw.filter((field) => !placed.has(field.key))]
}
