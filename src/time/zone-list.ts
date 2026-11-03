// SPDX-License-Identifier: AGPL-3.0-only
import { zoneOffsetMs } from '@katanaview/chart'
import { i18n } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { intlLocale } from '../i18n/intl-locale'
import { sourceText } from '../i18n/names'
import {
  cityOf,
  COMMON_CITIES,
  decodeDisplayZone,
  ianaZones,
  localZoneName,
  zoneOffsetLabel,
  type DisplayZone,
} from './zone'

// 选显示时区的列表（菜单 › 设置 › 时区）：顶上一组「常用」（本地、UTC、当前图表品种的交易所时区，加上海、香港、东京、新加坡、悉尼、伦敦、
// 纽约、芝加哥），其余是浏览器认的全部 IANA 时区（Intl.supportedValuesOf，不手写表），按偏移从小到大排。
// 每行写「(UTC+8) 上海」：偏移加城市（偏移按 at 那一刻算，夏令时在内）。常用的城市写中文；其余用 IANA 最后一段（下划线换空格），
// 旁边灰字放 Intl 的中文通用名（北美东部夏令时间）。搜索同时认城市、IANA 名、中文通用名、偏移。
// 写法照 TradingView 的时区菜单（「(UTC+8) 上海」按偏移排）：这个写法 2026-10-17 来自主会话的转述，TradingView 帮助中心的
// 图表库文档（charting-library-docs/ui_elements/timezones）只列了支持的时区 id、没写条目的格式与排序，写法待核对。

export type ZoneGroup = 'common' | 'all'

export type ZoneRow = {
  zone: DisplayZone
  group: ZoneGroup
  /** 行的主名字：(UTC+8) 上海。 */
  name: string
  /** 名字后面的灰字：IANA 名、中文通用名等。 */
  detail: string
  /** 搜索用的小写文本（界面语言的名字、IANA 名、偏移，以及中文源文名字：中文搜索照旧能找到）。 */
  haystack: string
}

const COMMON_CITY = new Map(COMMON_CITIES)

/** 通用名（Intl 的 long 时区名）：locale 是界面语言；搜索另外按 zh-CN 查一遍，中文名照样认。 */
function genericName(zone: string, at: number, locale: string): string {
  try {
    const part = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'long' })
      .formatToParts(at)
      .find((item) => item.type === 'timeZoneName')
    return part?.value ?? ''
  } catch {
    return ''
  }
}

const join = (...items: string[]) => items.filter(Boolean).join(' · ')

function row(
  zone: DisplayZone,
  group: ZoneGroup,
  at: number,
  parts: { title: string; detail: string[]; extra?: string; search?: string },
): ZoneRow {
  const offset = zoneOffsetLabel(zone, at)
  return {
    zone,
    group,
    name: zone === 'utc' ? parts.title : `(${offset}) ${parts.title}`,
    detail: join(...parts.detail),
    haystack:
      `${parts.title} ${parts.detail.join(' ')} ${parts.extra ?? ''} ${offset} (${offset}) ${parts.search ?? ''}`.toLowerCase(),
  }
}

/**
 * 全部行：常用在前，其余按偏移升序（同偏移按城市名）。exchangeZone 是当前图表品种所在交易所的 IANA 名（没有就 null）：
 * 跟本地、UTC 或常用里某个时区是同一个时，不另起一行，在那一行的灰字里注明「当前图表的交易所」。
 */
export function zoneRows(at: number, exchangeZone: string | null = null): ZoneRow[] {
  const local = localZoneName()
  const exchange = exchangeZone === null ? null : decodeDisplayZone(exchangeZone)
  const locale = intlLocale()
  const note = (zone: DisplayZone) => (exchange === zone ? t`当前图表的交易所` : '')
  const common: ZoneRow[] = [
    row('local', 'common', at, {
      title: t`本地`,
      detail: [t`跟电脑一致`, local, note('local')],
      extra: `local ${local}`,
    }),
    row('utc', 'common', at, { title: 'UTC', detail: [t`协调世界时`, note('utc')], extra: 'gmt' }),
  ]
  const known = new Set<DisplayZone>(['local', 'utc'])
  if (exchange !== null && !known.has(exchange) && !COMMON_CITY.has(exchange)) {
    known.add(exchange)
    common.push(
      row(exchange, 'common', at, {
        title: t`交易所 · ${cityOf(exchange)}`,
        detail: [exchange, genericName(exchange, at, locale), t`当前图表的交易所`],
        extra: exchange.replaceAll('_', ' '),
        // 搜索别名是数据（中文的搜索词），不是界面文字：交易所行也能用「交易所」搜到。
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词
        search: `交易所 ${genericName(exchange, at, 'zh-CN')}`,
      }),
    )
  }
  for (const [zone, city] of COMMON_CITIES) {
    known.add(zone)
    common.push(
      row(zone, 'common', at, {
        title: i18n._(city),
        detail: [zone, genericName(zone, at, locale), note(zone)],
        extra: `${cityOf(zone)} ${zone.replaceAll('_', ' ')}`,
        search: `${sourceText(city)} ${genericName(zone, at, 'zh-CN')}`,
      }),
    )
  }
  const rest = ianaZones()
    .filter((zone) => !known.has(zone) && zone !== 'UTC')
    .map((zone) => ({ zone, offset: zoneOffsetMs(at, zone), city: cityOf(zone) }))
    .sort((a, b) => a.offset - b.offset || a.city.localeCompare(b.city))
    .map(({ zone, city }) =>
      row(zone, 'all', at, {
        title: city,
        detail: [zone, genericName(zone, at, locale)],
        extra: zone.replaceAll('_', ' '),
        search: genericName(zone, at, 'zh-CN'),
      }),
    )
  return [...common, ...rest]
}

/** 按搜索词筛：空格隔开的几个词都要出现（城市、IANA 名、中文名、偏移里任一处）；顺序不变。 */
export function filterZoneRows(rows: readonly ZoneRow[], query: string): ZoneRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length === 0 ? [...rows] : rows.filter((item) => words.every((word) => item.haystack.includes(word)))
}
