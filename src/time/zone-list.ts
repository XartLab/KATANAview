import { ianaZones, localZoneName, zoneOffsetLabel, type DisplayZone } from './zone'

// 选显示时区的列表（菜单 › 时区）：本地、UTC，然后是浏览器认的全部 IANA 时区（Intl.supportedValuesOf，不手写表）。
// 每行带那一刻的偏移（夏令时按 at 算）与中文通用名（Intl 的 zh-CN 时区名，如「美国东部标准时间」），搜索认时区名、
// 中文名、偏移（「+8」「utc+5:30」）。

export type ZoneRow = {
  zone: DisplayZone
  /** 行的主名字：本地 / UTC / Asia/Shanghai。 */
  name: string
  /** 名字后面的小字：偏移与中文通用名。 */
  detail: string
  /** 搜索用的小写文本。 */
  haystack: string
}

function chineseName(zone: string, at: number): string {
  try {
    const part = new Intl.DateTimeFormat('zh-CN', { timeZone: zone, timeZoneName: 'long' })
      .formatToParts(at)
      .find((item) => item.type === 'timeZoneName')
    return part?.value ?? ''
  } catch {
    return ''
  }
}

const join = (...items: string[]) => items.filter(Boolean).join(' · ')

export function zoneRows(at: number): ZoneRow[] {
  const local = localZoneName()
  const rows: ZoneRow[] = [
    {
      zone: 'local',
      name: '本地',
      detail: join('跟电脑一致', local, zoneOffsetLabel('local', at)),
      haystack: `本地 local ${local} ${zoneOffsetLabel('local', at)}`.toLowerCase(),
    },
    { zone: 'utc', name: 'UTC', detail: '协调世界时', haystack: 'utc 协调世界时 gmt' },
  ]
  for (const zone of ianaZones()) {
    if (zone === 'UTC') continue
    const offset = zoneOffsetLabel(zone, at)
    const chinese = chineseName(zone, at)
    rows.push({
      zone,
      name: zone,
      detail: join(offset, chinese),
      haystack: `${zone.replaceAll('_', ' ')} ${zone} ${chinese} ${offset}`.toLowerCase(),
    })
  }
  return rows
}

/** 按搜索词筛：空格隔开的几个词都要出现（时区名、中文名、偏移里任一处）。 */
export function filterZoneRows(rows: readonly ZoneRow[], query: string): ZoneRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length === 0 ? [...rows] : rows.filter((row) => words.every((word) => row.haystack.includes(word)))
}
