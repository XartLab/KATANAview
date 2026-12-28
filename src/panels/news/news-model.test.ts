// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { directionLabel, type NewsRow } from '../kit/news/news-data'
import {
  DEFAULT_CATEGORIES,
  EXPORT_COLUMNS,
  feedParamsOf,
  filtersOf,
  itemOf,
  keywordProblem,
  mergeRows,
  needsBridge,
  NEWS_MAX_ROWS,
  refreshFeed,
  rowsToCsv,
  symbolRef,
  tagsOf,
} from './news-model'

const row = (key: string, time: number, patch: Partial<NewsRow> = {}): NewsRow => ({
  key,
  groupId: Number(key) || null,
  seq: Number(key) || null,
  time,
  firstSeenAt: time + 5000,
  timeBasis: 'published',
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

describe('一轮刷新合进手上的状态', () => {
  const state = (patch: Partial<Parameters<typeof refreshFeed>[0] & object> = {}) => ({
    rows: [row('10', 1000), row('9', 900)],
    cursor: 'old-cursor',
    more: true,
    paging: 'idle' as const,
    capped: false,
    gap: false,
    ...patch,
  })
  const page = (rows: NewsRow[], gap = false) => ({ rows, cursor: 'page-cursor', more: true, gap })

  it('缺口提示留到「重新载入」：第一轮有缺口，第二轮接上了最新的一页，gap 仍是真', () => {
    const first = refreshFeed(state(), page([row('30', 3000), row('20', 2000)], true), false)
    expect(first.gap).toBe(true)
    const second = refreshFeed(first, page([row('40', 4000), row('30', 3000)], false), false)
    expect(second.gap).toBe(true)
  })
  it('重新载入（first）：手上的行丢掉、缺口提示清掉', () => {
    const gapped = state({ gap: true })
    const reloaded = refreshFeed(gapped, page([row('30', 3000)]), true)
    expect(reloaded.gap).toBe(false)
    expect(reloaded.rows.map((item) => item.key)).toEqual(['30'])
    expect(reloaded.cursor).toBe('page-cursor')
  })
  it('刷新不动尾巴上的游标与 more；首次载入用这一页的', () => {
    const refreshed = refreshFeed(state({ more: false }), page([row('30', 3000)]), false)
    expect(refreshed).toMatchObject({ cursor: 'old-cursor', more: false })
    const initial = refreshFeed(null, page([row('30', 3000)]), true)
    expect(initial).toMatchObject({ cursor: 'page-cursor', more: true, gap: false })
  })
  it('刷新撞到 1 万行：切掉最旧的、capped 为真、more 为假（底部才会写「已载入 1 万条」，不假装还能翻）', () => {
    const full = Array.from({ length: NEWS_MAX_ROWS }, (_, index) => row(`r${index}`, 1_000_000 - index))
    const refreshed = refreshFeed(state({ rows: full, more: true }), page([row('new', 2_000_000)]), false)
    expect(refreshed.rows).toHaveLength(NEWS_MAX_ROWS)
    expect(refreshed.rows[0].key).toBe('new')
    expect(refreshed.rows.some((item) => item.key === `r${NEWS_MAX_ROWS - 1}`)).toBe(false)
    expect(refreshed.capped).toBe(true)
    expect(refreshed.more).toBe(false)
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
  it('带上 firstSeenAt（ISO）、timeBasis、seq、groupId：复盘要分清发布时间和首见时间', () => {
    const csv = rowsToCsv([row('7', Date.parse('2026-11-27T07:12:00Z'))])
    const [head, line] = csv.split('\n').map((text) => text.split(','))
    const at = (column: string) => line[head.indexOf(column)]
    expect(at('firstSeenAt')).toBe('2026-11-27T07:12:05.000Z')
    expect(at('timeBasis')).toBe('published')
    expect(at('seq')).toBe('7')
    expect(at('groupId')).toBe('7')
    expect(rowsToCsv([row('7', 1, { firstSeenAt: null, timeBasis: null })]).split('\n')[1]).toContain(',,,7,7,')
  })
  it("防公式注入：第三方文字以 = + - @ 开头的格子前面加 '，别的格子原样", () => {
    const csv = rowsToCsv([
      row('1', 1, { title: '=HYPERLINK("http://x","点我")', gist: '+1 增持', source: '-财联社', themes: ['@AI'] }),
    ])
    const line = csv.split('\n')[1]
    expect(line).toContain(`"'=HYPERLINK(""http://x"",""点我"")"`)
    expect(line).toContain("'+1 增持")
    expect(line).toContain("'-财联社")
    expect(line).toContain("'@AI")
    expect(line).not.toContain("'2026")
    expect(rowsToCsv([row('2', 1, { title: '正常标题' })]).split('\n')[1]).toContain(',正常标题,')
  })
  it('没标的行 themes 是空格子，不编', () => {
    expect(rowsToCsv([row('1', 1, { themes: null, tagged: false, impact: null })]).split('\n')[1]).toMatch(/,false,,/)
  })
})

describe('关键词上限', () => {
  it('整串 100、5 个词、每词 64：没超是 null，超了说是哪一条', () => {
    expect(keywordProblem('白酒 增持')).toBeNull()
    expect(keywordProblem('a b c d e')).toBeNull()
    expect(keywordProblem('a b c d e f')).toBe('words')
    expect(keywordProblem('x'.repeat(65))).toBe('word')
    expect(keywordProblem(`${'x'.repeat(64)} ${'y'.repeat(40)}`)).toBe('total')
    expect(keywordProblem('  ')).toBeNull()
  })
})
