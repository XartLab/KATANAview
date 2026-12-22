// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnFinancials, simCnFinancialsSpecs } from '@katanaview/market/sim'
import { asOf, reportsOf, singleQuarter } from '@katanaview/market/cn-financials'
import { finFact, periodCoverage } from '@katanaview/market/cn-fin-analysis'
import type { BriefLookup } from '../brief/resolve'
import { createFinBook, entriesOf, finKey, memoryFinPort } from './book'
import { blockDiff } from './diff'
import { finSentenceText } from './display'
import { FIN_MODULE, parseFinBrief } from './doc'
import { finFootnotes } from './footnotes'
import { finMarkdown } from './markdown'
import { coverageNotes } from './notes'
import { finRequest } from './request'

// AI 财务分析稿（#3009）：认稿、按引用从 cn.financials 取数（模拟源，时钟钉住）、逐句判、数据缺口单列、归档与接受 / 退回、新旧对比、复制、请求。

const at = (text: string) => Date.parse(`${text}+08:00`)
const lookupAt =
  (time: number): BriefLookup =>
  (dataset) =>
    dataset === 'cn.financials'
      ? {
          spec: simCnFinancialsSpecs()[0],
          query: (params) => querySimCnFinancials({ now: () => time }, dataset, params),
        }
      : null

const MAIN = '605990.XSHG'

/** 一份稿：引最新一期（latest）的几处，另夹一句手写数字的、一句引了看不到的期、一句引了不认识的科目。 */
function docOf(symbol: string, latest: string, focusField = 'grossMargin') {
  const lastYear = `${Number(latest.slice(0, 4)) - 1}${latest.slice(4)}`
  return JSON.stringify({
    module: FIN_MODULE,
    symbol,
    latestPeriod: latest,
    facts: {
      rev: { field: 'revenue', period: latest, basis: 'quarter', measure: 'value' },
      revYoy: { field: 'revenue', period: latest, basis: 'quarter', measure: 'yoy' },
      focus: { metric: focusField, period: latest },
      debt: { metric: 'debtRatio', period: latest },
      old: { field: 'revenue', period: '1990-03-31' },
      odd: { field: 'goodwill', period: latest },
      base: { field: 'revenue', period: lastYear, basis: 'quarter' },
    },
    summary: [
      { text: '单季营收 {a}，同比 {b}。', slots: { a: { fact: 'rev' }, b: { fact: 'revYoy' } } },
      { text: '营收增长了 12%。', facts: ['rev'] },
    ],
    focus: [{ text: '关注 {x}。', slots: { x: { fact: 'focus' } } }],
    risks: [
      { text: '资产负债率 {d}。', slots: { d: { fact: 'debt' } } },
      { text: '很早以前的营收 {o}。', slots: { o: { fact: 'old' } } },
      { text: '商誉 {g}。', slots: { g: { fact: 'odd' } } },
    ],
  })
}

describe('认稿', () => {
  it('品种的几种写法都认，换成本仓库的编号；北交所的旧代码段也认', () => {
    const parsed = parseFinBrief(docOf('830799.BJ', '2026-06-30'))
    expect(parsed.ok && parsed.doc.symbol).toBe('830799.BJSE')
    const main = parseFinBrief(docOf('sh605990', '2026-06-30'))
    expect(main.ok && main.doc.symbol).toBe(MAIN)
  })

  it('认不出的说原因：不是 JSON、品种认不出、一句都没有', () => {
    expect(parseFinBrief('{').ok).toBe(false)
    expect(parseFinBrief(docOf('ABC', '2026-06-30')).ok).toBe(false)
    const empty = JSON.stringify({ module: FIN_MODULE, symbol: MAIN, latestPeriod: '2026-06-30' })
    expect(parseFinBrief(empty).ok).toBe(false)
  })
})

describe('收稿：平台按引用取数、逐句判', () => {
  it('数由平台从 cn.financials 取、带报告期与公告日；手写数字、不认识的科目不显示；取不到的数进数据缺口，不编', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    const received = await book.receive({ origin: 'sim:m1:0', agent: '模拟', source: docOf(MAIN, '2026-09-30') })
    expect(received).toMatchObject({ ok: true, duplicate: false, symbol: MAIN, shown: 3, gaps: 1, hidden: 2 })
    const entry = book.store.state.entries[0]
    expect(entry.latestPeriod).toBe('2026-09-30')
    expect(entry.key).toBe(finKey(MAIN, '2026-09-30'))
    expect(entry.state).toBe('draft')
    // 平台算的数跟市场包的纯函数算的一样（同一份表、同一天对齐）。
    const table = await querySimCnFinancials({ now: () => at('2026-10-28T10:00:00') }, 'cn.financials', {
      symbol: MAIN,
    })
    const cumulative = asOf(reportsOf(table.rows).reports, '2026-10-28')
    const expected = finFact(
      { cumulative, quarter: singleQuarter(cumulative) },
      { field: 'revenue', period: '2026-09-30', basis: 'quarter', measure: 'yoy' },
    )
    expect(entry.facts.revYoy.value).toBe(expected.value)
    // 单季同比用到四份累计报告：本期、同年上一期、去年同期、去年同期的上一期。
    expect(entry.facts.revYoy.sources.map((source) => source.periodEnd)).toEqual([
      '2026-09-30',
      '2026-06-30',
      '2025-09-30',
      '2025-06-30',
    ])
    expect(entry.facts.rev.sources[0]).toMatchObject({ periodEnd: '2026-09-30', announceDate: '2026-10-27' })
    // 句子里的数是平台填的：没有占位、有万 / 亿与百分号。
    const summary = finSentenceText(entry.blocks.summary[0], entry.facts)
    expect(summary).not.toContain('{')
    expect(summary).toMatch(/亿/)
    expect(summary).toMatch(/%/)
    // 数据缺口：引了看不到的期那一句不显示，写明缺的是哪一期。
    expect(entry.gaps).toEqual([{ block: 'risks', text: '很早以前的营收 {o}。', facts: ['old'] }])
    expect(entry.hidden.map((item) => item.text)).toEqual(['营收增长了 12%。', '商誉 {g}。'])
  })

  it('按取表时刻那天的公告日对齐：公告当天看不到那一期，归档到上一期', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-27T20:00:00')) })
    await book.receive({ origin: 'o', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const entry = book.store.state.entries[0]
    expect(entry.latestPeriod).toBe('2026-06-30')
    expect(entry.written).toBe('2026-09-30')
    // 稿里引的是三季报：看不到，全进缺口（不编）。
    expect(entry.blocks.summary).toEqual([])
    expect(entry.gaps.length).toBeGreaterThan(0)
  })

  it('ST 的简称：风险一块由平台写风险警示；北交所新股只有一期，同比算不出进缺口、覆盖写「再往前没有」', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    book.act({ type: 'wait', symbol: '004997.XSHE', name: 'ST模拟主板' })
    await book.receive({ origin: 'st', agent: 'a', source: docOf('004997.XSHE', '2026-09-30') })
    const st = entriesOf(book.store.state, '004997.XSHE')[0]
    expect(st.risk).toBe('st')
    expect(st.name).toBe('ST模拟主板')
    expect(book.store.state.waiting['004997.XSHE']).toBeUndefined()

    await book.receive({ origin: 'bj', agent: 'a', source: docOf('920999', '2026-06-30') })
    const bse = entriesOf(book.store.state, '920999.BJSE')[0]
    expect(bse.board).toBe('bse')
    expect(bse.coverage.total).toBe(1)
    expect(bse.coverage.before).toBe(7)
    expect(bse.gaps.some((gap) => gap.facts.includes('revYoy'))).toBe(true)
  })

  it('缺期的票：覆盖说明列出缺的那一期', async () => {
    const time = at('2025-05-06T10:00:00')
    const table = await querySimCnFinancials({ now: () => time }, 'cn.financials', { symbol: '004998.XSHE' })
    const coverage = periodCoverage(asOf(reportsOf(table.rows).reports, '2025-05-06'), '2025-05-06')
    expect(coverage.missing).toEqual(['2024-09-30'])
    expect(coverageNotes(coverage).missing).toContain('2024 三季报')
  })

  it('只在 facts 里引、没放进占位的数取不到，这句也进数据缺口，不带出处照样显示（#3011 评审）', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    const source = JSON.stringify({
      module: FIN_MODULE,
      symbol: '920999.BJSE',
      latestPeriod: '2026-06-30',
      facts: { ry: { metric: 'revenueYoy', period: '2026-06-30' }, g: { metric: 'grossMargin', period: '2026-06-30' } },
      summary: [
        { text: '营收的变化要跟去年比才看得出。', facts: ['ry'] },
        { text: '毛利率 {g}。', slots: { g: { fact: 'g' } } },
      ],
    })
    await book.receive({ origin: 'bj-explicit', agent: 'a', source })
    const entry = book.store.state.entries[0]
    expect(entry.facts.ry.value).toBeNull()
    expect(entry.gaps).toEqual([{ block: 'summary', text: '营收的变化要跟去年比才看得出。', facts: ['ry'] }])
    expect(entry.blocks.summary.map((sentence) => sentence.text)).toEqual(['毛利率 {g}。'])
  })

  it('没有连接提供 cn.financials：不收，写原因', async () => {
    const book = createFinBook({ lookup: () => null })
    const received = await book.receive({ origin: 'o', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    expect(received.ok).toBe(false)
    expect(book.store.state.entries).toEqual([])
  })
})

describe('归档、接受与退回', () => {
  it('同一来源只收一次；同一档（代码，最新报告期）新草稿替下旧草稿；接受替下旧的已接受；只能处理草稿', async () => {
    const port = memoryFinPort()
    const book = createFinBook({ port, lookup: lookupAt(at('2026-10-28T10:00:00')) })
    const first = await book.receive({ origin: 'o1', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const again = await book.receive({ origin: 'o1', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    expect(again).toMatchObject({ ok: true, duplicate: true })
    expect(first.ok && book.act({ type: 'accept', entry: first.id! }).ok).toBe(true)
    const second = await book.receive({ origin: 'o2', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const third = await book.receive({ origin: 'o3', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const byId = (id: string | null | undefined) => book.store.state.entries.find((entry) => entry.id === id)
    expect(byId(second.ok ? second.id : null)?.state).toBe('superseded')
    expect(third.ok && book.act({ type: 'accept', entry: third.id! }).ok).toBe(true)
    expect(byId(first.ok ? first.id : null)?.state).toBe('superseded')
    expect(byId(third.ok ? third.id : null)?.state).toBe('accepted')
    expect(book.act({ type: 'accept', entry: third.ok ? third.id! : '' }).ok).toBe(false)
    const fourth = await book.receive({ origin: 'o4', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    expect(fourth.ok && book.act({ type: 'reject', entry: fourth.id!, reason: ' 口径不对 ' }).ok).toBe(true)
    expect(byId(fourth.ok ? fourth.id : null)).toMatchObject({ state: 'rejected', reason: '口径不对' })
    // 存进存储，重开读得回来。
    const reopened = createFinBook({ port, lookup: () => null })
    await reopened.ready
    expect(reopened.store.state.entries).toHaveLength(4)
  })

  it('历史按报告期排，新的在前', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-09-01T10:00:00')) })
    await book.receive({ origin: 'h1', agent: 'a', source: docOf(MAIN, '2026-06-30') })
    const later = createFinBook({ port: memoryFinPort(), lookup: lookupAt(at('2026-10-28T10:00:00')) })
    await later.receive({ origin: 'q3', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const merged = { entries: [...book.store.state.entries, ...later.store.state.entries] }
    expect(entriesOf(merged, MAIN).map((entry) => entry.latestPeriod)).toEqual(['2026-09-30', '2026-06-30'])
  })
})

describe('新旧对比、复制、请求', () => {
  it('关注点引的数（去掉报告期）一样就算同一条；换了指标的是新出现 / 消失', async () => {
    const old = createFinBook({ lookup: lookupAt(at('2026-09-01T10:00:00')) })
    await old.receive({ origin: 'a', agent: 'a', source: docOf(MAIN, '2026-06-30', 'grossMargin') })
    const fresh = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    await fresh.receive({ origin: 'b', agent: 'a', source: docOf(MAIN, '2026-09-30', 'cashToProfit') })
    const older = old.store.state.entries[0]
    const newer = fresh.store.state.entries[0]
    const focus = blockDiff(older, newer, 'focus')
    expect([...focus.added]).toEqual([newer.blocks.focus[0].id])
    expect([...focus.removed]).toEqual([older.blocks.focus[0].id])
    // 风险里的资产负债率两份都有（报告期不同），不算新的。
    expect(blockDiff(older, newer, 'risks').added.size).toBe(0)
  })

  it('复制成 Markdown：四块、句末脚注写报告期与公告日，数据缺口单列，草稿标明', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    await book.receive({ origin: 'o', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const text = finMarkdown(book.store.state.entries[0], { draft: true })
    expect(text).toContain('## 报告摘要')
    expect(text).toContain('## 关注点')
    expect(text).toContain('## 风险')
    expect(text).toContain('## 口径说明')
    expect(text).toContain('## 数据缺口')
    expect(text).toContain('草稿')
    // 脚注按「行」编号：同一期同一版只编一个号、只列一次；句末是上标编号，不是一句一枚来源。
    expect(text).toMatch(/^- 单季营收 .+。\[\^1\]\[\^2\]\[\^3\]\[\^4\]$/m)
    expect(text).toContain(
      '[^1]: cn.financials · 2026 三季报 · 605990.XSHG 2026-09-30 那一行（2026-10-27 公告） · 引了：营业总收入（单季）、营业总收入 同比（单季）',
    )
    expect(text).toContain('[^2]: cn.financials · 2026 中报 · 605990.XSHG 2026-06-30 那一行')
    expect(text).toContain('[^3]: cn.financials · 2025 三季报 · 605990.XSHG 2025-09-30 那一行')
    expect(text).toContain('[^4]: cn.financials · 2025 中报 · 605990.XSHG 2025-06-30 那一行')
    expect(text.match(/^\[\^\d+\]: /gm)).toHaveLength(4)
    expect(text).not.toContain('{a}')
  })

  it('脚注：同一行只编一个号；资产负债率、毛利率引的都是三季报那一行，跟摘要共用 1 号', async () => {
    const book = createFinBook({ lookup: lookupAt(at('2026-10-28T10:00:00')) })
    await book.receive({ origin: 'o', agent: 'a', source: docOf(MAIN, '2026-09-30') })
    const entry = book.store.state.entries[0]
    const notes = finFootnotes(entry)
    expect(notes.list.map((note) => note.source.periodEnd)).toEqual([
      '2026-09-30',
      '2026-06-30',
      '2025-09-30',
      '2025-06-30',
    ])
    expect(notes.of(entry.blocks.summary[0])).toEqual([1, 2, 3, 4])
    expect(notes.of(entry.blocks.focus[0])).toEqual([1])
    expect(notes.of(entry.blocks.risks[0])).toEqual([1])
    expect(notes.list[0].uses).toContain('负债率（期末）')
  })

  it('请求写明能引哪几期、缺哪几期，带模拟 Agent 认的机器行', async () => {
    const time = at('2025-05-06T10:00:00')
    const table = await querySimCnFinancials({ now: () => time }, 'cn.financials', { symbol: '004998.XSHE' })
    const coverage = periodCoverage(asOf(reportsOf(table.rows).reports, '2025-05-06'), '2025-05-06')
    const text = finRequest({ symbol: '004998.XSHE', name: '模拟深主板', coverage })
    expect(text).toContain('katana-brief module=financials symbol=004998.XSHE latest=2025-03-31')
    expect(text).toContain('缺 2024 三季报')
    expect(text).toContain('不写买入、卖出')
  })
})
