// SPDX-License-Identifier: AGPL-3.0-only
import { setupI18n } from '@lingui/core'
import { querySimCnPool, simCnPoolSpecs } from '@katanaview/market/sim'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { checkValueText, cnAmountShort, diffText, sentenceSegments, sentenceSources } from './display'
import { BRIEF_FENCE, hasLiteralNumber, parseBrief, type BriefDoc } from './doc'
import { isLate, judgeCheck, nextTradingDay, score, settledAt } from './judge'
import { briefMarkdown } from './markdown'
import { resolveBrief, sentenceProblems, type BriefLookup, type StoredCheck } from './resolve'

// 稿件模型（规格 #1802）：收稿时逐句判显示与否、数由平台填；明日验证逐条判、事后不计。数据用市场包的模拟 A 股池（同一天取两次逐项相等），
// 时钟固定在 2026-11-14，11-12 与 11-13 两天都已收盘定稿。金样例的数在 #1802 里。

const clock = { now: () => Date.parse('2026-11-14T12:00:00Z') }
const specs = new Map<string, DatasetSpec>(simCnPoolSpecs().map((spec) => [spec.id, spec]))
const lookup: BriefLookup = (id) => {
  const spec = specs.get(id)
  return spec ? { spec, query: (params) => querySimCnPool(clock, id, params) } : null
}
const text = (segments: { text: string }[]) => segments.map((segment) => segment.text).join('')
const i18n = setupI18n({ locale: 'zh-CN', messages: { 'zh-CN': {} } })

const recap = (extra: Partial<BriefDoc> = {}): BriefDoc => ({
  module: 'recap',
  tradeDate: '2026-11-12',
  cites: {
    s: { dataset: 'cn.sentiment', params: { date: '2026-11-12' }, key: '2026-11-12' },
    l: { dataset: 'cn.ladder', params: { date: '2026-11-12' }, key: '605990.XSHG' },
    up: { dataset: 'cn.limitUp', params: { date: '2026-11-12' } },
  },
  sections: [
    {
      title: '一句话',
      sentences: [
        {
          text: '涨停 {up} 家、跌停 {down} 家，封板率 {seal}，最高 {streak} 板。',
          slots: {
            up: { cite: 's', column: 'limitUp' },
            down: { cite: 's', column: 'limitDown' },
            seal: { cite: 's', column: 'sealRate', format: 'percent', digits: 1, signed: false },
            streak: { cite: 's', column: 'maxStreak' },
          },
          cites: [],
        },
        { text: '涨停池里一共 {n} 只。', slots: { n: { cite: 'up', count: true } }, cites: [] },
        { text: '这句话没有来源。', slots: {}, cites: [] },
        { text: '涨停 2 家，数是手写的。', slots: {}, cites: ['s'] },
        { text: '详见 https://example.com 的说明。', slots: {}, cites: ['s'] },
        { text: '{name} 封住了。', slots: { name: { cite: 'l', column: 'name' } }, cites: [] },
      ],
    },
  ],
  checks: [],
  ...extra,
})

describe('认稿（#1802）', () => {
  it('代码块的名字是 katana-brief；坏 JSON、形状不对、模块与内容不配都拦下并说原因', () => {
    expect(BRIEF_FENCE).toBe('katana-brief')
    expect(parseBrief('{').ok).toBe(false)
    expect(parseBrief(JSON.stringify({ module: 'recap', tradeDate: '11-12', sections: [] })).ok).toBe(false)
    expect(parseBrief(JSON.stringify({ module: 'nextDay', tradeDate: '2026-11-12' })).ok).toBe(false)
    expect(parseBrief(JSON.stringify(recap())).ok).toBe(true)
  })

  it('句式里写了数字算违规（阿拉伯、全角、百分号），占位里的不算；汉字数字查不出', () => {
    expect(hasLiteralNumber('涨停 {up} 家')).toBe(false)
    expect(hasLiteralNumber('涨停 2 家')).toBe(true)
    expect(hasLiteralNumber('涨停２家')).toBe(true)
    expect(hasLiteralNumber('封板率很高，近％')).toBe(true)
    expect(hasLiteralNumber('三连板')).toBe(false)
  })
})

describe('收稿：取数、冻结、逐句判（#1802）', () => {
  it('有来源、数经槽位的句子显示，数由平台填（金样例：11-12 涨停 2、跌停 1、封板率 66.7%、最高 1 板）', async () => {
    const resolved = await resolveBrief(recap(), lookup)
    const shown = resolved.sections[0].sentences
    expect(shown.map((sentence) => sentence.text)).toEqual([
      '涨停 {up} 家、跌停 {down} 家，封板率 {seal}，最高 {streak} 板。',
      '涨停池里一共 {n} 只。',
      '{name} 封住了。',
    ])
    expect(text(sentenceSegments(shown[0].text, shown[0].slots, resolved.cites))).toBe(
      '涨停 2 家、跌停 1 家，封板率 66.7%，最高 1 板。',
    )
    expect(text(sentenceSegments(shown[1].text, shown[1].slots, resolved.cites))).toBe('涨停池里一共 2 只。')
    expect(text(sentenceSegments(shown[2].text, shown[2].slots, resolved.cites))).toBe('模拟沪主板 封住了。')
  })

  it('没来源、手写数字、带网址的句子不显示，原因写给审稿的人', async () => {
    const resolved = await resolveBrief(recap(), lookup)
    const reasons = resolved.hidden.map((item) => [item.text, item.reasons.map((reason) => i18n._(reason))])
    expect(reasons).toEqual([
      ['这句话没有来源。', ['没有引用']],
      ['涨停 2 家，数是手写的。', ['句式里写了数字：数要经槽位，由平台填']],
      ['详见 https://example.com 的说明。', ['句式里有网址：稿里不放链接']],
    ])
  })

  it('引用解析不到（行不在、数据集没连接、取数失败）的句子不显示，写清是哪一处', async () => {
    const doc = recap({
      cites: {
        s: { dataset: 'cn.sentiment', params: { date: '2026-11-12' }, key: '2026-11-12' },
        gone: { dataset: 'cn.ladder', params: { date: '2026-11-12' }, key: '000000.XSHE' },
        off: { dataset: 'cn.indices', params: {} },
        bad: { dataset: 'cn.limitUp', params: { date: '2099-01-02' } },
      },
      sections: [
        {
          title: '一',
          sentences: [
            { text: '{a}。', slots: { a: { cite: 'gone', column: 'name' } }, cites: [] },
            { text: '指数。', slots: {}, cites: ['off'] },
            { text: '未来。', slots: {}, cites: ['bad'] },
            { text: '引用名写错了。', slots: {}, cites: ['nope'] },
            { text: '{x}。', slots: {}, cites: ['s'] },
          ],
        },
      ],
    })
    const resolved = await resolveBrief(doc, lookup)
    expect(resolved.sections).toEqual([])
    const reasons = resolved.hidden.map((item) => item.reasons.map((reason) => i18n._(reason)).join(' / '))
    expect(reasons[0]).toBe('cn.ladder 里没有 000000.XSHE 这一行')
    expect(reasons[1]).toBe('没有连接提供数据集 cn.indices')
    expect(reasons[2]).toMatch(/^取 cn\.limitUp 失败：/)
    expect(reasons[3]).toBe('引用 nope 没有定义')
    expect(reasons[4]).toBe('占位 x 没有定义')
  })

  it('冻结的是写稿那一刻的那一行：之后数据变了，显示不变；角标指那一行、带时点', async () => {
    let limitUp = 2
    const changing: BriefLookup = (id) => {
      const spec = specs.get(id)!
      return {
        spec,
        query: async (params) => {
          const table: DatasetTable = await querySimCnPool(clock, id, params)
          return { ...table, rows: table.rows.map((row) => ({ ...row, limitUp })) }
        },
      }
    }
    const resolved = await resolveBrief(recap(), changing)
    limitUp = 99
    const first = resolved.sections[0].sentences[0]
    expect(text(sentenceSegments(first.text, first.slots, resolved.cites))).toMatch(/^涨停 2 家/)
    const [source] = sentenceSources(i18n, first.cites, resolved.cites)
    expect(source.id).toBe('cn.sentiment')
    expect(source.asOf).toBe(Date.parse('2026-11-12T07:00:00Z'))
    expect(source.note).toContain('引的是 2026-11-12 这一行')
    expect(source.params).toEqual({ date: '2026-11-12' })
  })

  it('人改句子守同样的规矩：手写数字、删掉来源都不行', async () => {
    const resolved = await resolveBrief(recap(), lookup)
    const first = resolved.sections[0].sentences[0]
    expect(sentenceProblems('涨停 {up} 家，情绪偏暖。', first.slots, [], resolved.cites)).toEqual([])
    expect(sentenceProblems('涨停 2 家。', {}, [], resolved.cites).map((reason) => i18n._(reason))).toEqual([
      '句式里写了数字：数要经槽位，由平台填',
      '没有引用',
    ])
  })
})

const nextDay = (checks: BriefDoc['checks']): BriefDoc => ({
  module: 'nextDay',
  tradeDate: '2026-11-12',
  cites: {
    s: { dataset: 'cn.sentiment', params: { date: '2026-11-12' }, key: '2026-11-12' },
    l: { dataset: 'cn.limitUp', params: { date: '2026-11-12' }, key: '605990.XSHG' },
  },
  sections: [],
  checks,
})

const GOLDEN: BriefDoc['checks'] = [
  {
    text: '最高连板高于今天的 {n} 板',
    slots: { n: { threshold: true } },
    subject: { dataset: 'cn.sentiment', column: 'maxStreak' },
    op: '>',
    value: { cite: 's', column: 'maxStreak' },
    basis: ['s'],
  },
  {
    text: '涨停家数多于今天的 {n} 家',
    slots: { n: { threshold: true } },
    subject: { dataset: 'cn.sentiment', column: 'limitUp' },
    op: '>',
    value: { cite: 's', column: 'limitUp' },
    basis: ['s'],
  },
  {
    text: '{name} 明天仍涨停',
    slots: { name: { cite: 'l', column: 'name' } },
    subject: { dataset: 'cn.limitUp', key: '605990.XSHG', exists: true },
    basis: [],
  },
  {
    text: '首板晋级率不低于 {n}',
    slots: { n: { threshold: true, format: 'percent', digits: 0 } },
    subject: { dataset: 'cn.sentiment', column: 'promote1to2' },
    op: '>=',
    value: 50,
    basis: ['s'],
  },
]

async function judged(checks: BriefDoc['checks']) {
  const resolved = await resolveBrief(nextDay(checks), lookup)
  const target = resolved.target!
  const results = await Promise.all(
    resolved.checks.map(async (check: StoredCheck) => {
      const table = await querySimCnPool(clock, check.subject.dataset, { date: target })
      return judgeCheck(check, target, table, specs.get(check.subject.dataset)!, clock.now())
    }),
  )
  return { resolved, target, results }
}

describe('明日验证（#1802）', () => {
  it('目标日是下一个交易日（跳周末）；定稿时点是北京 15:05，事后的分界是北京 09:15', () => {
    expect(nextTradingDay('2026-11-12')).toBe('2026-11-13')
    expect(nextTradingDay('2026-11-13')).toBe('2026-11-16')
    expect(settledAt('2026-11-13')).toBe(Date.parse('2026-11-13T07:05:00Z'))
    expect(isLate(Date.parse('2026-11-13T01:14:59Z'), '2026-11-13')).toBe(false)
    expect(isLate(Date.parse('2026-11-13T01:15:01Z'), '2026-11-13')).toBe(true)
  })

  it('金样例：11-12 写、11-13 判，2 对 2 错；实际值是那天那一行的数', async () => {
    const { resolved, target, results } = await judged(GOLDEN)
    expect(target).toBe('2026-11-13')
    expect(resolved.hidden).toEqual([])
    expect(results.map((result) => [result.verdict, result.actual])).toEqual([
      ['hit', 2],
      ['miss', 2],
      ['hit', true],
      ['miss', 33.33333333333333],
    ])
    expect(results[0].cite?.row?.date).toBe('2026-11-13')
    const [first, , , rate] = resolved.checks
    expect(text(sentenceSegments(first.text, first.slots, resolved.cites, first.threshold))).toBe(
      '最高连板高于今天的 1 板',
    )
    expect(text(sentenceSegments(rate.text, rate.slots, resolved.cites, rate.threshold, rate.percent))).toBe(
      '首板晋级率不低于 50%',
    )
  })

  it('不能事后核的数据集、缺比较或阈值、没有依据的条件不收，写原因', async () => {
    const { resolved } = await judged([
      {
        text: '指数收红',
        slots: {},
        subject: { dataset: 'cn.snapshot', column: 'changePercent' },
        op: '>',
        value: 0,
        basis: ['s'],
      },
      { text: '涨停多', slots: {}, subject: { dataset: 'cn.sentiment', column: 'limitUp' }, basis: ['s'] },
      {
        text: '涨停多于 {n}',
        slots: { n: { threshold: true } },
        subject: { dataset: 'cn.sentiment', column: 'limitUp' },
        op: '>',
        value: 1,
        basis: [],
      },
    ])
    expect(resolved.checks).toEqual([])
    const reasons = resolved.hidden.map((item) => item.reasons.map((reason) => i18n._(reason)))
    expect(reasons[0][0]).toMatch(/^数据集 cn\.snapshot 不能事后核/)
    expect(reasons[1]).toEqual(['条件要写比较（>=、<=、>、<、==、!=）', '条件要写阈值'])
    expect(reasons[2]).toEqual(['没有引用'])
  })

  it('那一行不在而条件不是看在不在：无法核对', async () => {
    const { results } = await judged([
      {
        text: '{name} 明天封板高度不低于 {n}',
        slots: { name: { cite: 'l', column: 'name' }, n: { threshold: true } },
        subject: { dataset: 'cn.ladder', key: '000001.XSHE', column: 'tier' },
        op: '>=',
        value: 3,
        basis: [],
      },
    ])
    expect(results[0].verdict).toBe('void')
    expect(i18n._(results[0].reason!)).toBe('那天没有 000001.XSHE 这一行')
  })

  it('战绩只算按时接受、判出对错的；事后与无法核对不算', () => {
    const at = (iso: string) => Date.parse(iso)
    const result = (verdict: 'hit' | 'miss' | 'void') => ({ verdict, actual: null, at: 0, cite: null })
    expect(
      score([
        { acceptedAt: at('2026-11-12T07:20:00Z'), target: '2026-11-13', result: result('hit') },
        { acceptedAt: at('2026-11-12T07:20:00Z'), target: '2026-11-13', result: result('miss') },
        { acceptedAt: at('2026-11-12T07:20:00Z'), target: '2026-11-13', result: result('void') },
        { acceptedAt: at('2026-11-13T01:40:00Z'), target: '2026-11-13', result: result('hit') },
        { acceptedAt: at('2026-11-12T07:20:00Z'), target: '2026-11-13', result: null },
        { acceptedAt: null, target: '2026-11-13', result: result('hit') },
      ]),
    ).toEqual({ hits: 1, total: 2 })
  })
})

describe('导出 Markdown（#2165）', () => {
  it('句子里的数按冻结的行填，句末脚注写数据集、参数、时点与来源；没显示的句子不进文件、只写句数', async () => {
    const resolved = await resolveBrief(recap(), lookup)
    const md = briefMarkdown({
      title: '复盘',
      sections: resolved.sections,
      cites: resolved.cites,
      hidden: resolved.hidden.length,
    })
    expect(md).toContain('# 复盘\n\n## 一句话\n\n涨停 2 家、跌停 1 家，封板率 66.7%，最高 1 板。[^1]')
    expect(md).toMatch(/\[\^1\]: cn\.sentiment \{"date":"2026-11-12"\} · 引的是 2026-11-12 这一行 · 数据时点 \d{4}-/)
    expect(md).not.toContain('数是手写的')
    expect(md).toContain('3 句没显示。')
  })
})

describe('明日验证的金额与差多少（#2755）', () => {
  it('整数亿不带 .00，有小数照两位；阈值、实际数、差多少同一个写法', () => {
    expect(cnAmountShort(3e11)).toBe('3,000亿')
    expect(cnAmountShort(123_456_000_000)).toBe('1,234.56亿')
    expect(cnAmountShort(1.1e12)).toBe('1.10万亿')
    const check = { percent: false, unit: 'CNY', subject: { dataset: 'cn.indices', column: 'amount' } }
    expect(checkValueText(3e11, check)).toBe('3,000亿')
    expect(i18n._(diffText(1e11, check))).toBe('比阈值高 1,000亿')
    const sentence = sentenceSegments('成交额不低于 {n}', { n: { threshold: true, format: 'cnAmount' } }, {}, 2e11)
    expect(text(sentence)).toBe('成交额不低于 2,000亿')
  })
})
