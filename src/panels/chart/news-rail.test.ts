// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { railParams, setNewsNote, setRailTarget, type RailTarget } from './news-rail'

const day: RailTarget = { symbol: '605990.XSHG', market: 'cn', from: '2026-11-24', to: '2026-11-24', range: null }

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
  it('设定与清除不抛错（没变不通知）', () => {
    setRailTarget('t', day)
    setRailTarget('t', day)
    setRailTarget('t', null)
    setNewsNote('t', 'x')
    setNewsNote('t', null)
  })
})
