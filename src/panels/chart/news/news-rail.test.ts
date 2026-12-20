// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { NewsRow } from '../../kit/news/news-data'
import {
  daysParams,
  NEWS_NOTE_FULL_MIN,
  newsNoteCompact,
  groupByImpact,
  railParams,
  remainingCount,
  setNewsNote,
  setRailTarget,
  type RailTarget,
} from './news-rail'

const day: RailTarget = {
  kind: 'day',
  symbol: '605990.XSHG',
  market: 'cn',
  from: '2026-11-24',
  to: '2026-11-24',
  range: null,
}

describe('事件栏的查询参数（#2189）', () => {
  it('一天：参数与 GET /api/feed?symbol=&market=&tradeDate= 完全一致（没有别的键）', () => {
    expect(railParams(day, {})).toEqual({ symbol: '605990.XSHG', market: 'cn', tradeDate: '2026-11-24' })
  })
  it('图表上的过滤原样带上，两边口径一样', () => {
    expect(railParams(day, { impact: '公告', direction: 'positive' })).toEqual({
      symbol: '605990.XSHG',
      market: 'cn',
      tradeDate: '2026-11-24',
      impact: '公告',
      direction: 'positive',
    })
  })
  it('几天（周线月线、区间）用 tradeDateFrom / tradeDateTo', () => {
    expect(railParams({ ...day, to: '2026-11-26' }, {})).toEqual({
      symbol: '605990.XSHG',
      market: 'cn',
      tradeDateFrom: '2026-11-24',
      tradeDateTo: '2026-11-26',
    })
  })
  it('「另有 N 条」：news.days 的查询用同一份条件（起止日期、过滤），总数减去已取的；数不出来是 null', () => {
    expect(daysParams({ ...day, to: '2026-11-26' }, { impact: '公告' })).toEqual({
      symbol: '605990.XSHG',
      market: 'cn',
      tradeDateFrom: '2026-11-24',
      tradeDateTo: '2026-11-26',
      impact: '公告',
    })
    expect(remainingCount(2300, 2000)).toBe(300)
    expect(remainingCount(2000, 2000)).toBeNull()
    expect(remainingCount(1999, 2000)).toBeNull()
  })
  it('设定与清除不抛错（没变不通知）', () => {
    setRailTarget('t', day)
    setRailTarget('t', day)
    setRailTarget('t', null)
    setNewsNote('t', 'x')
    setNewsNote('t', null)
  })
})

const item = (key: string, impact: string | null, tagged = true): NewsRow => ({
  key,
  groupId: null,
  seq: null,
  time: 1,
  firstSeenAt: null,
  timeBasis: null,
  source: '',
  sourceId: '',
  title: key,
  url: null,
  sourcesCount: 1,
  memberSources: [],
  category: null,
  symbols: [],
  tagged,
  impact,
  direction: null,
  gist: null,
  themes: null,
  market: 'cn',
  tradeDate: null,
  session: null,
})

describe('区间栏按影响类型分组', () => {
  const order = new Map([
    ['公告', 0],
    ['政策与监管', 1],
    ['市场情绪', 5],
  ])
  it('组序照分类表，没标过的放最后，每组带自己的行', () => {
    const groups = groupByImpact(
      [item('a', '市场情绪'), item('b', null, false), item('c', '公告'), item('d', '公告'), item('e', null)],
      order,
    )
    expect(groups.map((group) => [group.impact, group.rows.map((row) => row.key)])).toEqual([
      ['公告', ['c', 'd']],
      ['市场情绪', ['a']],
      [null, ['b', 'e']],
    ])
  })
  it('表里没有的类型排在表里有的后面、没标过的前面', () => {
    const groups = groupByImpact([item('a', '新类型'), item('b', null, false), item('c', '公告')], order)
    expect(groups.map((group) => group.impact)).toEqual(['公告', '新类型', null])
  })
})

describe('窄图上新闻说明缩成图标（PR #2433 第 96 轮评审）', () => {
  it('320、480 px 宽的绘图区缩成图标，900 px 照常写全文；还没量到宽度写全文', () => {
    expect(newsNoteCompact(320)).toBe(true)
    expect(newsNoteCompact(480)).toBe(true)
    expect(newsNoteCompact(NEWS_NOTE_FULL_MIN - 1)).toBe(true)
    expect(newsNoteCompact(NEWS_NOTE_FULL_MIN)).toBe(false)
    expect(newsNoteCompact(900)).toBe(false)
    expect(newsNoteCompact(null)).toBe(false)
  })
})
