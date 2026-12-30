// SPDX-License-Identifier: AGPL-3.0-only
import { currentRendering } from '../../../styles/appearance'
import type { Text } from '../../../i18n/text'
import { msg } from '@lingui/core/macro'
import { type ChartColors, type ChartOptions, type LineStyle } from '@katanaview/chart'
import type { FieldSpec } from '../../kit/types'

// 设置 › 画布：网格颜色与透明度、十字线样式与标签颜色、窗格分隔线、品种水印、坐标轴文字。
// 照 TradingView 的 Chart settings → Canvas（2026-10-10 读自
// https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ 与图表库的水印文档
// https://www.tradingview.com/charting-library-docs/latest/ui_elements/watermarks ）：
// - Grid lines：颜色、透明度（0–100%）；方向（纵横、仅横、仅竖、无）是更早就有的「样式 › 网格」，帮助页把它们放在一起；
// - Crosshair：颜色、透明度（0–100%）、粗细（1–4px）、线型（实线、虚线、点线）；
// - Pane separators：颜色、透明度；
// - Watermark：写品种与周期，颜色、透明度；
// - Scales text：字号、文字颜色，另有线颜色。
// 帮助页只列了名字没给取值：透明度、粗细、线型的范围是 TradingView 界面上的（0–100、1–4、三种线型）；字号范围（8–14px）是 Claude 定的——
// 价格轴标签的胶囊行高只有 14px，再大放不下。
// 十字线标签的背景色与文字色照 ATAS 的 Visual settings → Crosshair 的 Background、Text（对齐表 docs/parity/atas-x.md 第 2.90 行，2026-10-09 读自
// https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart ；2026-10-10 这页没能重新打开，没有再核对）。
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）；颜色留空用的主题色由调用方读 CSS 变量传进来。
// 默认值就是加这些设置之前图上画的样子（网格 4.5% 的正文色、十字线 40% 的正文色虚线 1px、十字线标签用主题色、分隔线与坐标轴线 8% 的正文色、字号 11px、水印关），
// 所以默认设置下引擎拿到的选项跟以前一样（Graphite 的正文色就是白，跟以前写死的白色透明度同值；浅色主题 Paper 下变成深色的线，#2734）（canvas-appearance.test.ts 对着以前的值断言）。

export const LINE_STYLES = [
  ['solid', msg`实线`],
  ['dashed', msg`虚线`],
  ['dotted', msg`点线`],
] as const satisfies readonly (readonly [LineStyle, Text])[]

/** 各项的默认值：字段的 default 与映射里的兜底都读这里，免得两处写岔。 */
const DEFAULT = {
  gridOpacity: 100,
  crosshairOpacity: 40,
  crosshairWidth: 1,
  crosshairStyle: 'dashed',
  separatorOpacity: 8,
  watermarkOpacity: 10,
  fontSize: 11,
} as const satisfies { crosshairStyle: LineStyle } & Record<string, number | string>

const THEME_INK = msg({ message: '留空用主题的正文色', context: 'tooltip' })

/**
 * 网格的线型与自定步长、新时段线（设置 › 样式，紧跟在「网格」后面）。
 * 照 ATAS 的 Visual settings → Grid（对齐表 docs/parity/atas-x.md 第 2.91 行，2026-10-09 读自
 * https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart ）：Grid Style（线型）、Custom Step（自定步长）、
 * New Session Lines；8.0.15 竖网格按 K 线数。新时段线我们早就有，是设置 › 时间轴的「时段分隔线」。
 * 横线步长是价格（0 按刻度自动），竖线步长是 K 线根数（0 按时间刻度自动）；只管主图，副图按刻度。
 */
export const gridFields: FieldSpec[] = [
  { key: 'gridStyle', label: msg`网格线型`, tab: 'style', type: 'enum', default: 'dotted', options: LINE_STYLES },
  {
    key: 'gridStep',
    label: msg`网格横线步长`,
    tab: 'style',
    type: 'number',
    default: 0,
    min: 0,
    step: 0.01,
    tip: msg({
      message: '主图横线隔多少价格画一条；0 是按价格轴刻度自动。一屏要画出的线超过 200 条就当没设',
      context: 'tooltip',
    }),
  },
  {
    key: 'gridBars',
    label: msg`网格竖线间隔`,
    tab: 'style',
    type: 'number',
    default: 0,
    min: 0,
    max: 1000,
    step: 1,
    unit: msg`根`,
    tip: msg({
      message: '主图竖线隔多少根 K 线画一条；0 是按时间轴刻度自动。「时段分隔线」（每个日界一条）在设置 › 时间轴',
      context: 'tooltip',
    }),
  },
]

export const canvasFields: FieldSpec[] = [
  {
    key: 'gridColor',
    label: msg`网格颜色`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({
      message: '留空用主题的网格色。网格画纵横、只画横线还是只画竖线，在「样式」页的「网格」里选；选了「无」就看不到',
      context: 'tooltip',
    }),
  },
  {
    key: 'gridOpacity',
    label: msg`网格透明度`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.gridOpacity,
    min: 0,
    max: 100,
    step: 0.5,
    unit: '%',
  },
  { key: 'crosshairColor', label: msg`十字线颜色`, tab: 'canvas', type: 'color', default: '', tip: THEME_INK },
  {
    key: 'crosshairOpacity',
    label: msg`十字线透明度`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.crosshairOpacity,
    min: 0,
    max: 100,
    unit: '%',
  },
  {
    key: 'crosshairWidth',
    label: msg`十字线粗细`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.crosshairWidth,
    min: 1,
    max: 4,
    unit: 'px',
  },
  {
    key: 'crosshairStyle',
    label: msg`十字线线型`,
    tab: 'canvas',
    type: 'enum',
    default: DEFAULT.crosshairStyle,
    options: LINE_STYLES,
  },
  {
    key: 'crosshairLabelBackground',
    label: msg`十字线标签背景`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({
      message: '十字线在价格轴和时间轴上的标签的底色；留空用主题色。图上别的标签（极值标注、动量箭头）不受它管',
      context: 'tooltip',
    }),
  },
  {
    key: 'crosshairLabelText',
    label: msg`十字线标签文字`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({ message: '十字线在价格轴和时间轴上的标签的字色；留空用主题的正文色', context: 'tooltip' }),
  },
  {
    key: 'separatorColor',
    label: msg`窗格分隔线颜色`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({
      message: '留空用主题的正文色。分隔线在主图与副图（指标）之间，图上没有副图时看不到',
      context: 'tooltip',
    }),
  },
  {
    key: 'separatorOpacity',
    label: msg`窗格分隔线透明度`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.separatorOpacity,
    min: 0,
    max: 100,
    unit: '%',
  },
  {
    key: 'watermark',
    label: msg`品种水印`,
    tab: 'canvas',
    type: 'bool',
    default: false,
    tip: msg({ message: '在主图正中、K 线下面写品种和周期', context: 'tooltip' }),
  },
  { key: 'watermarkColor', label: msg`水印颜色`, tab: 'canvas', type: 'color', default: '', tip: THEME_INK },
  {
    key: 'watermarkOpacity',
    label: msg`水印透明度`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.watermarkOpacity,
    min: 0,
    max: 100,
    unit: '%',
  },
  {
    key: 'scalesFontSize',
    label: msg`坐标轴文字大小`,
    tab: 'canvas',
    type: 'number',
    default: DEFAULT.fontSize,
    min: 8,
    max: 14,
    unit: 'px',
    tip: msg({ message: '价格轴、时间轴和图上标签（现价、十字线、极值）的字号', context: 'tooltip' }),
  },
  {
    key: 'scalesTextColor',
    label: msg`坐标轴文字颜色`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({ message: '价格轴、时间轴的刻度字；留空用主题色', context: 'tooltip' }),
  },
  {
    key: 'axisBackground',
    label: msg`坐标轴背景`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({
      message: '价格轴、时间轴的底色；留空跟图的背景',
      context: 'tooltip',
    }),
  },
  {
    key: 'axisBorders',
    label: msg`坐标轴边框`,
    tab: 'canvas',
    type: 'bool',
    default: true,
    tip: msg({
      message: '价格轴、时间轴旁边的那条线；关了只剩底色和刻度字。线的颜色在下面的「坐标轴线颜色」',
      context: 'tooltip',
    }),
  },
  {
    key: 'scalesLineColor',
    label: msg`坐标轴线颜色`,
    tab: 'canvas',
    type: 'color',
    default: '',
    tip: msg({
      message: '价格轴、时间轴的线，也是面积图基线和表格格线的颜色；留空是 8% 的主题正文色',
      context: 'tooltip',
    }),
  },
]

/** 主题里读出来的值（调用方读 CSS 变量，这个文件不碰 DOM）。 */
export type CanvasTheme = {
  /** 十字线、水印、分隔线、坐标轴线留空时的颜色：主题的正文色。 */
  ink: string
  /** 网格留空时的颜色：主题的 --chart-grid。 */
  grid: string
  /** 字体族：主题的无衬线字体。 */
  fontFamily: string
}

/** 画布设置换成的那部分引擎选项。 */
export type CanvasOptions = {
  colors: Pick<
    ChartColors,
    | 'grid'
    | 'crosshair'
    | 'crosshairAxisLabel'
    | 'crosshairAxisLabelText'
    | 'axisLine'
    | 'axisText'
    | 'paneSeparator'
    | 'watermark'
    | 'axisBackground'
  >
  crosshair: Pick<ChartOptions['crosshair'], 'width' | 'style'>
  gridStyle: LineStyle
  gridStep: number | null
  gridBars: number | null
  axisBorders: boolean
  font: string
  watermark: string | null
}

/** 设置里的数：夹在 [min, max] 里，不是数时用 fallback。 */
export const clamped = (value: unknown, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}
/** 设置里的正数；0、负数、不是数都当没设（null：引擎按刻度自动）。 */
const positiveOrNull = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}
/** 设置里的颜色：留空是 null（用主题色、或让引擎跟它原来跟的那个）。 */
export const colorOrNull = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null)

export function candleColors(settings: Record<string, unknown>, defaults: Pick<ChartColors, 'up' | 'down'>) {
  const up = colorOrNull(settings.upBody) ?? defaults.up
  const down = colorOrNull(settings.downBody) ?? defaults.down
  return {
    up,
    down,
    upBorder: colorOrNull(settings.upBorder) ?? up,
    downBorder: colorOrNull(settings.downBorder) ?? down,
    upWick: colorOrNull(settings.upWick) ?? up,
    downWick: colorOrNull(settings.downWick) ?? down,
  }
}

/**
 * 颜色加透明度（percent 0–100），引擎的颜色把透明度写在里面。设置里的颜色是 #rrggbb，直接写成 rgba；
 * 主题变量读出来不是 #rrggbb（别的色彩写法）时交给浏览器的 color-mix。
 */
export function withOpacity(base: string, percent: number): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(base.trim())
  if (hex) return `rgba(${parseInt(hex[1], 16)},${parseInt(hex[2], 16)},${parseInt(hex[3], 16)},${percent / 100})`
  return `color-mix(in srgb, ${base} ${percent}%, transparent)`
}

/**
 * 设置 → 引擎选项。网格、分隔线、坐标轴线的颜色留空是主题的正文色（Graphite 里是白，就是以前写死的白色透明度）；十字线标签的背景与文字色留空给 null：引擎里它们跟
 * crosshairLabel / crosshairLabelText（主题色），不在这里重读一遍主题。title 是水印要写的字（品种与周期，由面板拼）；水印没开或 title 是空的就是 null（不画）。
 * 坐标轴文字颜色留空给 null：引擎里它跟 colors.text 走（主题色），不在这里重读一遍主题。
 */
export function canvasOptions(settings: Record<string, unknown>, theme: CanvasTheme, title: string): CanvasOptions {
  return {
    colors: {
      grid: withOpacity(
        colorOrNull(settings.gridColor) ?? theme.grid,
        clamped(settings.gridOpacity, DEFAULT.gridOpacity, 0, 100),
      ),
      crosshair: withOpacity(
        colorOrNull(settings.crosshairColor) ?? theme.ink,
        clamped(settings.crosshairOpacity, DEFAULT.crosshairOpacity, 0, 100),
      ),
      crosshairAxisLabel: colorOrNull(settings.crosshairLabelBackground),
      crosshairAxisLabelText: colorOrNull(settings.crosshairLabelText),
      axisLine: colorOrNull(settings.scalesLineColor) ?? withOpacity(theme.ink, 8),
      axisText: colorOrNull(settings.scalesTextColor),
      axisBackground: colorOrNull(settings.axisBackground),
      paneSeparator: withOpacity(
        colorOrNull(settings.separatorColor) ?? theme.ink,
        clamped(settings.separatorOpacity, DEFAULT.separatorOpacity, 0, 100),
      ),
      watermark: withOpacity(
        colorOrNull(settings.watermarkColor) ?? theme.ink,
        clamped(settings.watermarkOpacity, DEFAULT.watermarkOpacity, 0, 100),
      ),
    },
    crosshair: {
      width: Math.round(clamped(settings.crosshairWidth, DEFAULT.crosshairWidth, 1, 4)),
      style: LINE_STYLES.find(([id]) => id === settings.crosshairStyle)?.[0] ?? DEFAULT.crosshairStyle,
    },
    gridStyle: LINE_STYLES.find(([id]) => id === settings.gridStyle)?.[0] ?? 'dotted',
    gridStep: positiveOrNull(settings.gridStep),
    gridBars: positiveOrNull(settings.gridBars),
    axisBorders: settings.axisBorders !== false,
    font: `${Math.round(clamped(settings.scalesFontSize, DEFAULT.fontSize, 8, 14) * currentRendering().textScale)}px ${theme.fontFamily}`,
    watermark: settings.watermark === true && title ? title : null,
  }
}
