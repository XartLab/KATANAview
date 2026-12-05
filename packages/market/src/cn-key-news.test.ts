// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯的金样例（#2712）：cn-key-news.vectors.json 是手算的。逐条的期望：
// n1/n2 同一事件（相似度 0.76、数字 {11,15.5} 含于 {11,131.9,15.5}），合成一条两家来源；n3/n4 字面很像（0.82）但跌破的价位不同，不合；
// n5 与后面编号相同的 n5 只算一次，与 n14 归一后完全相同（去空白与「！」），合成一条，n14 带来标红与自选品种；
// n6 是欧洲央行，不算政策；n7 央行、n11 国务院、n12 财政部是政策；n8 涉及自选、n9 涉及持仓、n10 来源标红。
// n17/n18 只差小数点、n19/n20 只差负号：数值不同甚至盈亏相反，不合（#2717 评审）。
// n15/n16 标题一字不差，但涉及的品种不重合（两家公司的同名公告），不合。
// 重点按时间倒序取前 6（n5 n7 n8 n9 n10 n11），n12 是第 7 条重点，跟普通的一起进「更多」。
import { describe, expect, it } from 'vite-plus/test'
import {
  filterNews,
  keyNews,
  KEY_NEWS_TOP,
  normalizeTitle,
  sameEvent,
  splitTop,
  titleNumbers,
  titleSimilarity,
  type NewsItem,
} from './cn-key-news'
import vectors from './cn-key-news.vectors.json'

const items = vectors.items as NewsItem[]
const events = keyNews(items, vectors.mine)

describe('重点资讯：归并、分层、Top6', () => {
  it('归并与分层对上金样例', () => {
    expect(
      events.map(({ id, count, sources, reasons, keywords, firstTime }) => ({
        id,
        count,
        sources,
        reasons,
        keywords,
        firstTime,
      })),
    ).toEqual(vectors.events)
    expect(events.find((event) => event.id === 'n5')?.symbols).toEqual(['605990.XSHG'])
  })

  it('首屏是重点的前 6 条，其余按时间倒序进更多', () => {
    const { top, more } = splitTop(events)
    expect(KEY_NEWS_TOP).toBe(6)
    expect(top.map((event) => event.id)).toEqual(vectors.top)
    expect(more.map((event) => event.id)).toEqual(vectors.more)
  })

  // #2717 评审：只差小数点、正负号或单位的标题，归一后不能相同，完全相同也要过数字这一关。
  it.each(vectors.pairs)('同一事件？$a / $b → $same', ({ a, b, same }) => {
    expect(sameEvent(a, b)).toBe(same)
  })

  it('相似度与数字条件', () => {
    expect(normalizeTitle(' 证监会：发布 新规！')).toBe('证监会发布新规')
    expect(titleNumbers('比特币跌破4.6万美元，日内跌7.89%')).toEqual(['4.6万', '7.89%'])
    expect(titleNumbers('1-2月营收+5%，净利润-1.2 亿')).toEqual(['1', '2', '5%', '-1.2亿'])
    expect(titleNumbers('美军F-16与LPR3.45%，成交1,000手')).toEqual(['16', '3.45%', '1000'])
    expect(normalizeTitle('沪指涨幅扩大至1.5%')).toBe('沪指涨幅扩大至1.5%')
    expect(normalizeTitle('净利润 −1.2 亿元。')).toBe('净利润-1.2亿元')
    expect(titleSimilarity('比特币跌破42000美元', '比特币跌破43000美元')).toBeCloseTo(18 / 22, 6)
    expect(sameEvent('比特币跌破42000美元', '比特币跌破43000美元')).toBe(false)
    expect(sameEvent('美国货币基金单周净流入1242亿 创六年半新高', '美国货币基金净流入创六年半新高')).toBe(true)
    // 归一后完全相同就合，不看相似度（一个字的标题没有二元组，相似度是 0）。
    expect(titleSimilarity('涨', '涨！')).toBe(0)
    expect(sameEvent('涨', '涨！')).toBe(true)
    // 空标题不互相合并。
    expect(sameEvent('', '')).toBe(false)
    expect(sameEvent('！！', '？')).toBe(false)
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
})
