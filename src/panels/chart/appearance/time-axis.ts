// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import {
  DATE_FORMAT_IDS,
  DEFAULT_TIME_FORMAT,
  formatDate,
  type ChartOptions,
  type DateFormat,
  type HourFormat,
} from '@katanaview/chart'
import { intlLocale } from '../../../i18n/intl-locale'
import type { FieldSpec } from '../../kit/types'
import type { Text } from '../../../i18n/text'

// 设置 › 时间轴：时间标签带星期、日期格式、小时制。
// 照 TradingView 的 Chart settings › Scales and lines › Time scale 的三项：Day of week on labels、Date format、Time hours format
// （对齐表 docs/parity/tradingview.md 第 4.27、4.28、4.29 行。日期格式的清单与顺序出自 #294 里 2026-10-15 在 TradingView 图表设置下拉里的实测评论；
// 默认值 1997-09-29 那种（年-月-日）是我们自己的，TradingView 的出厂默认待核对。）
// 星期和日期格式管「写完整日期」的地方：十字线在时间轴上的标签、数据窗口里的时间；时间轴上的年、月、日刻度本来就只写那一级，不带星期。
// 小时制还管时间轴上时分刻度的写法。默认值就是加这些设置之前图上的写法（周四 2026-10-15 14:30，24 小时）。
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）。

/**
 * 各日期格式的下拉写法：拿 TradingView 下拉用的那个例子（1997-09-29，周一）当例子，用引擎写日期的函数生成、按当前界面语言写月份名
 * （不带星期，星期由开关管），所以下拉里看到的就是图上会写的，中文界面是 9月 29, 1997，英文是 Sep 29, 1997。按语言缓存。
 */
const EXAMPLE = [1997, 8, 29] as const
const formatsByLocale = new Map<string, readonly (readonly [DateFormat, Text])[]>()
export function dateFormatOptions(locale: string): readonly (readonly [DateFormat, Text])[] {
  let options = formatsByLocale.get(locale)
  if (!options) {
    options = DATE_FORMAT_IDS.map((id) => [id, formatDate(...EXAMPLE, id, locale)] as const)
    formatsByLocale.set(locale, options)
  }
  return options
}
export const HOUR_FORMATS = [
  ['24', msg`24 小时`],
  ['12', msg`12 小时`],
] as const satisfies readonly (readonly [HourFormat, Text])[]

export const timeAxisFields: FieldSpec[] = [
  {
    key: 'timeWeekday',
    label: msg`时间标签带星期`,
    tab: 'timeAxis',
    type: 'bool',
    default: DEFAULT_TIME_FORMAT.weekday,
    tip: msg`十字线在时间轴上的时间标签、数据窗口里的日期前面写周几（照 TradingView）；时间轴上的日期刻度不带`,
  },
  {
    key: 'dateFormat',
    label: msg`日期格式`,
    tab: 'timeAxis',
    type: 'enum',
    default: DEFAULT_TIME_FORMAT.dateFormat,
    // 取值时才按当时的界面语言生成：设置页每次渲染读一遍，切语言后下拉跟着变。
    get options() {
      return dateFormatOptions(intlLocale())
    },
    tip: msg`十字线的时间标签与数据窗口里日期的写法（下拉里是 1997 年 9 月 29 日的写法，照 TradingView）；季度、只有月份的格式不写几号`,
  },
  {
    key: 'hourFormat',
    label: msg`小时制`,
    tab: 'timeAxis',
    type: 'enum',
    default: DEFAULT_TIME_FORMAT.hours,
    options: HOUR_FORMATS,
    tip: msg`十字线的时间标签、数据窗口和时间轴上的时分刻度：24 小时写 14:30，12 小时写 2:30 PM`,
  },
  {
    key: 'pinLeftOnIntervalChange',
    label: msg`换周期时图表靠左`,
    tab: 'timeAxis',
    type: 'bool',
    default: false,
    tip: msg`换周期后，图左边那一刻保持不动（缩放不变），而不是跳到最新的一根；换到更粗的周期时右边会空出一块，更细的周期会先往前补历史`,
  },
]

const oneOf = <T extends string>(options: readonly (readonly [T, unknown])[], value: unknown, fallback: T): T =>
  options.find(([id]) => id === value)?.[0] ?? fallback

/** 设置 → 引擎的时间写法选项；认不得的值回到默认。 */
export function timeFormatOptions(settings: Record<string, unknown>): ChartOptions['timeFormat'] {
  return {
    dateFormat: oneOf(
      DATE_FORMAT_IDS.map((id) => [id, id] as const),
      settings.dateFormat,
      DEFAULT_TIME_FORMAT.dateFormat,
    ),
    weekday: settings.timeWeekday !== false,
    hours: oneOf(HOUR_FORMATS, settings.hourFormat, DEFAULT_TIME_FORMAT.hours),
  }
}
