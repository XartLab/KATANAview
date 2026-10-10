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
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）。
// 默认值就是加这些设置之前图上画的样子（线类图主题橙、2px；现价线跟最新一根的涨跌色、虚线），
// 所以默认设置下引擎拿到的选项跟以前一样（style-appearance.test.ts 对着以前的值断言）。

const DEFAULT = { lineWidth: 2, lastPriceStyle: 'dashed' } as const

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
]

/** 这些设置换成的那部分引擎选项。 */
export type StyleOptions = {
  colors: Pick<ChartColors, 'lineSeries' | 'lastPrice'>
  lineWidth: number
  lastPrice: Pick<ChartOptions['lastPrice'], 'lineStyle'>
}

/** 设置 → 引擎选项。颜色留空给 null：引擎里线类图色跟 colors.line（主题橙）、现价色跟最新一根的涨跌色，不在这里重读一遍主题。 */
export function styleOptions(settings: Record<string, unknown>): StyleOptions {
  return {
    colors: { lineSeries: colorOrNull(settings.lineChartColor), lastPrice: colorOrNull(settings.lastPriceColor) },
    lineWidth: Math.round(clamped(settings.lineChartWidth, DEFAULT.lineWidth, 1, 4)),
    lastPrice: {
      lineStyle: LINE_STYLES.find(([id]) => id === settings.lastPriceStyle)?.[0] ?? DEFAULT.lastPriceStyle,
    },
  }
}
