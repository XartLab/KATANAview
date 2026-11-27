// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { directionLabel, type NewsRow } from '../kit/news-data'
import {
  DEFAULT_CATEGORIES,
  EXPORT_COLUMNS,
  feedParamsOf,
  filtersOf,
  itemOf,
  mergeRows,
  needsBridge,
  rowsToCsv,
  symbolRef,
  tagsOf,
} from './news-model'

const row = (key: string, time: number, patch: Partial<NewsRow> = {}): NewsRow => ({
  key,
  groupId: Number(key) || null,
  time,
  source: '同花顺快讯',
  sourceId: 'ths',
  title: `标题 ${key}`,
  url: null,
  sourcesCount: 1,
  memberSources: [],
  category: '财经',
  symbols: [],
  tagged: true,
  impact: '公告',
  direction: 'positive',
  gist: null,
  themes: null,
  market: 'cn',
  tradeDate: '2026-11-27',
  session: 'open',
  ...patch,
})

describe('筛选条件交给服务（外部筛选）', () => {
  it('默认只有分类 finance,财经；没有别的键', () => {
    expect(feedParamsOf(filtersOf({ categories: DEFAULT_CATEGORIES }), null)).toEqual({ category: 'finance,财经' })
  })
  it('影响类型、方向、来源、题材、关键词原样交给服务，空的不传', () => {
    const filters = filtersOf({
      categories: [],
      impact: ['公告', '市场情绪'],
      direction: ['positive'],
      sources: ['ths'],
      themes: ['白酒'],
      query: '  茅台 增持 ',
    })
    expect(feedParamsOf(filters, null)).toEqual({
      impact: '公告,市场情绪',
      direction: 'positive',
      source: 'ths',
      theme: '白酒',
      q: '茅台 增持',
    })
  })
  it('跟随品种：symbol 取联动组的品种，没有品种就不加这一条', () => {
    const filters = filtersOf({ follow: true, symbols: ['AAPL.XNAS'] })
    expect(feedParamsOf(filters, '605990.XSHG')).toEqual({ symbol: '605990.XSHG' })
    expect(feedParamsOf(filters, null)).toEqual({})
    expect(feedParamsOf(filtersOf({ symbols: ['AAPL.XNAS'] }), '605990.XSHG')).toEqual({ symbol: 'AAPL.XNAS' })
  })
})

describe('合并刷新结果', () => {
  it('按 key 合并：新的进来、旧的保留、同 key 用新取的，按时间新的在上', () => {
    const merged = mergeRows(
      [row('1', 100), row('2', 200)],
      [row('3', 300), row('2', 200, { title: '改过的标题', impact: '政策与监管' })],
    )
    expect(merged.map((item) => item.key)).toEqual(['3', '2', '1'])
    expect(merged[1].title).toBe('改过的标题')
  })
})

describe('补缺口', () => {
  const have = [row('10', 1000), row('9', 900)]
  it('第一页最旧的比手上最新的还新、又没有一行接得上：漏了一段', () => {
    expect(needsBridge(have, [row('30', 3000), row('20', 2000)], true)).toBe(true)
  })
  it('第一页里有手上已有的行、或最旧的不比手上最新的新：接得上', () => {
    expect(needsBridge(have, [row('30', 3000), row('10', 1000)], true)).toBe(false)
    expect(needsBridge(have, [row('30', 3000), row('11', 1000)], true)).toBe(false)
  })
  it('服务没有更多（没有下一页）、或手上还没有行：没有缺口', () => {
    expect(needsBridge(have, [row('30', 3000)], false)).toBe(false)
    expect(needsBridge([], [row('30', 3000)], true)).toBe(false)
  })
})

describe('一行变成列表的一条', () => {
  it('同时带「公告」「利好」和「2 源」，标签是中性的（没有涨跌两档）', () => {
    const item = itemOf(row('1', 1, { sourcesCount: 2, memberSources: ['财联社'] }))
    expect(item.tags).toEqual([
      { label: '公告', tone: 'neutral' },
      { label: '利好', tone: 'neutral' },
    ])
    expect(item.sourcesCount).toBe(2)
    expect(item.alsoFrom).toEqual(['财联社'])
  })
  it('没标过写一枚「未标」；标了但缺方向就不写方向（不编）', () => {
    expect(tagsOf(row('1', 1, { tagged: false, impact: null, direction: null }))).toEqual([
      { label: '未标', tone: 'neutral' },
    ])
    expect(tagsOf(row('1', 1, { direction: null })).map((tag) => tag.label)).toEqual(['公告'])
  })
  it('标的显示代码，点它能找回完整的品种 id；只认 http(s) 的链接', () => {
    const target = row('1', 1, { symbols: ['605990.XSHG', 'NVDA.XNAS'], url: 'javascript:alert(1)' })
    const item = itemOf(target)
    expect(item.symbols?.map((symbol) => symbol.code)).toEqual(['605990', 'NVDA'])
    expect(symbolRef(target, 'NVDA')).toBe('NVDA.XNAS')
    expect(item.href).toBeUndefined()
    expect(itemOf(row('2', 1, { url: 'https://example.com/a' })).href).toBe('https://example.com/a')
  })
})

describe('方向用词', () => {
  it('界面上只写利好、利空、中性、未标，不写看涨、看跌、概率、预测、胜率', () => {
    const words = [
      directionLabel('positive'),
      directionLabel('negative'),
      directionLabel('neutral'),
      directionLabel(null),
    ]
    expect(words).toEqual(['利好', '利空', '中性', '未标'])
    for (const word of words) expect(word).not.toMatch(/看涨|看跌|概率|预测|胜率/)
  })
})

describe('复制与导出', () => {
  it('给全部列：含 gist、themes、memberSources，带逗号的格子加引号', () => {
    const csv = rowsToCsv([
      row('1', Date.parse('2026-11-27T07:12:00Z'), {
        gist: '增持不低于1亿元',
        themes: ['白酒', 'AI'],
        memberSources: ['财联社', '界面'],
        title: '标题, 带逗号',
      }),
    ])
    const [head, line] = csv.split('\n')
    expect(head.split(',')).toEqual([...EXPORT_COLUMNS])
    expect(line).toContain('2026-11-27T07:12:00.000Z')
    expect(line).toContain('增持不低于1亿元')
    expect(line).toContain('"白酒,AI"')
    expect(line).toContain('"财联社,界面"')
    expect(line).toContain('"标题, 带逗号"')
  })
  it('没标的行 themes 是空格子，不编', () => {
    expect(rowsToCsv([row('1', 1, { themes: null, tagged: false, impact: null })]).split('\n')[1]).toMatch(/,false,,/)
  })
})
