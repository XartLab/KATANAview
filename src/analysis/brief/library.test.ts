// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnSnapshot, simCnSnapshotSpecs } from '@katanaview/market/sim'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { createBriefBook, memoryBriefPort, type BriefEntry } from './book'
import {
  archiveKey,
  citedColumns,
  citeDrift,
  EMPTY_FILTER,
  entryDrift,
  existingFor,
  filterLibrary,
  historyOf,
} from './library'
import type { FrozenCite } from './resolve'

// 报告库（#2770）：归档键与同日查重、一只票的历史、跨品种筛和搜、「数据已更新」的判定、删除可撤销。

const entry = (over: Partial<BriefEntry>): BriefEntry => ({
  id: over.id ?? 'e',
  module: 'stock',
  tradeDate: '2026-11-12',
  origin: over.id ?? 'e',
  agent: 'A',
  receivedAt: 0,
  state: 'draft',
  acceptedAt: null,
  closedAt: null,
  reason: null,
  version: null,
  sections: [],
  hidden: [],
  cites: {},
  ...over,
})

const cite = (over: Partial<FrozenCite> = {}): FrozenCite => ({
  dataset: 'cn.snapshot',
  name: 'A-share market snapshot',
  params: {},
  key: '605990.XSHG',
  row: { symbol: '605990.XSHG', name: '模拟主板', last: 10 },
  count: 5,
  asOf: 1,
  availableAt: 1,
  provider: 'sim',
  official: false,
  fallback: null,
  external: false,
  fields: [],
  percent: [],
  ...over,
})

describe('归档键与同日查重（#2770）', () => {
  it('个股稿按模块 + 交易日 + 品种归档；早报、复盘只按模块 + 交易日', () => {
    expect(archiveKey({ module: 'stock', tradeDate: '2026-11-12', symbol: '605990.XSHG' })).toBe(
      'stock:2026-11-12:605990.XSHG',
    )
    expect(archiveKey({ module: 'recap', tradeDate: '2026-11-12', symbol: '605990.XSHG' })).toBe('recap:2026-11-12')
  })

  it('同日已有：取同一只票同一天最近收的那份草稿或已接受的；替下的、退回的、别的票、别的日子不算', () => {
    const entries = [
      entry({ id: 'old', symbol: '605990.XSHG', receivedAt: 1, state: 'superseded' }),
      entry({ id: 'acc', symbol: '605990.XSHG', receivedAt: 2, state: 'accepted' }),
      entry({ id: 'rej', symbol: '605990.XSHG', receivedAt: 3, state: 'rejected' }),
      entry({ id: 'other', symbol: '309790.XSHE', receivedAt: 4 }),
      entry({ id: 'yday', symbol: '605990.XSHG', tradeDate: '2026-11-11', receivedAt: 5 }),
    ]
    expect(existingFor(entries, { module: 'stock', tradeDate: '2026-11-12', symbol: '605990.XSHG' })?.id).toBe('acc')
    expect(existingFor(entries, { module: 'stock', tradeDate: '2026-11-13', symbol: '605990.XSHG' })).toBeNull()
  })

  it('一只票的历史：交易日新的在前、同一天后收的在前，被替下的也在', () => {
    const entries = [
      entry({ id: 'a', symbol: 'X', tradeDate: '2026-11-11', receivedAt: 9 }),
      entry({ id: 'b', symbol: 'X', tradeDate: '2026-11-12', receivedAt: 1, state: 'superseded' }),
      entry({ id: 'c', symbol: 'X', tradeDate: '2026-11-12', receivedAt: 2 }),
      entry({ id: 'd', symbol: 'Y', tradeDate: '2026-11-13', receivedAt: 3 }),
      entry({ id: 'e', module: 'recap', tradeDate: '2026-11-13', receivedAt: 3 }),
    ]
    expect(historyOf(entries, 'X').map((item) => item.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('跨品种筛和搜（#2770）', () => {
  const sentence = (text: string) => ({ title: 'technical', sentences: [{ id: text, text, slots: {}, cites: ['q'] }] })
  const entries = [
    entry({
      id: 's1',
      symbol: '605990.XSHG',
      symbolName: '模拟主板',
      focus: '前高压力',
      sections: [sentence('放量突破')],
    }),
    entry({
      id: 's2',
      symbol: '309790.XSHE',
      symbolName: '*ST模拟',
      tradeDate: '2026-11-10',
      sections: [sentence('缩量')],
    }),
    entry({ id: 'r1', module: 'recap', tradeDate: '2026-11-11', sections: [sentence('情绪回暖')] }),
    entry({ id: 'm1', module: 'morning', tradeDate: '2026-11-13' }),
    entry({ id: 'n1', module: 'nextDay', tradeDate: '2026-11-13' }),
  ]
  const ids = (filter: Partial<typeof EMPTY_FILTER>) =>
    filterLibrary(entries, { ...EMPTY_FILTER, ...filter }).map((item) => item.id)

  it('不筛：个股、复盘、早报都在（明日验证不进库），交易日新的在前', () => {
    expect(ids({})).toEqual(['m1', 's1', 'r1', 's2'])
  })
  it('按类型、日期、品种（编号或名字的一段）', () => {
    expect(ids({ modules: ['stock'] })).toEqual(['s1', 's2'])
    expect(ids({ from: '2026-11-11', to: '2026-11-12' })).toEqual(['s1', 'r1'])
    expect(ids({ symbol: '3097' })).toEqual(['s2'])
    expect(ids({ symbol: '*st' })).toEqual(['s2'])
  })
  it('搜：句子、关注方向里的字', () => {
    expect(ids({ query: '突破' })).toEqual(['s1'])
    expect(ids({ query: '前高' })).toEqual(['s1'])
    expect(ids({ query: '回暖' })).toEqual(['r1'])
    expect(ids({ query: '没有这段' })).toEqual([])
  })
})

describe('数据已更新（#2770）', () => {
  const spec = simCnSnapshotSpecs()[0]
  const table = (rows: DatasetTable['rows'], asOf = 2): DatasetTable => ({
    dataset: 'cn.snapshot',
    asOf,
    availableAt: asOf,
    source: { provider: 'sim', fallback: false },
    rows,
  })

  it('被引的那一行数没变：一样（时刻变了不算）；变了写哪几列；那一行没了是 gone', () => {
    expect(citeDrift(cite(), table([{ symbol: '605990.XSHG', name: '模拟主板', last: 10, extra: 1 }]), spec)).toEqual({
      state: 'same',
      asOf: 2,
    })
    expect(citeDrift(cite(), table([{ symbol: '605990.XSHG', name: '模拟主板', last: 10.5 }]), spec)).toEqual({
      state: 'changed',
      asOf: 2,
      columns: ['last'],
    })
    expect(citeDrift(cite(), table([{ symbol: '309790.XSHE', name: 'x', last: 1 }]), spec)).toEqual({
      state: 'gone',
      asOf: 2,
    })
  })

  it('只比稿里槽位引的列：没写出来的列变了不算', () => {
    const fresh = table([{ symbol: '605990.XSHG', name: '模拟主板', last: 10.5 }])
    expect(citeDrift(cite(), fresh, spec, ['name']).state).toBe('same')
    expect(citeDrift(cite(), fresh, spec, ['last'])).toMatchObject({ state: 'changed', columns: ['last'] })
    expect(
      citedColumns({
        sections: [
          {
            title: 't',
            sentences: [
              {
                id: 'a',
                text: '{p}{n}',
                slots: { p: { cite: 'q', column: 'last' }, n: { cite: 'w', count: true } },
                cites: ['x'],
              },
            ],
          },
        ],
      }),
    ).toEqual({ q: ['last'] })
  })

  it('整张表的引用比行数', () => {
    const whole = cite({ key: null, row: null, count: 1 })
    expect(citeDrift(whole, table([{ symbol: 'a' }]), spec).state).toBe('same')
    expect(citeDrift(whole, table([{ symbol: 'a' }, { symbol: 'b' }]), spec).state).toBe('changed')
  })

  it('整份稿：有一处变了就是变了；都取不到不说没变', () => {
    expect(entryDrift({ a: { state: 'same', asOf: 1 }, b: { state: 'gone', asOf: 1 } })).toBe('changed')
    expect(entryDrift({ a: { state: 'same', asOf: 1 } })).toBe('same')
    expect(entryDrift({ a: { state: 'same', asOf: 1 }, b: { state: 'unknown' } })).toBe('unknown')
    expect(entryDrift({})).toBe('unknown')
  })

  it('稿件库按冻结的引用重取：行情动了，快照那一行标变了', async () => {
    let time = Date.parse('2026-11-12T02:00:00Z')
    const clock = { now: () => time }
    const book = createBriefBook({
      port: memoryBriefPort(),
      lookup: (id) => (id === 'cn.snapshot' ? { spec, query: (params) => querySimCnSnapshot(clock, params) } : null),
      now: clock.now,
    })
    const doc = {
      module: 'stock',
      tradeDate: '2026-11-12',
      symbol: '605990.XSHG',
      cites: { q: { dataset: 'cn.snapshot', params: {}, key: '605990.XSHG' } },
      sections: [
        {
          title: 't',
          part: 'technical',
          sentences: [{ text: '现价 {p}。', slots: { p: { cite: 'q', column: 'last' } } }],
        },
      ],
    }
    await book.receive({ origin: 'a', agent: 'A', source: JSON.stringify(doc) })
    const id = book.store.state.entries[0].id
    expect(entryDrift(await book.drift(id))).toBe('same')
    time += 30 * 60_000
    const drift = await book.drift(id)
    expect(drift.q).toMatchObject({ state: 'changed' })
    expect(entryDrift(drift)).toBe('changed')
  })
})

describe('删除可撤销（#2770）', () => {
  it('删了从库里与存储里都没了；撤销放回原样；撤销过的不能再撤销', async () => {
    const port = memoryBriefPort()
    const book = createBriefBook({ port, lookup: () => null })
    await book.ready
    const doc = { module: 'morning', tradeDate: '2026-11-12', sections: [{ title: 'x', sentences: [] }] }
    await book.receive({ origin: 'a', agent: 'A', source: JSON.stringify(doc) })
    const [first] = book.store.state.entries
    expect(book.act({ type: 'remove', entry: first.id })).toMatchObject({ ok: true })
    expect(book.store.state.entries).toEqual([])
    expect((await port.load()).entries).toEqual([])
    expect(book.act({ type: 'restore', entry: first.id })).toMatchObject({ ok: true })
    expect(book.store.state.entries).toEqual([first])
    expect((await port.load()).entries).toEqual([first])
    expect(book.act({ type: 'restore', entry: first.id }).ok).toBe(false)
  })

  it('撤销删除时同一归档键已有一份生效（或一份草稿）：放回来的记成被替下，不会两份同时生效', async () => {
    const book = createBriefBook({ port: memoryBriefPort(), lookup: () => null })
    await book.ready
    const doc = { module: 'morning', tradeDate: '2026-11-12', sections: [{ title: 'x', sentences: [] }] }
    const states = () =>
      book.store.state.entries.map((item) => [item.origin, item.state]).sort((x, y) => x[0].localeCompare(y[0]))
    // 接受 A → 删 A → 收 B 并接受 → 撤销 A。
    await book.receive({ origin: 'a', agent: 'A', source: JSON.stringify(doc) })
    const a = book.store.state.entries[0].id
    book.act({ type: 'accept', entry: a })
    book.act({ type: 'remove', entry: a })
    await book.receive({ origin: 'b', agent: 'A', source: JSON.stringify(doc) })
    book.act({ type: 'accept', entry: book.store.state.entries.find((item) => item.origin === 'b')!.id })
    book.act({ type: 'restore', entry: a })
    expect(states()).toEqual([
      ['a', 'superseded'],
      ['b', 'accepted'],
    ])
    // 草稿：删草稿 C → 收草稿 D → 撤销 C，只留 D 一份草稿。
    await book.receive({ origin: 'c', agent: 'A', source: JSON.stringify(doc) })
    const c = book.store.state.entries.find((item) => item.origin === 'c')!.id
    book.act({ type: 'remove', entry: c })
    await book.receive({ origin: 'd', agent: 'A', source: JSON.stringify(doc) })
    book.act({ type: 'restore', entry: c })
    expect(book.store.state.entries.filter((item) => item.state === 'draft').map((item) => item.origin)).toEqual(['d'])
  })
})
