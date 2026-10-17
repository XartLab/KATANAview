import { describe, expect, it } from 'vite-plus/test'
import { filterZoneRows, zoneRows } from './zone-list'

const AT = Date.parse('2026-10-17T00:00:00Z')

describe('选时区的列表', () => {
  const rows = zoneRows(AT)

  it('本地与 UTC 排在最前，后面是浏览器认的 IANA 时区', () => {
    expect(rows.slice(0, 2).map((row) => row.zone)).toEqual(['local', 'utc'])
    expect(rows.length).toBeGreaterThan(300)
    expect(rows.find((row) => row.zone === 'Asia/Shanghai')?.detail).toContain('UTC+8')
    // UTC 不重复列
    expect(rows.filter((row) => row.zone === 'utc' || row.name === 'UTC')).toHaveLength(1)
  })

  it('偏移按那一刻算：纽约十月是 UTC-4，十二月是 UTC-5', () => {
    const ny = (at: number) => zoneRows(at).find((row) => row.zone === 'America/New_York')!.detail
    expect(ny(AT)).toContain('UTC-4')
    expect(ny(Date.parse('2026-12-17T00:00:00Z'))).toContain('UTC-5')
  })

  it('搜索：认时区名（下划线当空格）、中文通用名、偏移，几个词都要中', () => {
    const find = (query: string) => filterZoneRows(rows, query).map((row) => row.zone)
    expect(find('shanghai').filter((zone) => zone !== 'local')).toEqual(['Asia/Shanghai'])
    expect(find('new york')).toContain('America/New_York')
    expect(find('中国')).toContain('Asia/Shanghai')
    expect(find('utc+5:30').some((zone) => /^Asia\/(Kolkata|Calcutta)$/.test(zone))).toBe(true)
    expect(find('asia utc+8')).toContain('Asia/Shanghai')
    expect(find('asia utc+8')).not.toContain('America/New_York')
    expect(find('不存在的时区')).toEqual([])
    expect(find('')).toHaveLength(rows.length)
    expect(find('utc')).toContain('utc')
  })
})
