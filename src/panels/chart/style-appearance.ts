import type { ChartColors, ChartOptions } from '@katanaview/chart'
import type { FieldSpec } from '../kit/types'
import { clamped, colorOrNull, LINE_STYLES } from './canvas-appearance'

// 设置 › 样式的线类图颜色与线宽、设置 › 价格轴的最新价颜色与线型。
// 照 TradingView 的 Chart settings（2026-10-10 读自
// https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ ）：Symbol 页「调颜色、透明度、宽度」，
// Scales and lines 里品种的价格标签与线「能调格式、显隐、颜色」。帮助页没列取值：线宽 1–4px、线型三种沿用画布页十字线的取值
// （TradingView 界面上线宽 1–4、实线 / 虚线 / 点线，见 canvas-appearance.ts）。
// 照 ATAS 的 Visual settings（对齐表 docs/parity/atas-x.md 第 2.89、2.95 行，2026-10-09 读自
// https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart ；2026-10-10 这页没能重新打开，没有再核对）：
// Line Chart 能改 Color；Current Price 能改 Color、Dash Style、Width、Extend Price Line。这里补了颜色和线型，线宽（现价线固定 1px）与延伸没做。
// 最新价标签的数字（按价格轴 / 价格）和品种名、昨收的颜色，照 TradingView 价格轴设置里的 Symbol 一行（标签可写名字或数值）和
// Previous day close price（对齐表第 4.24、4.26 行；帮助页 2026-10-15 这次没读到这几项，选项名与默认值待核对）。
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）。
// 默认值就是加这些设置之前图上画的样子（线类图主题橙、2px；现价线跟最新一根的涨跌色、虚线），
// 所以默认设置下引擎拿到的选项跟以前一样（style-appearance.test.ts 对着以前的值断言）。

const DEFAULT = { lineWidth: 2, lastPriceStyle: 'dashed', lastPriceFormat: 'scale' } as const

/** 最新价标签上的数字：按价格轴（百分比、以 100 为基准的轴上写那个轴的值）或一律写价格。 */
export const LAST_PRICE_FORMATS = [
  ['scale', '按价格轴'],
  ['price', '价格'],
] as const satisfies readonly (readonly [ChartOptions['lastPrice']['format'], string])[]

/** 线类图：折线、带标记折线、阶梯线、面积图。基线图用涨跌色，不在其中。 */
const LINE_TYPES = '折线、带标记折线、阶梯线、面积图'

/** 设置 › 样式，放在涨跌色的后面。 */
export const lineChartFields: FieldSpec[] = [
  {
    key: 'lineChartColor',
    label: '线类图颜色',
    tab: 'style',
    type: 'color',
    default: '',
    tip: `${LINE_TYPES}的线、面积和最新点的脉冲；留空用主题的橙色`,
  },
  {
    key: 'lineChartWidth',
    label: '线类图线宽',
    tab: 'style',
    type: 'number',
    default: DEFAULT.lineWidth,
    min: 1,
    max: 4,
    unit: 'px',
    tip: `${LINE_TYPES}的线宽`,
  },
]

/** 设置 › 价格轴，放在「最新价」的后面。 */
export const lastPriceFields: FieldSpec[] = [
  {
    key: 'lastPriceColor',
    label: '最新价颜色',
    tab: 'priceAxis',
    type: 'color',
    default: '',
    tip: '现价线和价格轴上现价标签的颜色；留空跟涨跌：最新一根涨用上涨色、跌用下跌色',
  },
  {
    key: 'lastPriceStyle',
    label: '最新价线型',
    tab: 'priceAxis',
    type: 'enum',
    default: DEFAULT.lastPriceStyle,
    options: LINE_STYLES,
    tip: '现价线的线型；上面的「最新价」选了「线」或「两者」才看得到',
  },
  {
    key: 'lastPriceFormat',
    label: '最新价数字',
    tab: 'priceAxis',
    type: 'enum',
    default: DEFAULT.lastPriceFormat,
    options: LAST_PRICE_FORMATS,
    tip: '按价格轴：价格轴是百分比或以 100 为基准时，标签写那个轴上的值；价格：不管价格轴怎么切，标签都写价格',
  },
  {
    key: 'lastPriceName',
    label: '最新价标签带品种名',
    tab: 'priceAxis',
    type: 'bool',
    default: false,
    tip: '价格轴上的最新价标签前面写品种代码',
  },
]

/** 设置 › 价格轴，放在「昨收」的后面。 */
export const prevCloseFields: FieldSpec[] = [
  {
    key: 'prevCloseColor',
    label: '昨收颜色',
    tab: 'priceAxis',
    type: 'color',
    default: '',
    tip: '昨收的线和价格轴标签的颜色；留空用主题的次要文字色。「昨天」按 UTC 0 点切，交易所日历（#193）之后再改',
  },
]

/** 这些设置换成的那部分引擎选项。 */
export type StyleOptions = {
  colors: Pick<ChartColors, 'lineSeries' | 'lastPrice'>
  lineWidth: number
  lastPrice: Pick<ChartOptions['lastPrice'], 'lineStyle' | 'format'>
}

/** 设置 → 引擎选项。颜色留空给 null：引擎里线类图色跟 colors.line（主题橙）、现价色跟最新一根的涨跌色，不在这里重读一遍主题。 */
export function styleOptions(settings: Record<string, unknown>): StyleOptions {
  return {
    colors: { lineSeries: colorOrNull(settings.lineChartColor), lastPrice: colorOrNull(settings.lastPriceColor) },
    lineWidth: Math.round(clamped(settings.lineChartWidth, DEFAULT.lineWidth, 1, 4)),
    lastPrice: {
      lineStyle: LINE_STYLES.find(([id]) => id === settings.lastPriceStyle)?.[0] ?? DEFAULT.lastPriceStyle,
      format: LAST_PRICE_FORMATS.find(([id]) => id === settings.lastPriceFormat)?.[0] ?? DEFAULT.lastPriceFormat,
    },
  }
}
