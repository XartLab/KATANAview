// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire'
import { briefMarkdown, parseBrief, resolveBrief, type BriefDoc, type BriefLoader } from './brief'

const sentiment: DatasetTable = {
  dataset: 'cn.sentiment',
  asOf: Date.parse('2026-10-22T15:00:00+08:00'),
  availableAt: Date.parse('2026-10-22T15:05:00+08:00'),
  source: { provider: 'eastmoney', fallback: false },
  rows: [{ date: '2026-10-22', limitUp: 57, sealRate: 71.43, amount: 1.23e12 }],
}
const themes: DatasetTable = {
  ...sentiment,
  dataset: 'cn.themes',
  rows: [
    { theme: 'A', count: 5 },
    { theme: 'B', count: 3 },
  ],
}
const loader: BriefLoader = {
  load: async (dataset) => {
    if (dataset === 'cn.sentiment') return sentiment
    if (dataset === 'cn.themes') return themes
    throw new Error('没有连接提供')
  },
  keyColumn: (dataset) => (dataset === 'cn.themes' ? 'theme' : undefined),
}

const doc = (sentences: BriefDoc['sections'][number]['sentences']): BriefDoc => ({
  module: 'recap',
  tradeDate: '2026-10-22',
  cites: { s: { dataset: 'cn.sentiment' }, a: { dataset: 'cn.themes', key: 'A' }, x: { dataset: 'cn.nothing' } },
  sections: [{ title: '情绪', sentences }],
})

describe('稿件', () => {
  it('槽位由平台从数据集取数填进句子，原样加单位；带来源冻结被引的那一行', async () => {
    const resolved = await resolveBrief(
      doc([
        {
          text: '涨停 {n} 家，封板率 {r}，成交额 {a}。',
          slots: {
            n: { cite: 's', column: 'limitUp' },
            r: { cite: 's', column: 'sealRate', format: 'percent' },
            a: { cite: 's', column: 'amount', format: 'compact' },
          },
        },
        { text: '题材 A 涨停 {c} 只。', slots: { c: { cite: 'a', column: 'count' } } },
      ]),
      loader,
    )
    expect(resolved.sections[0]!.sentences.map((s) => s.text)).toEqual([
      '涨停 57 家，封板率 71.43%，成交额 12300.00亿。',
      '题材 A 涨停 5 只。',
    ])
    expect(resolved.hidden).toEqual([])
    expect(resolved.frozen.a!.rows).toEqual([{ theme: 'A', count: 5 }])
    expect(resolved.frozen.s).toMatchObject({ provider: 'eastmoney', asOf: sentiment.asOf })
  })

  it('不显示：没引用、手写数字、带网址、引用解析不到、占位没槽位；每条写原因', async () => {
    const resolved = await resolveBrief(
      doc([
        { text: '情绪不错。' },
        { text: '涨停 57 家。', cites: ['s'] },
        { text: '涨停百分之五十。', cites: ['s'] },
        { text: '详见 https://example.com', cites: ['s'] },
        { text: '板块 {z}', slots: { z: { cite: 'x', column: 'v' } } },
        { text: '题材 B {c}', slots: { c: { cite: 'a', column: 'nope' } } },
        { text: '孤儿 {q}', cites: ['s'] },
        { text: '全角１２', cites: ['s'] },
      ]),
      loader,
    )
    expect(resolved.hidden.map((item) => item.reason)).toEqual([
      '没有引用',
      '句式里写了数字：数只能经槽位由平台填',
      // 「百分之五十」是汉字数字：已知漏洞，查不出，会显示（#1802 已写明）。下面单独断言它显示了。
      '句式里带网址',
      expect.stringContaining('cn.nothing 取不到'),
      expect.stringContaining('没有 nope 这一列'),
      '占位 {q} 没有对应的槽位',
      '句式里写了数字：数只能经槽位由平台填',
    ])
    expect(resolved.sections[0]!.sentences.map((s) => s.text)).toEqual(['涨停百分之五十。'])
  })

  it('解析：格式不对指出哪里；导出 Markdown 带脚注，没显示的写个数', async () => {
    expect(parseBrief('{')).toEqual({ ok: false, error: '不是合法的 JSON' })
    expect(parseBrief('{"module":"x"}')).toMatchObject({ ok: false })
    const parsed = parseBrief(
      JSON.stringify({
        module: 'recap',
        tradeDate: '2026-10-22',
        cites: { s: { dataset: 'cn.sentiment' } },
        sections: [
          {
            title: '情绪',
            sentences: [{ text: '涨停 {n} 家', slots: { n: { cite: 's', column: 'limitUp' } } }, { text: '没来源' }],
          },
        ],
      }),
    )
    if (!parsed.ok) throw new Error(parsed.error)
    const text = briefMarkdown(await resolveBrief(parsed.doc, loader), '复盘 2026-10-22')
    expect(text).toContain('涨停 57 家[^1]')
    expect(text).toContain('[^1]: cn.sentiment {} · 数据时点 2026-10-22T07:00:00.000Z · 来源 eastmoney')
    expect(text).toContain('1 句没显示。')
  })
})
