// SPDX-License-Identifier: AGPL-3.0-only
import { setupI18n } from '@lingui/core'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { moduleOfSource, parseRangeBrief } from './doc'
import { createRangeBook, rangeMarkdown, rangeSignature } from './range-book'
import type { BriefLookup } from './resolve'
import { renderProblem } from '../../i18n/problem'

// 区间总结（#2189 第 6 节）：只能引事件栏列表里的某一条新闻；引了区间外的、没来源的、手写数字的句子不显示。
// 取数用手写的 news.feed 小表（两行），不连服务。

const i18n = setupI18n({ locale: 'zh-CN', messages: { 'zh-CN': {} } })
const spec: DatasetSpec = {
  id: 'news.feed',
  name: '新闻流',
  params: {},
  fields: [
    { name: 'key', label: '键', type: 'text', role: 'key' },
    { name: 'title', label: '标题', type: 'text', role: 'label' },
  ],
  refresh: { kind: 'interval', seconds: 60 },
  origin: { provider: 'newsnow', official: false, note: '' },
}
const table: DatasetTable = {
  dataset: 'news.feed',
  asOf: 1,
  availableAt: 1,
  source: { provider: 'newsnow', fallback: false },
  rows: [
    { key: '11', title: '签下大单' },
    { key: '12', title: '获批上市' },
    { key: '99', title: '区间外的一条' },
  ],
}
const lookup: BriefLookup = (id) => (id === 'news.feed' ? { spec, query: () => Promise.resolve(table) } : null)

const PARAMS = { symbol: '605990.XSHG', market: 'cn', tradeDateFrom: '2026-11-23', tradeDateTo: '2026-11-26' }
const doc = (cites: Record<string, unknown>, sentences: unknown[]) =>
  JSON.stringify({ module: 'range', tradeDate: '2026-11-26', cites, sections: [{ title: '总结', sentences }] })
const sentence = (text: string, cite?: string) => ({
  text,
  slots: cite ? { t: { cite, column: 'title', format: 'text' } } : {},
  cites: [],
})

describe('认区间总结', () => {
  it('module 要写 range，不许带 checks，至少一节', () => {
    expect(moduleOfSource(doc({}, []))).toBe('range')
    expect(moduleOfSource('不是 JSON')).toBeNull()
    expect(parseRangeBrief(doc({}, [sentence('好')])).ok).toBe(true)
    expect(parseRangeBrief(JSON.stringify({ module: 'recap', tradeDate: '2026-11-26', sections: [] })).ok).toBe(false)
    expect(
      parseRangeBrief(
        JSON.stringify({
          module: 'range',
          tradeDate: '2026-11-26',
          sections: [{ title: 'a', sentences: [] }],
          checks: [],
        }),
      ).ok,
    ).toBe(false)
    expect(parseRangeBrief('{').ok).toBe(false)
  })
})

describe('区间总结收稿', () => {
  const cites = {
    a: { dataset: 'news.feed', params: PARAMS, key: '11' },
    out: { dataset: 'news.feed', params: PARAMS, key: '99' },
    other: { dataset: 'news.feed', params: { ...PARAMS, tradeDateTo: '2026-11-30' }, key: '11' },
    table: { dataset: 'news.feed', params: PARAMS },
    wrong: { dataset: 'cn.sentiment', params: { date: '2026-11-26' }, key: '2026-11-26' },
  }
  const sentences = [
    sentence('区间里有一条：{t}。', 'a'),
    sentence('引了区间外的：{t}。', 'out'),
    sentence('参数跟栏里的不一样：{t}。', 'other'),
    sentence('引的是整张表：{t}。', 'table'),
    sentence('引的不是新闻：{t}。', 'wrong'),
    sentence('这句没有来源。'),
    { text: '手写了 3 条，数不是平台填的。', slots: {}, cites: ['a'] },
  ]
  const make = () => createRangeBook({ lookup })
  const reasons = (hidden: { reasons: unknown[] }[]) =>
    hidden.map((item) => item.reasons.map((reason) => renderProblem(reason as never, i18n)).join('；'))

  it('只显示引了栏里列表某一条的那句；其余不显示并写原因', async () => {
    const book = make()
    const signature = book.expect(PARAMS, ['11', '12'])
    const result = await book.receive({ origin: 'o1', agent: 'sim', source: doc(cites, sentences) })
    expect(result).toEqual({ ok: true, duplicate: false, shown: 1, hidden: 6 })
    const summary = book.store.state.summaries[signature]!
    expect(summary.sections[0]!.sentences.map((item) => item.text)).toEqual(['区间里有一条：{t}。'])
    const hidden = reasons(summary.hidden)
    expect(hidden[0]).toContain('引用了区间外的条目')
    expect(hidden[1]).toContain('引用了区间外的条目')
    expect(hidden[2]).toContain('只能引某一条新闻')
    expect(hidden[3]).toContain('引用了区间外的条目')
    expect(hidden[4]).toContain('没有引用')
    expect(hidden[5]).toContain('数字')
    expect(rangeMarkdown(summary, '区间总结')).toContain('区间里有一条：签下大单。')
  })

  it('同一个来源只收一次；没登记查询时不收，说原因；栏换了区间，旧总结按旧签名留着不对应新栏', async () => {
    const book = make()
    const none = await book.receive({ origin: 'o0', agent: 'sim', source: doc(cites, sentences) })
    expect(none.ok).toBe(false)
    const first = book.expect(PARAMS, ['11'])
    await book.receive({ origin: 'o1', agent: 'sim', source: doc(cites, sentences) })
    expect(await book.receive({ origin: 'o1', agent: 'sim', source: doc(cites, sentences) })).toMatchObject({
      duplicate: true,
    })
    const second = book.expect({ ...PARAMS, tradeDateTo: '2026-11-30' }, ['11'])
    expect(second).not.toBe(first)
    expect(book.store.state.summaries[second]).toBeUndefined()
    expect(rangeSignature({ b: 1, a: 2 })).toBe(rangeSignature({ a: 2, b: 1 }))
  })

  it('列表里没有的键（key 不在这次列表里）即使表里有也不让引', async () => {
    const book = make()
    const signature = book.expect(PARAMS, ['12'])
    await book.receive({ origin: 'o1', agent: 'sim', source: doc(cites, [sentence('{t}', 'a')]) })
    expect(book.store.state.summaries[signature]!.sections).toEqual([])
  })
})
