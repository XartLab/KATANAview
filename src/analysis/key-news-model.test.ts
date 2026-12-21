// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯的界面整形：夹具是 cn.keyNews 的一张真输出（key-news.fixture.json），这里加自选与持仓、筛选、切 Top6。
import { describe, expect, it } from 'vite-plus/test'
import { eventsOf, filterNews, KEY_NEWS_TOP, sourcesOf, splitTop } from './key-news-model'
import fixture from './key-news.fixture.json'

const events = eventsOf(fixture.table.rows, fixture.mine)

describe('重点资讯：自选持仓、Top6、筛选', () => {
  it('自选与持仓加进理由，有理由的是重点', () => {
    const byId = Object.fromEntries(events.map((event) => [event.id, event]))
    expect(byId.n5?.reasons).toEqual(['flagged', 'regulation', 'watchlist'])
    expect(byId.n8?.reasons).toEqual(['watchlist'])
    expect(byId.n9?.reasons).toEqual(['holding'])
    expect(byId.n6?.key).toBe(false)
    expect(byId.n1).toMatchObject({ count: 2, firstTime: 900, sources: ['a', 'b'] })
  })

  it('首屏是重点的前 6 条，其余按时间倒序进更多', () => {
    const { top, more } = splitTop(events)
    expect(KEY_NEWS_TOP).toBe(6)
    expect(top.map((event) => event.id)).toEqual(['n5', 'n7', 'n8', 'n9', 'n10', 'n11'])
    expect(more.map((event) => event.id)).toEqual([
      'n1',
      'n3',
      'n4',
      'n6',
      'n12',
      'n15',
      'n16',
      'n17',
      'n18',
      'n19',
      'n20',
    ])
  })

  it('筛选：来源、只看重点、只看自选相关、关键字（标题、正文、代码、名字）', () => {
    const ids = (filter: Parameters<typeof filterNews>[1], nameOf?: (symbol: string) => string | undefined) =>
      filterNews(events, filter, nameOf).map((event) => event.id)
    expect(ids({ sources: ['b'] })).toEqual(['n1', 'n5', 'n9', 'n15', 'n16'])
    expect(ids({ sources: [] })).toHaveLength(events.length)
    expect(ids({ keyOnly: true })).toEqual(['n5', 'n7', 'n8', 'n9', 'n10', 'n11', 'n12'])
    expect(ids({ mineOnly: true })).toEqual(['n5', 'n8', 'n9'])
    expect(ids({ text: '比特币' })).toEqual(['n3', 'n4'])
    expect(ids({ text: '正文' })).toEqual(['n5'])
    expect(ids({ text: '000001' })).toEqual(['n9'])
    expect(ids({ text: '平安' }, (symbol) => (symbol === '000001.XSHE' ? '平安银行' : undefined))).toEqual(['n9'])
    expect(ids({ sources: ['a'], mineOnly: true, text: '封涨停' })).toEqual(['n8'])
  })

  it('公告带的公司名也能搜；来源快讯在前', () => {
    const rows = [
      { id: 'g1', time: 2, symbols: '600000.XSHG', names: '浦发银行', sources: 'announcements:cninfo', reasons: '' },
      { id: 'k1', time: 1, symbols: '', names: '', sources: 'news:eastmoney', reasons: 'policy,bogus' },
    ]
    const mixed = eventsOf(rows, { watchlist: [], holdings: [] })
    expect(filterNews(mixed, { text: '浦发' }).map((event) => event.id)).toEqual(['g1'])
    expect(mixed[1]?.reasons).toEqual(['policy'])
    expect(sourcesOf(mixed)).toEqual(['news:eastmoney', 'announcements:cninfo'])
  })
})
