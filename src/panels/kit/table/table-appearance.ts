// SPDX-License-Identifier: AGPL-3.0-only
import { currentRendering } from '../../../styles/appearance'
import { msg } from '@lingui/core/macro'
import type { CSSProperties } from 'react'
import type { SizeFormat } from '@katana-ui/react/quant/format'
import type { FieldSpec, Settings } from '../types'

// 画在画布上的表格面板（逐笔成交带、所有价格……）共用的外观设置，照 ATAS Smart Tape 的 Visual settings
// （2026-10-07 读自 help.atas.net）：配色（背景、隔行、表头）、字号、行高、价格与数量的写法。
// 同类表格的设置一样，改一次习惯就能套到别的面板上（#34 决定 2）。面板把这几组字段放进自己的设置，各自再加特有的项。

const THEME_COLOR = msg({ message: '留空用主题色', context: 'tooltip' })
/** 小数位：自动，或 0–8 位。 */
const DIGITS = [
  ['auto', msg`自动`],
  ...Array.from({ length: 9 }, (_, digits) => [String(digits), String(digits)] as const),
] as const

export const DEFAULT_FONT_SIZE = 12
export const DEFAULT_ROW_HEIGHT = 20
/** 行高至少比字高出这么多，字不会挤到相邻的行。 */
const ROW_GAP = 4

/** 配色：面板底色、隔行、表头。放在 colors 一节。 */
export const tableColorFields: readonly FieldSpec[] = [
  { key: 'background', label: msg`背景`, tab: 'colors', type: 'color', default: '', tip: THEME_COLOR },
  {
    key: 'altBackground',
    label: msg`隔行背景`,
    tab: 'colors',
    type: 'color',
    default: '',
    tip: msg({ message: '偶数行的底色；留空不分隔行', context: 'tooltip' }),
  },
  { key: 'headerBackground', label: msg`表头背景`, tab: 'colors', type: 'color', default: '', tip: THEME_COLOR },
  { key: 'headerText', label: msg`表头文字`, tab: 'colors', type: 'color', default: '', tip: THEME_COLOR },
]

/** 字号与行高。放在 text 一节。 */
export const tableTextFields: readonly FieldSpec[] = [
  {
    key: 'fontSize',
    label: msg`字号`,
    tab: 'text',
    type: 'number',
    default: DEFAULT_FONT_SIZE,
    min: 9,
    max: 24,
    step: 1,
    unit: 'px',
  },
  {
    key: 'rowHeight',
    label: msg`行高`,
    tab: 'text',
    type: 'number',
    default: DEFAULT_ROW_HEIGHT,
    min: 12,
    max: 48,
    step: 1,
    unit: 'px',
    tip: msg({ message: `至少比字号高 ${ROW_GAP}px`, context: 'tooltip' }),
  },
]

/** 价格与数量的写法。放在 numbers 一节。 */
export const tableNumberFields: readonly FieldSpec[] = [
  {
    key: 'priceDigits',
    label: msg`价格小数位`,
    tab: 'numbers',
    type: 'enum',
    default: 'auto',
    options: DIGITS,
    tip: msg({ message: '自动 = 品种的价格精度', context: 'tooltip' }),
  },
  {
    key: 'abbreviate',
    label: msg`数量缩写`,
    tab: 'numbers',
    type: 'bool',
    default: true,
    tip: msg({ message: '大数写成 K / M：12,345 → 12.3K', context: 'tooltip' }),
  },
  {
    key: 'sizeDigits',
    label: msg`数量小数位`,
    tab: 'numbers',
    type: 'enum',
    default: 'auto',
    options: DIGITS,
    tip: msg({ message: '自动 = 按大小（K 留 1 位、M 留 2 位）', context: 'tooltip' }),
  },
]

export type TableAppearance = {
  /** 颜色，空串用主题色（隔行留空就不画）。 */
  background: string
  altRow: string
  headerBackground: string
  headerText: string
  fontSize: number
  rowHeight: number
  /** null：按品种的价格精度（合并档位时按档位）。 */
  priceDigits: number | null
  size: SizeFormat
}

const color = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
/** 小数位设置：'auto' 是自动。 */
const digits = (value: unknown) => (value === undefined || value === 'auto' ? null : Number(value))

/** 取值：设置窗已按字段类型校验过，取不到时按默认算。 */
export function tableAppearance(settings: Settings): TableAppearance {
  const fontSize = Number(settings.fontSize ?? DEFAULT_FONT_SIZE)
  return {
    background: color(settings.background),
    altRow: color(settings.altBackground),
    headerBackground: color(settings.headerBackground),
    headerText: color(settings.headerText),
    fontSize,
    rowHeight: Math.max(
      Number(settings.rowHeight ?? DEFAULT_ROW_HEIGHT),
      Math.round(fontSize * currentRendering().textScale) + ROW_GAP,
    ),
    priceDigits: digits(settings.priceDigits),
    size: { abbreviate: settings.abbreviate !== false, digits: digits(settings.sizeDigits) },
  }
}

/** 面板底色与表头颜色走 CSS 变量（panel.css 的 .kc-canvas-table；不叫 .kc-table：连接窗的表格已经用了那个名字），样式表里没设时回到主题色。 */
export const tableStyle = (appearance: TableAppearance) =>
  ({
    '--table-bg': appearance.background || undefined,
    '--table-head-bg': appearance.headerBackground || undefined,
    '--table-head-fg': appearance.headerText || undefined,
  }) as CSSProperties
