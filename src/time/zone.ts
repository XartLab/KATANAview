// SPDX-License-Identifier: AGPL-3.0-only
import { formatUtcOffset, isValidTimeZone, zoneOffsetMs, type TimeZoneMode } from '@katanaview/chart'
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'

// 显示时区：时间写成什么字。只管显示，不管交易所的日历（日周月柱怎么切、交易时段，决策记录 0023 与 #193 第二步）。
// 一个全局偏好（Prefs.displayZone），所有面板、图表一起用；图表可以单独改（chartZone）。时区换算本身在图表包的
// model/zone.ts（IANA 名交给浏览器的 Intl，夏令时不手写），这里只是应用这一侧的名字、列表和标签。

/** 'local' 跟电脑一致，'utc'，或 IANA 时区名（Asia/Shanghai）。 */
export type DisplayZone = TimeZoneMode

/** 用户 2026-10-17 定的默认值：本地（所有面板一个钟，跟电脑一致）。 */
export const DEFAULT_DISPLAY_ZONE: DisplayZone = 'local'

/** 值 → 显示时区；不是个认得的时区是 null。IANA 名换成浏览器认的规范写法，UTC 的各种别名归到 'utc'。 */
export function parseDisplayZone(value: unknown): DisplayZone | null {
  if (typeof value !== 'string') return null
  if (value === 'local' || value === 'utc') return value
  if (!isValidTimeZone(value)) return null
  const canonical = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
  return canonical === 'UTC' || canonical === 'Etc/UTC' ? 'utc' : canonical
}

/** 存档里读出来的值 → 显示时区；不认识的回默认（旧存档里没有这一项也走这里，不写迁移）。 */
export const decodeDisplayZone = (value: unknown): DisplayZone => parseDisplayZone(value) ?? DEFAULT_DISPLAY_ZONE

// 格式器只建一次：绘图层每次读时区都问一遍，每次新建一个会随面板数线性变慢（#1418）。进程里系统时区改了要刷新页面才跟上。
let localFormatter: Intl.DateTimeFormat | undefined

/** 这台电脑的 IANA 时区名（'本地'指的就是它）。 */
export const localZoneName = (): string => (localFormatter ??= new Intl.DateTimeFormat()).resolvedOptions().timeZone

/** 浏览器认的全部 IANA 时区名（Intl.supportedValuesOf）；老浏览器没有这个函数时是空的，只剩本地和 UTC 两项。 */
export function ianaZones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return []
  }
}

/** 这一刻这个时区的偏移写法：UTC、UTC+8、UTC-4。 */
export const zoneOffsetLabel = (zone: DisplayZone, at: number = Date.now()): string =>
  formatUtcOffset(zoneOffsetMs(at, zone))

/** 短名，放在读数旁边：本地 / UTC / 时区名（Asia/Shanghai）。 */
export const zoneShort = (zone: DisplayZone): string => (zone === 'local' ? t`本地` : zone === 'utc' ? 'UTC' : zone)

/** 常用的八个城市（IANA 名 → 中文名），顺序就是时区列表「常用」组里的顺序。Intl 不提供城市中文名，所以手写。 */
export const COMMON_CITIES: readonly (readonly [string, MessageDescriptor])[] = [
  ['Asia/Shanghai', msg`上海`],
  ['Asia/Hong_Kong', msg`香港`],
  ['Asia/Tokyo', msg`东京`],
  ['Asia/Singapore', msg`新加坡`],
  ['Australia/Sydney', msg`悉尼`],
  ['Europe/London', msg`伦敦`],
  ['America/New_York', msg`纽约`],
  ['America/Chicago', msg`芝加哥`],
]
const COMMON_CITY = new Map(COMMON_CITIES)

/** IANA 名的最后一段，下划线换空格：America/Argentina/Buenos_Aires → Buenos Aires。 */
export const cityOf = (zone: string): string => (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ')

/** 城市名：常用的八个写中文，其余用 IANA 最后一段。 */
export const cityName = (zone: string): string => {
  const city = COMMON_CITY.get(zone)
  return city === undefined ? cityOf(zone) : i18n._(city)
}

/** 菜单项后面的灰字：这个时区现在是什么——本地 UTC+8、UTC、纽约 UTC-4、Berlin UTC+2。 */
export function zoneHint(zone: DisplayZone, at: number = Date.now()): string {
  if (zone === 'utc') return 'UTC'
  return `${zone === 'local' ? t`本地` : cityName(zone)} ${zoneOffsetLabel(zone, at)}`
}

/** 全名，说明输入框按哪个时区解读：本地（Asia/Shanghai，UTC+8）、UTC、Asia/Shanghai（UTC+8）。偏移按 at 那一刻算（夏令时）。 */
export function zoneLabel(zone: DisplayZone, at: number = Date.now()): string {
  if (zone === 'utc') return 'UTC'
  if (zone === 'local') return t`本地（${localZoneName()}，${zoneOffsetLabel(zone, at)}）`
  return t`${zone}（${zoneOffsetLabel(zone, at)}）`
}

/** 图表自己的时区设置：跟随全局（默认）、交易所、UTC、本地。 */
export type ChartZoneSetting = 'global' | 'exchange' | 'utc' | 'local'

/** 图表时区下拉的选项（设置 › 时间轴与时间轴右键菜单共用）。是函数：文字现读，切语言跟着变。 */
export const chartZoneSettings = (): readonly (readonly [ChartZoneSetting, string])[] => [
  ['global', t`跟随全局`],
  ['exchange', t`交易所`],
  ['utc', 'UTC'],
  ['local', t`本地`],
]

/**
 * 图表实际按哪个时区画。exchange：品种所在交易所的时区（市场包的交易所目录，symbolTimeZone）；品种没有交易所或交易所不认识时
 * 没有可用的时区，退回全局（不猜），读数旁写明的是实际用的那个。存档里的旧值（'local'、'utc'）原样有效，不认识的值当跟随全局。
 */
export function chartZone(setting: unknown, display: DisplayZone, exchange: string | null): DisplayZone {
  switch (setting) {
    case 'utc':
      return 'utc'
    case 'local':
      return 'local'
    case 'exchange':
      return exchange === null ? display : decodeDisplayZone(exchange)
    default:
      return display
  }
}
