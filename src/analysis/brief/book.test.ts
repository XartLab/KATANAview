// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnPool, simCnPoolSpecs } from '@katanaview/market/sim'
import type { DatasetSpec } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { byOrder, createBriefBook, memoryBriefPort } from './book'
import { score } from './judge'
import type { BriefDoc } from './doc'
import type { BriefLookup } from './resolve'

// 稿件库（规格 #1802）：收稿只收一次、新草稿替下旧草稿、接受替换旧版、退回、人改句子守规矩、到点才判且只判一次、存进存储。

const specs = new Map<string, DatasetSpec>(simCnPoolSpecs().map((spec) => [spec.id, spec]))
const setup = (start: string) => {
  let time = Date.parse(start)
  let queries = 0
  const clock = { now: () => time }
  const lookup: BriefLookup = (id) => {
    const spec = specs.get(id)
    return spec
      ? {
          spec,
          query: (params) => {
            queries++
            return querySimCnPool(clock, id, params)
          },
        }
      : null
  }
  const port = memoryBriefPort()
  const book = createBriefBook({ port, lookup, now: clock.now })
  return {
    book,
    port,
    setTime: (iso: string) => (time = Date.parse(iso)),
    queries: () => queries,
  }
}

const S = { dataset: 'cn.sentiment', params: { date: '2026-11-12' }, key: '2026-11-12' }
const recap: BriefDoc = {
  module: 'recap',
  tradeDate: '2026-11-12',
  cites: { s: S },
  sections: [
    {
      title: '一句话',
      sentences: [
        { text: '涨停 {up} 家。', slots: { up: { cite: 's', column: 'limitUp' } }, cites: [] },
        { text: '情绪偏暖。', slots: {}, cites: ['s'] },
      ],
    },
  ],
  checks: [],
}
const nextDay: BriefDoc = {
  module: 'nextDay',
  tradeDate: '2026-11-12',
  cites: { s: S },
  sections: [],
  checks: [
    {
      text: '最高连板高于今天的 {n} 板',
      slots: { n: { threshold: true } },
      subject: { dataset: 'cn.sentiment', column: 'maxStreak' },
      op: '>',
      value: { cite: 's', column: 'maxStreak' },
      basis: ['s'],
    },
  ],
}

describe('稿件库（#1802）', () => {
  it('收稿落成草稿；同一个来源只收一次；新草稿替下同一天的旧草稿', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    const first = await book.receive({ origin: 'sim:m1:0', agent: '模拟 Agent', source: JSON.stringify(recap) })
    expect(first).toMatchObject({ ok: true, duplicate: false, module: 'recap', shown: 2, hidden: 0 })
    expect(
      await book.receive({ origin: 'sim:m1:0', agent: '模拟 Agent', source: JSON.stringify(recap) }),
    ).toMatchObject({
      duplicate: true,
    })
    await book.receive({ origin: 'sim:m2:0', agent: '模拟 Agent', source: JSON.stringify(recap) })
    expect(book.store.state.entries.map((entry) => [entry.origin, entry.state])).toEqual([
      ['sim:m1:0', 'superseded'],
      ['sim:m2:0', 'draft'],
    ])
  })

  it('认不出的稿不落草稿，回原因', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    const result = await book.receive({ origin: 'x', agent: 'a', source: '{' })
    expect(result.ok).toBe(false)
    expect(book.store.state.entries).toEqual([])
  })

  it('接受成为第 1 版；改了再接受是第 2 版，旧版被替换；退回留理由', async () => {
    const { book, setTime } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'o1', agent: 'a', source: JSON.stringify(recap) })
    const draft = book.store.state.entries[0]
    expect(book.act({ type: 'accept', entry: draft.id })).toEqual({ ok: true, id: draft.id })
    expect(book.act({ type: 'accept', entry: draft.id }).ok).toBe(false)
    setTime('2026-11-12T07:30:00Z')
    const revised = book.act({ type: 'revise', entry: draft.id })
    expect(revised.ok).toBe(true)
    const copy = book.store.state.entries.find((entry) => entry.state === 'draft')!
    book.act({ type: 'accept', entry: copy.id })
    expect(book.store.state.entries.map((entry) => [entry.state, entry.version])).toEqual([
      ['superseded', 1],
      ['accepted', 2],
    ])
    await book.receive({ origin: 'o2', agent: 'a', source: JSON.stringify(recap) })
    const again = book.store.state.entries.find((entry) => entry.state === 'draft')!
    book.act({ type: 'reject', entry: again.id, reason: '题材写得太泛' })
    expect(book.store.state.entries.find((entry) => entry.id === again.id)).toMatchObject({
      state: 'rejected',
      reason: '题材写得太泛',
    })
  })

  it('改句子：手写数字被拦、改过的标出来；删句；空了的节去掉；只改得了草稿', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'o1', agent: 'a', source: JSON.stringify(recap) })
    const entry = book.store.state.entries[0]
    const [first, second] = entry.sections[0].sentences
    expect(book.act({ type: 'editSentence', entry: entry.id, sentence: first.id, text: '涨停 3 家。' }).ok).toBe(false)
    expect(book.act({ type: 'editSentence', entry: entry.id, sentence: first.id, text: '今天涨停 {up} 家。' }).ok).toBe(
      true,
    )
    book.act({ type: 'removeSentence', entry: entry.id, sentence: second.id })
    expect(book.store.state.entries[0].sections[0].sentences).toEqual([
      expect.objectContaining({ text: '今天涨停 {up} 家。', edited: true }),
    ])
    book.act({ type: 'accept', entry: entry.id })
    expect(book.act({ type: 'removeSentence', entry: entry.id, sentence: first.id }).ok).toBe(false)
  })

  it('明日验证：逐条接受、改阈值；目标日 15:05 前不判，之后判一次并存下结果', async () => {
    const { book, port, setTime, queries } = setup('2026-11-12T07:20:00Z')
    await book.receive({ origin: 'o1', agent: 'a', source: JSON.stringify(nextDay) })
    const [check] = book.store.state.checks
    expect(check).toMatchObject({ writtenOn: '2026-11-12', target: '2026-11-13', state: 'draft' })
    expect(book.act({ type: 'setThreshold', id: check.id, value: 1 }).ok).toBe(true)
    book.act({ type: 'acceptChecks', ids: [check.id] })
    setTime('2026-11-13T07:04:00Z')
    const before = queries()
    await book.judge()
    expect(queries()).toBe(before)
    expect(book.store.state.checks[0].result).toBeNull()
    setTime('2026-11-13T07:06:00Z')
    await Promise.all([book.judge(), book.judge()])
    const judged = book.store.state.checks[0]
    expect(judged.result).toMatchObject({ verdict: 'hit', actual: 2 })
    expect(judged).toMatchObject({ edited: true, check: { threshold: 1, thresholdFrom: null } })
    expect(queries()).toBe(before + 1)
    await book.judge()
    expect(queries()).toBe(before + 1)
    const saved = await port.load()
    expect(saved.checks[0].result?.verdict).toBe('hit')
  })

  it('同一次收的条件照稿里的次序排，后接受的不挪到后面', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    const [first] = nextDay.checks
    const three = {
      ...nextDay,
      checks: [first, { ...first, text: '第二条 {n} 板' }, { ...first, text: '第三条 {n} 板' }],
    }
    await book.receive({ origin: 'o1', agent: 'a', source: JSON.stringify(three) })
    const ids = book.store.state.checks.map((check) => check.id)
    book.act({ type: 'acceptChecks', ids: [ids[2]] })
    book.act({ type: 'acceptChecks', ids: [ids[0]] })
    expect(book.store.state.checks.map((check) => check.id)).not.toEqual(ids)
    expect([...book.store.state.checks].sort(byOrder).map((check) => check.id)).toEqual(ids)
  })

  it('手写明日验证：写下即生效、来源记手写；字段不对当场说原因；到点判、开盘后写的不计（#1802 第 5 条）', async () => {
    const { book, setTime } = setup('2026-11-12T07:20:00Z')
    await book.ready
    const base = {
      type: 'writeCheck' as const,
      writtenOn: '2026-11-12',
      target: '2026-11-13',
      dataset: 'cn.sentiment',
      key: null,
      column: 'limitUp',
      op: '>=' as const,
      value: 2,
      text: '涨停家数不低于 {n}',
    }
    const wrong = [
      { ...base, dataset: 'cn.indices' },
      { ...base, column: 'emotionLabel' },
      { ...base, column: 'nope' },
      { ...base, target: '2026-11-14' },
      { ...base, target: '2026-11-12' },
      { ...base, text: '涨停家数不低于两家' },
    ]
    for (const action of wrong) expect(book.act(action).ok, JSON.stringify(action)).toBe(false)
    expect(book.store.state.checks).toHaveLength(0)
    const written = book.act(base)
    expect(written.ok).toBe(true)
    const [check] = book.store.state.checks
    expect(check).toMatchObject({ source: 'manual', entry: null, state: 'accepted', target: '2026-11-13' })
    expect(check.acceptedAt).toBe(Date.parse('2026-11-12T07:20:00Z'))
    // 第二天开盘以后写的：照判，不计战绩。
    setTime('2026-11-13T02:00:00Z')
    expect(book.act({ ...base, op: '<', value: 1 }).ok).toBe(true)
    setTime('2026-11-13T07:06:00Z')
    await book.judge()
    const [onTime, late] = [...book.store.state.checks].sort(byOrder)
    expect(onTime.result).toMatchObject({ verdict: 'hit', actual: 2 })
    expect(late.result).toMatchObject({ verdict: 'miss', actual: 2 })
    expect(score(book.store.state.checks)).toEqual({ hits: 1, total: 1 })
  })

  it('请 Agent 写记在内存里；它的稿到了就清掉', async () => {
    const { book } = setup('2026-11-12T07:20:00Z')
    book.act({ type: 'wait', module: 'recap', date: '2026-11-12' })
    expect(book.store.state.waiting).toEqual({ 'recap:2026-11-12': Date.parse('2026-11-12T07:20:00Z') })
    await book.receive({ origin: 'o1', agent: 'a', source: JSON.stringify(recap) })
    expect(book.store.state.waiting).toEqual({})
  })
})
