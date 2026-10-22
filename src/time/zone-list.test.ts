// SPDX-License-Identifier: AGPL-3.0-only
import { zoneOffsetMs } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { filterZoneRows, zoneRows } from './zone-list'

const AT = Date.parse('2026-10-17T00:00:00Z')
const COMMON = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
]

describe('选时区的列表', () => {
  const rows = zoneRows(AT)

  it('常用在前：本地、UTC、上海、香港、东京、新加坡、悉尼、伦敦、纽约、芝加哥；其余不再重复它们', () => {
    const common = rows.filter((row) => row.group === 'common').map((row) => row.zone)
    expect(common).toEqual(['local', 'utc', ...COMMON])
    expect(rows.slice(0, common.length).every((row) => row.group === 'common')).toBe(true)
    expect(rows.length).toBeGreaterThan(300)
    for (const zone of ['utc', ...COMMON]) expect(rows.filter((row) => row.zone === zone)).toHaveLength(1)
    expect(rows.filter((row) => row.name === 'UTC')).toHaveLength(1)
  })

  it('每行写「(UTC+8) 上海」：常用的城市是中文，其余是 IANA 最后一段（下划线换空格），灰字有 IANA 名', () => {
    const name = (zone: string) => rows.find((row) => row.zone === zone)!.name
    expect(name('Asia/Shanghai')).toBe('(UTC+8) 上海')
    expect(name('America/New_York')).toBe('(UTC-4) 纽约')
    // 浏览器给的 IANA 名可能带中间段（America/Argentina/Buenos_Aires）也可能不带，按实际有的那个断言
    const buenos = rows.find((row) => row.zone.endsWith('/Buenos_Aires'))!
    expect(buenos.name).toBe('(UTC-3) Buenos Aires')
    expect(buenos.detail).toContain(buenos.zone)
    expect(name('utc')).toBe('UTC')
    expect(rows.find((row) => row.zone === 'America/New_York')!.detail).toContain('北美东部')
  })

  it('其余按偏移从小到大排（UTC-12 到 UTC+14），同偏移按城市名', () => {
    const rest = rows.filter((row) => row.group === 'all')
    const offsets = rest.map((row) => zoneOffsetMs(AT, row.zone))
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
    expect(offsets[0]).toBeLessThan(offsets.at(-1)!)
    const sameOffset = rest.filter((row) => zoneOffsetMs(AT, row.zone) === 8 * 3_600_000)
    const names = sameOffset.map((row) => row.name.replace(/^\(UTC\+8\) /, ''))
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
  })

  it('偏移按那一刻算：纽约十月是 UTC-4，十二月是 UTC-5', () => {
    const ny = (at: number) => zoneRows(at).find((row) => row.zone === 'America/New_York')!.name
    expect(ny(AT)).toContain('UTC-4')
    expect(ny(Date.parse('2026-12-17T00:00:00Z'))).toContain('UTC-5')
  })

  it('搜索：城市（含中文「纽约」）、IANA 名（下划线当空格）、中文通用名、偏移，几个词都要中', () => {
    const find = (query: string) => filterZoneRows(rows, query).map((row) => row.zone)
    expect(find('纽约')).toEqual(['America/New_York'])
    expect(find('上海')).toEqual(['Asia/Shanghai'])
    expect(find('shanghai').filter((zone) => zone !== 'local')).toEqual(['Asia/Shanghai'])
    expect(find('new york')).toContain('America/New_York')
    expect(find('北美东部')).toContain('America/New_York')
    expect(find('中国')).toContain('Asia/Shanghai')
    expect(find('buenos aires').some((zone) => zone.endsWith('/Buenos_Aires'))).toBe(true)
    expect(find('utc+5:30').some((zone) => /^Asia\/(Kolkata|Calcutta)$/.test(zone))).toBe(true)
    expect(find('asia utc+8')).toContain('Asia/Shanghai')
    expect(find('asia utc+8')).not.toContain('America/New_York')
    expect(find('不存在的时区')).toEqual([])
    expect(find('')).toHaveLength(rows.length)
    expect(find('utc')).toContain('utc')
  })

  it('搜索结果保持列表的顺序（常用在前）', () => {
    const found = filterZoneRows(rows, 'utc+8')
    const firstAll = found.findIndex((row) => row.group === 'all')
    expect(found.slice(0, firstAll).every((row) => row.group === 'common')).toBe(true)
    expect(found.slice(firstAll).every((row) => row.group === 'all')).toBe(true)
  })

  it('当前图表品种的交易所时区：不在常用里就加一行「交易所」；已经在里面的不重复，在那一行注明', () => {
    const berlin = zoneRows(AT, 'Europe/Berlin')
    expect(berlin.slice(0, 3).map((row) => row.zone)).toEqual(['local', 'utc', 'Europe/Berlin'])
    expect(berlin[2].name).toBe('(UTC+2) 交易所 · Berlin')
    expect(berlin.filter((row) => row.zone === 'Europe/Berlin')).toHaveLength(1)
    const tokyo = zoneRows(AT, 'Asia/Tokyo')
    expect(tokyo.filter((row) => row.zone === 'Asia/Tokyo')).toHaveLength(1)
    expect(tokyo.find((row) => row.zone === 'Asia/Tokyo')!.detail).toContain('当前图表的交易所')
    expect(tokyo.map((row) => row.zone).slice(0, 3)).toEqual(['local', 'utc', 'Asia/Shanghai'])
    // 模拟市场的交易所是 UTC：UTC 行注明，不另起一行
    const sim = zoneRows(AT, 'UTC')
    expect(sim.filter((row) => row.zone === 'utc')).toHaveLength(1)
    expect(sim.find((row) => row.zone === 'utc')!.detail).toContain('当前图表的交易所')
    expect(zoneRows(AT, null).some((row) => row.detail.includes('当前图表的交易所'))).toBe(false)
  })
})
