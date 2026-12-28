// SPDX-License-Identifier: AGPL-3.0-only
import { setupI18n } from '@lingui/core'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { citedSource, sentenceSegments } from './display'
import type { BriefDoc } from './doc'
import { resolveBrief, type BriefLookup } from './resolve'

// 稿件引新闻（#2189 第 7 节）：来源写成 { dataset: 'news.feed', params: { market, tradeDate }, key }，resolveBrief 冻结被引的那一行，
// 弹层写「新闻 · 来源 · 时间 · 标题」加原文链接（只认 http(s)）。没装新闻包（没有连接提供 news.feed）时引新闻的句子不显示。

const i18n = setupI18n({ locale: 'zh-CN', messages: { 'zh-CN': {} } })
const spec: DatasetSpec = {
  id: 'news.feed',
  name: '新闻流',
  params: {},
  fields: [
    { name: 'key', label: '键', type: 'text', role: 'key' },
    { name: 'title', label: '标题', type: 'text', role: 'label' },
    { name: 'source', label: '来源', type: 'text', role: 'category' },
    { name: 'time', label: '时间', type: 'time', role: 'time' },
    { name: 'url', label: '链接', type: 'text', role: 'label' },
  ],
  refresh: { kind: 'interval', seconds: 60 },
  origin: { provider: 'newsnow', official: false, note: '' },
}
const table: DatasetTable = {
  dataset: 'news.feed',
  asOf: Date.parse('2026-11-26T08:00:00Z'),
  availableAt: Date.parse('2026-11-26T08:00:00Z'),
  source: { provider: 'newsnow', fallback: false },
  rows: [
    {
      key: '501',
      title: '某公司签下大单',
      source: '财联社',
      time: Date.parse('2026-11-26T02:30:00Z'),
      url: 'https://example.com/a',
    },
    {
      key: '502',
      title: '另一条',
      source: '金十',
      time: Date.parse('2026-11-26T03:00:00Z'),
      url: 'javascript:alert(1)',
    },
  ],
}
const asked: Record<string, unknown>[] = []
const lookup: BriefLookup = (id) =>
  id === 'news.feed'
    ? {
        spec,
        query: (params) => {
          asked.push(params)
          return Promise.resolve(table)
        },
      }
    : null

const PARAMS = { market: 'cn', tradeDate: '2026-11-26' }
const doc = (): BriefDoc => ({
  module: 'recap',
  tradeDate: '2026-11-26',
  cites: {
    a: { dataset: 'news.feed', params: PARAMS, key: '501' },
    b: { dataset: 'news.feed', params: PARAMS, key: '502' },
  },
  sections: [
    {
      title: '新闻',
      sentences: [
        { text: '头条：{t}。', slots: { t: { cite: 'a', column: 'title', format: 'text' } }, cites: [] },
        { text: '另一条：{t}。', slots: { t: { cite: 'b', column: 'title', format: 'text' } }, cites: [] },
      ],
    },
  ],
  checks: [],
})

describe('稿件引新闻', () => {
  it('冻结被引的那一行；两处引用同一份参数只取一次；句子里的标题由平台填', async () => {
    asked.length = 0
    const resolved = await resolveBrief(doc(), lookup)
    expect(asked).toEqual([PARAMS])
    const [first] = resolved.sections[0]!.sentences
    expect(
      sentenceSegments(first!.text, first!.slots, resolved.cites)
        .map((segment) => segment.text)
        .join(''),
    ).toBe('头条：某公司签下大单。')
    expect(resolved.cites.a!.row?.source).toBe('财联社')
    expect(resolved.cites.a!.external).toBe(true)
  })

  it('弹层写「新闻 · 来源 · 时间 · 标题」；链接只认 http(s)', async () => {
    const resolved = await resolveBrief(doc(), lookup)
    const a = citedSource(i18n, resolved.cites.a!)
    expect(a.item?.label).toMatch(/^新闻 · 财联社 · .+ · 某公司签下大单$/)
    expect(a.item?.url).toBe('https://example.com/a')
    const b = citedSource(i18n, resolved.cites.b!)
    expect(b.item?.label).toContain('另一条')
    expect(b.item?.url).toBeUndefined()
  })

  it('键不在那一天的新闻里、或没装新闻包：引新闻的句子不显示', async () => {
    const wrong = doc()
    wrong.cites.a = { dataset: 'news.feed', params: PARAMS, key: '999' }
    const missing = await resolveBrief(wrong, lookup)
    expect(missing.sections[0]!.sentences).toHaveLength(1)
    expect(missing.hidden).toHaveLength(1)
    const none = await resolveBrief(doc(), () => null)
    expect(none.sections).toEqual([])
    expect(none.hidden).toHaveLength(2)
  })
})
