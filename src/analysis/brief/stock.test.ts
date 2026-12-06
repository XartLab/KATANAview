// SPDX-License-Identifier: AGPL-3.0-only
import {
  querySimCnPool,
  querySimCnPremarket,
  querySimCnSnapshot,
  simCnPoolSpecs,
  simCnPremarketSpecs,
  simCnSnapshotSpecs,
} from '@katanaview/market/sim'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { renderProblem } from '../../i18n/problem'
import { i18n } from '@lingui/core'
import { createBriefBook, memoryBriefPort } from './book'
import { parseBrief, type BriefDoc } from './doc'
import { briefMarkdown } from './markdown'
import { rowOwnerMismatch, type BriefLookup } from './resolve'
import { normalizeFocus, stockDates, stockGaps, stockParts, stockRequest } from './stock'

// 个股分析稿（#2770）：四节的结构校验、按日归档的交易日、请求里写什么、缺数据的节由平台写、关注方向随稿存下。

const SYMBOL = '605990.XSHG'
const specs = new Map<string, DatasetSpec>(
  [...simCnPoolSpecs(), ...simCnSnapshotSpecs(), ...simCnPremarketSpecs()].map((spec) => [spec.id, spec]),
)
const setup = (start: string) => {
  let time = Date.parse(start)
  const clock = { now: () => time }
  const lookup: BriefLookup = (id) => {
    const spec = specs.get(id)
    if (!spec) return null
    const query = (params: Record<string, unknown>) =>
      id === 'cn.snapshot'
        ? querySimCnSnapshot(clock, params, id)
        : id === 'cn.announcements'
          ? querySimCnPremarket(clock, id, params)
          : querySimCnPool(clock, id, params)
    return { spec, query }
  }
  const book = createBriefBook({ port: memoryBriefPort(), lookup, now: clock.now })
  return { book, lookup, setTime: (iso: string) => (time = Date.parse(iso)) }
}

const stockDoc = (overrides: Partial<BriefDoc> = {}): BriefDoc => ({
  module: 'stock',
  tradeDate: '2026-11-12',
  symbol: SYMBOL,
  focus: '能不能站上前高',
  cites: {
    q: { dataset: 'cn.snapshot', params: {}, key: SYMBOL },
    a: { dataset: 'cn.announcements', params: {}, key: 'sim-ann-1' },
  },
  sections: [
    {
      title: 'Technical',
      part: 'technical',
      sentences: [
        {
          text: '现价 {last}，换手 {turn}。',
          slots: {
            last: { cite: 'q', column: 'last' },
            turn: { cite: 'q', column: 'turnoverRate', format: 'percent' },
          },
          cites: [],
        },
      ],
    },
    {
      title: 'News',
      part: 'news',
      sentences: [
        {
          text: '最近有一则公告：{title}。',
          slots: { title: { cite: 'a', column: 'title', format: 'text' } },
          cites: [],
        },
      ],
    },
  ],
  checks: [],
  ...overrides,
})

const problemsOf = (doc: unknown) => {
  const parsed = parseBrief(JSON.stringify(doc))
  return parsed.ok ? [] : parsed.problems.map((problem) => renderProblem(problem, i18n))
}

describe('个股分析稿的结构（#2770）', () => {
  it('四节各写一次 part、引的都是这只票：认得', () => {
    expect(problemsOf(stockDoc())).toEqual([])
  })

  it('不写 symbol、节没写 part、part 重复、带明日验证、引了别的票：都拒，并说原因', () => {
    expect(problemsOf({ ...stockDoc(), symbol: undefined })).toContain('个股分析稿要写 symbol（哪只票）')
    const noPart = stockDoc()
    noPart.sections = [{ ...noPart.sections[0], part: undefined }]
    expect(problemsOf(noPart)).toContain('第 1 节没写 part（technical、fundamental、financial、news 之一）')
    const twice = stockDoc()
    twice.sections = [twice.sections[0], { ...twice.sections[1], part: 'technical' }]
    expect(problemsOf(twice)).toContain('technical 这一节写了两次')
    const other = stockDoc({ cites: { q: { dataset: 'cn.snapshot', params: {}, key: '309790.XSHE' } } })
    expect(problemsOf(other)).toContain('引用 q 引的是 309790.XSHE，不是这只票')
    const byParam = stockDoc({ cites: { f: { dataset: 'cn.financials', params: { symbol: '600519.XSHG' } } } })
    expect(problemsOf(byParam)).toContain('引用 f 引的是 600519.XSHG，不是这只票')
  })

  it('别的模块不许带 symbol 与 part', () => {
    expect(
      problemsOf({
        module: 'recap',
        tradeDate: '2026-11-12',
        symbol: SYMBOL,
        sections: [{ title: 'x', sentences: [] }],
      }),
    ).toEqual(['只有个股分析稿（module 写 stock）才写 symbol 与 part'])
  })
})

describe('按交易日归档（#2770）', () => {
  it('交易日收盘定稿前：稿归今天，带日期的数据集用上一个交易日；定稿后用今天；休市日归上一个交易日', () => {
    // 2026-11-12 周四 10:30 北京。
    expect(stockDates(Date.parse('2026-11-12T02:30:00Z'))).toEqual({ tradeDate: '2026-11-12', dataDate: '2026-11-11' })
    // 15:05 定稿之后。
    expect(stockDates(Date.parse('2026-11-12T07:06:00Z'))).toEqual({ tradeDate: '2026-11-12', dataDate: '2026-11-12' })
    // 2026-11-14 周六：归周五。
    expect(stockDates(Date.parse('2026-11-14T03:00:00Z'))).toEqual({ tradeDate: '2026-11-13', dataDate: '2026-11-13' })
  })

  it('关注方向并成一行、去首尾空白，空的是 null，长的不截', () => {
    expect(normalizeFocus('  看能否\n突破   前高 ')).toBe('看能否 突破 前高')
    expect(normalizeFocus('   ')).toBeNull()
    expect(normalizeFocus('长'.repeat(500))).toHaveLength(500)
  })
})

describe('请求与缺数据的节（#2770）', () => {
  const provided = (dataset: string) => dataset !== 'cn.financials'

  it('请求写机器行、关注方向、不给买卖指令；没有数据集的那一节写明缺什么、不用写', () => {
    const text = stockRequest({
      symbol: SYMBOL,
      name: '模拟主板',
      now: Date.parse('2026-11-12T07:20:00Z'),
      focus: '能不能站上前高',
      provided,
    })
    expect(text).toContain('katana-brief module=stock tradeDate=2026-11-12 symbol=605990.XSHG')
    expect(text).toContain('特别关注的方向：能不能站上前高')
    expect(text).toContain('不写买入、卖出、持有、加减仓这类指令')
    expect(text).toContain('财务（financial）：现在没有可引的数据集（缺 cn.financials）')
    expect(text).toContain(`- cn.rps {"date":"2026-11-12"} key=${SYMBOL}`)
    expect(text).toContain('- cn.announcements {} key=id')
  })

  it('一节能引的一个都没有才算缺；四节按固定次序，没句子的写为什么', () => {
    const gaps = stockGaps(provided)
    expect(gaps).toEqual({ financial: ['cn.financials'] })
    const parts = stockParts(
      [
        { title: 'news', sentences: [] },
        { title: 'technical', sentences: [{ id: 's', text: 'x', slots: {}, cites: [] }] },
      ],
      gaps,
    )
    expect(parts.map((item) => [item.part, item.kind])).toEqual([
      ['technical', 'sentences'],
      ['fundamental', 'empty'],
      ['financial', 'missing'],
      ['news', 'empty'],
    ])
  })
})

describe('个股分析稿进稿件库（#2770）', () => {
  it('收稿：数由平台填、节名存 part、缺数据的节记下、关注方向用界面记下的（不用 Agent 回写的）', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    book.act({
      type: 'ask',
      module: 'stock',
      date: '2026-11-12',
      symbol: SYMBOL,
      focus: '人写的方向',
      name: '模拟主板',
    })
    const received = await book.receive({ origin: 'sim:m1:0', agent: '模拟 Agent', source: JSON.stringify(stockDoc()) })
    expect(received).toMatchObject({ ok: true, module: 'stock', shown: 2, hidden: 0 })
    const [entry] = book.store.state.entries
    expect(entry).toMatchObject({ symbol: SYMBOL, symbolName: '模拟主板', focus: '人写的方向', state: 'draft' })
    expect(entry.sections.map((section) => section.title)).toEqual(['technical', 'news'])
    expect(entry.gaps).toEqual({ financial: ['cn.financials'] })
    expect(entry.cites.q.row?.symbol).toBe(SYMBOL)
    // 记下的只用一次。
    expect(book.store.state.asked).toEqual({})
  })

  it('引了别的票的公告（按公告编号引，结构校验看不出）：那句不显示，写明对不上', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    // sim-ann-2 是 004998.XSHE 的公告（模拟源 cn-premarket.ts）。
    const doc = stockDoc({
      cites: { ...stockDoc().cites, a: { dataset: 'cn.announcements', params: {}, key: 'sim-ann-2' } },
    })
    expect(problemsOf(doc)).toEqual([])
    const received = await book.receive({ origin: 'x', agent: 'A', source: JSON.stringify(doc) })
    expect(received).toMatchObject({ ok: true, shown: 1, hidden: 1 })
    const [entry] = book.store.state.entries
    expect(entry.sections.map((section) => section.title)).toEqual(['technical'])
    expect(entry.cites.a).toBeUndefined()
    expect(entry.hidden[0].reasons.map((problem) => renderProblem(problem, i18n))).toEqual([
      '引用 a 对不上：那一行是 004998.XSHE 的，不是 605990.XSHG',
    ])
  })

  it('快讯行按 symbols 认归属：关联了这只票的才算', () => {
    expect(rowOwnerMismatch({ id: 'n', symbols: '600519.XSHG,605990.XSHG' }, SYMBOL)).toBeNull()
    expect(rowOwnerMismatch({ id: 'n', symbols: '600519.XSHG' }, SYMBOL)).toBe('600519.XSHG')
    expect(rowOwnerMismatch({ id: 'n', symbols: '' }, SYMBOL)).toBe('—')
    expect(rowOwnerMismatch({ id: 'n' }, SYMBOL)).toBeNull()
  })

  it('没记下（刷新过）时用 Agent 照抄回来的关注方向；品种名从冻结的快照行里找', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'sim:m1:0', agent: '模拟 Agent', source: JSON.stringify(stockDoc()) })
    const [entry] = book.store.state.entries
    expect(entry.focus).toBe('能不能站上前高')
    expect(entry.symbolName).toBe(entry.cites.q.row?.name)
  })

  it('同一天同一只票的新稿替下旧草稿；别的票互不相干；接受按这只票数第几版', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'a', agent: 'A', source: JSON.stringify(stockDoc()) })
    const other = stockDoc({
      symbol: '309790.XSHE',
      cites: { q: { dataset: 'cn.snapshot', params: {}, key: '309790.XSHE' } },
      sections: [stockDoc().sections[0]],
    })
    await book.receive({ origin: 'b', agent: 'A', source: JSON.stringify(other) })
    await book.receive({ origin: 'c', agent: 'A', source: JSON.stringify(stockDoc()) })
    const states = book.store.state.entries
      .map((entry) => [entry.origin, entry.symbol, entry.state])
      .sort((x, y) => String(x[0]).localeCompare(String(y[0])))
    expect(states).toEqual([
      ['a', SYMBOL, 'superseded'],
      ['b', '309790.XSHE', 'draft'],
      ['c', SYMBOL, 'draft'],
    ])
    const id = book.store.state.entries.find((entry) => entry.origin === 'c')!.id
    expect(book.act({ type: 'accept', entry: id })).toMatchObject({ ok: true })
    expect(book.store.state.entries.find((entry) => entry.id === id)?.version).toBe(1)
  })

  it('Markdown：关注方向、四节（缺数据那节写明缺什么）、脚注带数据集与数据时点、固定结尾', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'a', agent: 'A', source: JSON.stringify(stockDoc()) })
    const [entry] = book.store.state.entries
    const text = briefMarkdown({
      title: '模拟主板 · 2026-11-12',
      lead: ['关注方向：能不能站上前高'],
      sections: stockParts(entry.sections, entry.gaps ?? {}).map((view) =>
        view.kind === 'sentences'
          ? { ...view.section, title: view.part }
          : {
              title: view.part,
              sentences: [],
              note: view.kind === 'missing' ? `这节没有数据：缺 ${view.datasets.join('、')}` : '没有',
            },
      ),
      cites: entry.cites,
      hidden: entry.hidden.length,
      tail: ['AI 生成，仅供参考，不构成投资建议'],
    })
    expect(text).toContain('关注方向：能不能站上前高')
    expect(text).toContain('## financial\n\n这节没有数据：缺 cn.financials')
    expect(text).toMatch(/现价 [\d.]+，换手 [+\d.]+%。\[\^1\]/)
    expect(text).toContain('[^1]: cn.snapshot {} · 引的是 605990.XSHG 这一行 · 数据时点 2026-11-12T07:20:00.000Z')
    expect(text.trimEnd().endsWith('AI 生成，仅供参考，不构成投资建议')).toBe(true)
  })
})
