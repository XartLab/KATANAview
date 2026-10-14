import { DEFAULT_TIME_FORMAT, formatDate, type ChartOptions, type DateFormat, type HourFormat } from '@katanaview/chart'
import type { FieldSpec } from '../kit/types'

// 设置 › 时间轴：时间标签带星期、日期格式、小时制。
// 照 TradingView 的 Chart settings › Scales and lines › Time scale 的三项：Day of week on labels、Date format、Time hours format
// （对齐表 docs/parity/tradingview.md 第 4.27、4.28、4.29 行。帮助页 https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/
// 2026-10-15 读到的原话：Time scale 可「display weekdays, choose date and hours format, and also pin chart to the left when changing intervals」；
// 它没有列出具体有哪几种日期格式与默认值，所以格式清单与默认值待核对）。
// 星期和日期格式管「写完整日期」的地方：十字线在时间轴上的标签、数据窗口里的时间；时间轴上的年、月、日刻度本来就只写那一级，不带星期。
// 小时制还管时间轴上时分刻度的写法。默认值就是加这些设置之前图上的写法（2026-10-15 周四 14:30，24 小时）。
// 设置 → 引擎选项的映射放在这里（纯函数，不碰 DOM，好测）。

/** 各日期格式的下拉写法：拿一个固定的日子（2026-10-15）当例子，用引擎写日期的函数生成，下拉里看到的就是图上会写的。 */
const EXAMPLE = [2026, 9, 15] as const
const dateOption = (id: DateFormat): readonly [DateFormat, string] => [id, formatDate(...EXAMPLE, id)]
export const DATE_FORMATS = [
  dateOption('ymd'),
  dateOption('dmy'),
  dateOption('mdy'),
  dateOption('cn'),
  dateOption('dMonY'),
] as const
export const HOUR_FORMATS = [
  ['24', '24 小时'],
  ['12', '12 小时'],
] as const satisfies readonly (readonly [HourFormat, string])[]

export const timeAxisFields: FieldSpec[] = [
  {
    key: 'timeWeekday',
    label: '时间标签带星期',
    tab: 'timeAxis',
    type: 'bool',
    default: DEFAULT_TIME_FORMAT.weekday,
    tip: '十字线在时间轴上的时间标签、数据窗口里的时间后面写周几；时间轴上的日期刻度不带',
  },
  {
    key: 'dateFormat',
    label: '日期格式',
    tab: 'timeAxis',
    type: 'enum',
    default: DEFAULT_TIME_FORMAT.dateFormat,
    options: DATE_FORMATS,
    tip: '十字线的时间标签与数据窗口里日期的写法（下拉里是 2026 年 10 月 15 日的写法）',
  },
  {
    key: 'hourFormat',
    label: '小时制',
    tab: 'timeAxis',
    type: 'enum',
    default: DEFAULT_TIME_FORMAT.hours,
    options: HOUR_FORMATS,
    tip: '十字线的时间标签、数据窗口和时间轴上的时分刻度：24 小时写 14:30，12 小时写 2:30 PM',
  },
  {
    key: 'pinLeftOnIntervalChange',
    label: '换周期时图表靠左',
    tab: 'timeAxis',
    type: 'bool',
    default: false,
    tip: '换周期后，图左边那一刻保持不动（缩放不变），而不是跳到最新的一根；换到更粗的周期时右边会空出一块，更细的周期会先往前补历史',
  },
]

const oneOf = <T extends string>(options: readonly (readonly [T, string])[], value: unknown, fallback: T): T =>
  options.find(([id]) => id === value)?.[0] ?? fallback

/** 设置 → 引擎的时间写法选项；认不得的值回到默认。 */
export function timeFormatOptions(settings: Record<string, unknown>): ChartOptions['timeFormat'] {
  return {
    dateFormat: oneOf(DATE_FORMATS, settings.dateFormat, DEFAULT_TIME_FORMAT.dateFormat),
    weekday: settings.timeWeekday !== false,
    hours: oneOf(HOUR_FORMATS, settings.hourFormat, DEFAULT_TIME_FORMAT.hours),
  }
}
