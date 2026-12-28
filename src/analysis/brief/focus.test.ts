// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { querySimCnPool, simCnPoolSpecs } from '@katanaview/market/sim'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { createBriefBook, memoryBriefPort } from './book'
import type { BriefDoc } from './doc'
import { cleanFocus, dayFocus, FOCUS_MAX, focusLength } from './focus'
import { briefMarkdown } from './markdown'
import type { BriefLookup } from './resolve'

// 关注方向（#3014）：清洗（截断、空串、换行）、请 Agent 写时记下并在收稿时记到稿上（记下的优先，稿里回写的兜底）、
// 复盘的方向带给同一天的明日验证、改稿复制时照抄、Markdown 标题下写一行。

const clock = { now: () => Date.parse('2026-11-14T12:00:00Z') }
const specs = new Map<string, DatasetSpec>(simCnPoolSpecs().map((spec) => [spec.id, spec]))
const lookup: BriefLookup = (id) => {
  const spec = specs.get(id)
  return spec ? { spec, query: (params) => querySimCnPool(clock, id, params) } : null
}
const S = { dataset: 'cn.sentiment', params: { date: '2026-11-12' }, key: '2026-11-12' }
const recap = (extra: Partial<BriefDoc> = {}) =>
  JSON.stringify({
    module: 'recap',
    tradeDate: '2026-11-12',
    cites: { s: S },
    sections: [
      { title: '一句话', sentences: [{ text: '涨停 {up} 家。', slots: { up: { cite: 's', column: 'limitUp' } } }] },
    ],
    ...extra,
  })
const nextDay = JSON.stringify({
  module: 'nextDay',
  tradeDate: '2026-11-12',
  cites: { s: S },
  checks: [
    {
      text: '涨停家数多于今天的 {n} 家',
      slots: { n: { threshold: true } },
      subject: { dataset: 'cn.sentiment', column: 'limitUp' },
      op: '>',
      value: { cite: 's', column: 'limitUp' },
      basis: ['s'],
    },
  ],
})
const setup = () => createBriefBook({ port: memoryBriefPort(), lookup, now: clock.now })

describe('关注方向的清洗（#3014）', () => {
  it('去首尾空白，换行与连续空白并成一个空格；空串、只有空白、不是字串的当没有', () => {
    expect(cleanFocus('  半导体能否持续  ')).toBe('半导体能否持续')
    expect(cleanFocus('量能\n是否   放大')).toBe('量能 是否 放大')
    expect(cleanFocus('')).toBeNull()
    expect(cleanFocus(' \n\t ')).toBeNull()
    expect(cleanFocus(undefined)).toBeNull()
    expect(cleanFocus(42)).toBeNull()
  })

  it(`超过 ${FOCUS_MAX} 个字截掉，按字符数（汉字、字母、一个 emoji 都算一个字）`, () => {
    const long = '半'.repeat(FOCUS_MAX + 20)
    expect(cleanFocus(long)).toBe('半'.repeat(FOCUS_MAX))
    const emoji = '🚀'.repeat(FOCUS_MAX + 1)
    expect(focusLength(cleanFocus(emoji)!)).toBe(FOCUS_MAX)
    // 一家人的 emoji 是好几个码点拼成的一个字，截断不把它劈开。
    const family = '👨‍👩‍👧'.repeat(FOCUS_MAX + 1)
    expect(cleanFocus(family)).toBe('👨‍👩‍👧'.repeat(FOCUS_MAX))
    expect(cleanFocus('a'.repeat(FOCUS_MAX))).toBe('a'.repeat(FOCUS_MAX))
  })
})

describe('关注方向随稿存档（#3014）', () => {
  it('请 Agent 写时记下的方向，收稿时记到稿上；没填的稿没有这个字段', async () => {
    const book = setup()
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '  半导体能否持续 ' })
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap() })
    expect(book.store.state.entries[0].focus).toBe('半导体能否持续')

    const plain = setup()
    plain.act({ type: 'wait', module: 'recap', date: '2026-11-12' })
    await plain.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap() })
    expect(plain.store.state.entries[0]).not.toHaveProperty('focus')
  })

  it('改了方向再请一次：新的一份带新方向，旧的那版还在、方向不变', async () => {
    const book = setup()
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '半导体能否持续' })
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap() })
    const first = book.store.state.entries[0]
    book.act({ type: 'accept', entry: first.id })
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '量能是否放大' })
    await book.receive({ origin: 'a:2:0', agent: '模拟 Agent', source: recap() })
    const entries = book.store.state.entries
    expect(entries).toHaveLength(2)
    expect(entries.find((entry) => entry.id === first.id)).toMatchObject({ state: 'accepted', focus: '半导体能否持续' })
    expect(entries.find((entry) => entry.id !== first.id)).toMatchObject({ state: 'draft', focus: '量能是否放大' })
  })

  it('清空方向再请：先前记下的清掉，新稿不带方向', async () => {
    const book = setup()
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '半导体能否持续' })
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '   ' })
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap() })
    expect(book.store.state.entries[0].focus).toBeUndefined()
  })

  it('复盘的请求顺带要明日验证：同一天的明日验证也记同一个方向', async () => {
    const book = setup()
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '半导体能否持续' })
    await book.receive({ origin: 'a:1:1', agent: '模拟 Agent', source: nextDay })
    expect(book.store.state.entries[0]).toMatchObject({ module: 'nextDay', focus: '半导体能否持续' })
  })

  it('记下的优先；内存里没有（刷新过）时用稿里回写的，同样清洗', async () => {
    const book = setup()
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap({ focus: ' 稿里写的方向 ' }) })
    expect(book.store.state.entries[0].focus).toBe('稿里写的方向')

    const asked = setup()
    asked.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '请求时填的' })
    await asked.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap({ focus: '稿里写的方向' }) })
    expect(asked.store.state.entries[0].focus).toBe('请求时填的')
  })

  it('已接受的稿点「改」：复制出的新草稿照抄方向', async () => {
    const book = setup()
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '半导体能否持续' })
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap() })
    const first = book.store.state.entries[0]
    book.act({ type: 'accept', entry: first.id })
    const copy = book.act({ type: 'revise', entry: first.id })
    expect(copy.ok).toBe(true)
    const draft = book.store.state.entries.find((entry) => entry.state === 'draft')
    expect(draft?.focus).toBe('半导体能否持续')
  })
})

describe('Markdown 带关注方向（#3014）', () => {
  it('有方向：标题下面一行「关注方向：…」；没有就不写', () => {
    const md = briefMarkdown({
      title: '复盘总结 · 2026-11-12',
      sections: [],
      cites: {},
      hidden: 0,
      focus: '半导体能否持续',
    })
    expect(md).toBe('# 复盘总结 · 2026-11-12\n\n关注方向：半导体能否持续\n\n')
    const none = briefMarkdown({ title: '复盘总结 · 2026-11-12', sections: [], cites: {}, hidden: 0 })
    expect(none).not.toContain('关注方向')
    expect(briefMarkdown({ title: 't', sections: [], cites: {}, hidden: 0, focus: null })).not.toContain('关注方向')
  })
})

describe('框里默认的方向按模块与交易日取（#3014 评审）', () => {
  it('先用这一天请求时记下的，再用这一天最后收的稿上的；别的日子、别的模块的不算；都没有是空串', async () => {
    const book = setup()
    expect(dayFocus(book.store.state, 'recap', '2026-11-12')).toBe('')
    await book.receive({ origin: 'a:1:0', agent: '模拟 Agent', source: recap({ focus: '稿上的方向' }) })
    expect(dayFocus(book.store.state, 'recap', '2026-11-12')).toBe('稿上的方向')
    expect(dayFocus(book.store.state, 'recap', '2026-11-11')).toBe('')
    expect(dayFocus(book.store.state, 'morning', '2026-11-12')).toBe('')
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12', focus: '这次填的' })
    expect(dayFocus(book.store.state, 'recap', '2026-11-12')).toBe('这次填的')
  })
})
