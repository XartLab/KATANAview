// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { matchesSetting, searchPages } from './settings-search'

const pages = [
  {
    id: 'sound',
    items: [
      { id: 'master', title: '提示音', description: '告警触发时响的总开关' },
      { id: 'volume', title: '音量', description: '提示音的大小' },
    ],
  },
  { id: 'time', items: [{ id: 'zone', title: '时区', description: '图表时间轴用哪个时区，UTC 或本地' }] },
]

describe('设置窗口的搜索', () => {
  it('按标题与说明过滤，不分大小写；空查询全部命中', () => {
    expect(matchesSetting(pages[0].items[1], '音量')).toBe(true)
    expect(matchesSetting(pages[0].items[0], '总开关')).toBe(true)
    expect(matchesSetting(pages[1].items[0], 'utc')).toBe(true)
    expect(matchesSetting(pages[0].items[1], '总开关')).toBe(false)
    expect(matchesSetting(pages[0].items[1], '   ')).toBe(true)
  })

  it('多个词都出现才算命中', () => {
    expect(matchesSetting(pages[0].items[0], '告警 开关')).toBe(true)
    expect(matchesSetting(pages[0].items[0], '告警 时区')).toBe(false)
  })

  it('按页给出命中的项，没命中的页不出现', () => {
    const result = searchPages(pages, '音量')
    expect([...result.keys()]).toEqual(['sound'])
    expect([...result.get('sound')!]).toEqual(['volume'])
    expect(searchPages(pages, '没有这个').size).toBe(0)
    expect([...searchPages(pages, '').keys()]).toEqual(['sound', 'time'])
  })
})
