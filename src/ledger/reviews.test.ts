// SPDX-License-Identifier: AGPL-3.0-only
import { messageContaining } from '@katanaview/ledger/testing'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  type TradeInput,
  type Tag,
  type TripReview,
  parseBackup,
  messageText,
  createLedger,
  createMemoryPort,
} from '@katanaview/ledger'
import { openIdbPort } from './idb-store'
import { BTC_PERP, T0, trade } from '@katanaview/ledger/testing'

// 标签（错误类型）与交易复盘（#390，决策记录 0027）：建、改、删，引用的清理，权限，落盘与往返。

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

let counter = 0
let clock = 0
const make = async (port = createMemoryPort()) => {
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => T0 + 24 * 3600_000 + ++clock,
    newId: () => String(++counter),
  })
  await ledger.ready
  return ledger
}

async function setup(port = createMemoryPort()) {
  const ledger = await make(port)
  const account = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action(
    {
      type: 'trade.add',
      account,
      trades: [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '101')] as TradeInput[],
    },
    'ui',
  )
  const [trip] = ledger.query({ kind: 'trips', account }) as { id: string }[]
  return { ledger, account, trip: trip.id }
}
type Ctx = Awaited<ReturnType<typeof setup>>
const tags = (ledger: Ctx['ledger']) => ledger.query({ kind: 'tags' }) as Tag[]
const reviews = (ledger: Ctx['ledger']) => ledger.query({ kind: 'tripReviews' }) as TripReview[]
const tag = (ledger: Ctx['ledger'], name: string) =>
  (ledger.action({ type: 'tag.create', name }, 'ui') as { id: string }).id
const playbook = (ledger: Ctx['ledger'], name: string) =>
  (ledger.action({ type: 'playbook.create', name }, 'ui') as { id: string }).id

describe('标签（错误类型）', () => {
  it('建、改：名字去空格，同一组里不重名（不分大小写），说明可空', async () => {
    const { ledger } = await setup()
    const created = ledger.action({ type: 'tag.create', name: ' 追高 ', description: '涨了一截才进' }, 'ui')
    expect(created).toMatchObject({ ok: true })
    expect(tags(ledger)).toMatchObject([{ group: 'mistake', name: '追高', description: '涨了一截才进' }])
    expect(ledger.action({ type: 'tag.create', name: '追高' }, 'ui')).toMatchObject({
      ok: false,
      message: messageContaining('已经有'),
    })
    expect(ledger.action({ type: 'tag.create', name: '  ' }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'tag.create', name: 'x'.repeat(65) }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'tag.create', name: 'a', group: 'nope' as never }, 'ui').ok).toBe(false)
    const other = ledger.action({ type: 'tag.create', name: 'FOMO' }, 'ui') as { id: string }
    expect(
      ledger.action({ type: 'tag.update', id: other.id, patch: { name: 'fomo', description: '怕错过' } }, 'ui').ok,
    ).toBe(true)
    expect(ledger.action({ type: 'tag.update', id: other.id, patch: { name: '追高' } }, 'ui').ok).toBe(false)
    expect(tags(ledger).find((t) => t.id === other.id)).toMatchObject({ name: 'fomo', description: '怕错过' })
    expect(ledger.action({ type: 'tag.update', id: 'nope', patch: { name: 'y' } }, 'ui').ok).toBe(false)
  })

  it('只有界面能建、改、删：Agent、导入器、适配器都不行', async () => {
    const { ledger } = await setup()
    const id = tag(ledger, '追高')
    for (const origin of ['agent', 'import'] as const) {
      expect(ledger.action({ type: 'tag.create', name: 'x' }, origin).ok).toBe(false)
      expect(ledger.action({ type: 'tag.update', id, patch: { name: 'y' } }, origin).ok).toBe(false)
      expect(ledger.action({ type: 'tag.delete', id }, origin).ok).toBe(false)
    }
    const adapter = ledger.claimAdapter('test')
    expect(adapter({ type: 'tag.create', name: 'x' }).ok).toBe(false)
    expect(tags(ledger)).toHaveLength(1)
  })

  it('删标签：复盘里指着它的引用一并清掉，复盘的其余内容还在', async () => {
    const { ledger, account, trip } = await setup()
    const a = tag(ledger, '追高')
    const b = tag(ledger, '没止损')
    ledger.action({ type: 'review.set', id: trip, account, patch: { note: '写了', tagIds: [a, b] } }, 'ui')
    expect(ledger.action({ type: 'tag.delete', id: a }, 'ui')).toMatchObject({ ok: true })
    expect(tags(ledger).map((t) => t.id)).toEqual([b])
    expect(reviews(ledger)).toMatchObject([{ id: trip, note: '写了', tagIds: [b] }])
    expect(ledger.action({ type: 'tag.delete', id: a }, 'ui').ok).toBe(false)
  })
})

describe('交易复盘', () => {
  it('写：新建、改（没写的字段保持原样）、删；一笔只有一份，id 就是那一笔的 id', async () => {
    const { ledger, account, trip } = await setup()
    const t = tag(ledger, '追高')
    const p = playbook(ledger, '突破')
    expect(reviews(ledger)).toEqual([])
    const created = ledger.action({ type: 'review.set', id: trip, account, patch: { note: '没等回踩' } }, 'ui')
    expect(created).toMatchObject({ ok: true, id: trip })
    expect(reviews(ledger)).toMatchObject([
      { id: trip, accountId: account, note: '没等回踩', playbookId: null, tagIds: [] },
    ])
    const createdAt = reviews(ledger)[0].createdAt
    // 改：只给了标签和剧本，笔记保持原样；创建时间不变，改动时间往前走
    expect(
      ledger.action({ type: 'review.set', id: trip, account, patch: { tagIds: [t], playbookId: p } }, 'ui').ok,
    ).toBe(true)
    expect(reviews(ledger)).toHaveLength(1)
    expect(reviews(ledger)[0]).toMatchObject({ note: '没等回踩', tagIds: [t], playbookId: p, createdAt })
    expect(reviews(ledger)[0].updatedAt).toBeGreaterThan(createdAt)
    // 摘掉剧本、清空笔记
    ledger.action({ type: 'review.set', id: trip, account, patch: { playbookId: null, note: '' } }, 'ui')
    expect(reviews(ledger)[0]).toMatchObject({ note: '', playbookId: null, tagIds: [t] })
    // 删
    expect(ledger.action({ type: 'review.delete', id: trip }, 'ui')).toMatchObject({ ok: true })
    expect(reviews(ledger)).toEqual([])
    expect(ledger.action({ type: 'review.delete', id: trip }, 'ui').ok).toBe(false)
  })

  it('校验：笔记长度、剧本与标签要存在、标签不重复不超量、账户对得上；错的一条都不落', async () => {
    const { ledger, account, trip } = await setup()
    const t = tag(ledger, '追高')
    const set = (patch: Record<string, unknown>, id = trip, acc = account) =>
      ledger.action({ type: 'review.set', id, account: acc, patch } as never, 'ui')
    expect(set({ note: 'x'.repeat(4001) }).ok).toBe(false)
    expect(set({ note: 'x'.repeat(4000) }).ok).toBe(true)
    expect(set({ playbookId: 'nope' }).ok).toBe(false)
    expect(set({ tagIds: ['nope'] }).ok).toBe(false)
    expect(set({ tagIds: [t, t] }).ok).toBe(false)
    expect(set({ tagIds: Array.from({ length: 21 }, (_, i) => `t${i}`) }).ok).toBe(false)
    expect(set({ note: 5 }).ok).toBe(false)
    expect(set({}, trip, 'nope').ok).toBe(false)
    // id 不是这个账户的笔
    const other = (ledger.action({ type: 'account.create', name: '另一个', currency: 'USDT' }, 'ui') as { id: string })
      .id
    expect(set({ note: 'y' }, trip, other).ok).toBe(false)
    expect(set({ note: 'y' }, '', account).ok).toBe(false)
    expect(reviews(ledger)).toMatchObject([{ note: 'x'.repeat(4000), tagIds: [] }])
  })

  it('只有界面能写、删：Agent 和导入器不行', async () => {
    const { ledger, account, trip } = await setup()
    for (const origin of ['agent', 'import'] as const) {
      expect(ledger.action({ type: 'review.set', id: trip, account, patch: { note: 'x' } }, origin).ok).toBe(false)
    }
    ledger.action({ type: 'review.set', id: trip, account, patch: { note: 'x' } }, 'ui')
    expect(ledger.action({ type: 'review.delete', id: trip }, 'agent').ok).toBe(false)
    expect(reviews(ledger)).toHaveLength(1)
  })

  it('任何来源的账户都能写复盘（复盘是人写的笔记，不是账户里的事实）；归档的账户也能', async () => {
    const { ledger, account, trip } = await setup()
    ledger.action({ type: 'account.update', account, patch: { archived: true } }, 'ui')
    expect(ledger.action({ type: 'review.set', id: trip, account, patch: { note: '归档后补写' } }, 'ui').ok).toBe(true)
  })

  it('复盘不依赖那一笔此刻在不在：成交删掉再导入回来，复盘接得上；成交没回来，复盘留着', async () => {
    const { ledger, account } = await setup()
    // 带交易所成交号的一笔
    const rows = [
      trade(10, 'buy', '1', '100', { execId: 'E-1' }),
      trade(11, 'sell', '1', '102', { execId: 'E-2' }),
    ] as TradeInput[]
    const added = ledger.action({ type: 'trade.add', account, trades: rows }, 'ui') as { batchId: string }
    const trips = ledger.query({ kind: 'trips', account }) as { id: string; fillIds: string[] }[]
    const tripId = trips.find((t) => t.id.endsWith('x:E-1'))!.id
    ledger.action({ type: 'review.set', id: tripId, account, patch: { note: '好单' } }, 'ui')
    ledger.action({ type: 'batch.undo', batch: added.batchId }, 'ui')
    expect(reviews(ledger)).toHaveLength(1)
    ledger.action({ type: 'trade.add', account, trades: rows }, 'ui')
    const again = (ledger.query({ kind: 'trips', account }) as { id: string }[]).map((t) => t.id)
    expect(again).toContain(tripId)
    expect(reviews(ledger).find((r) => r.id === tripId)).toMatchObject({ note: '好单' })
  })

  it('删剧本：复盘里的剧本引用一并清掉；删账户：账户的复盘一并删掉', async () => {
    const { ledger, account, trip } = await setup()
    const p = playbook(ledger, '突破')
    ledger.action({ type: 'review.set', id: trip, account, patch: { note: '留着', playbookId: p } }, 'ui')
    expect(ledger.action({ type: 'playbook.delete', id: p }, 'ui')).toMatchObject({ ok: true })
    expect(reviews(ledger)).toMatchObject([{ note: '留着', playbookId: null }])
    expect(ledger.action({ type: 'account.delete', account, withRecords: true }, 'ui').ok).toBe(true)
    expect(reviews(ledger)).toEqual([])
  })

  it('按账户查复盘', async () => {
    const { ledger, account, trip } = await setup()
    ledger.action({ type: 'review.set', id: trip, account, patch: { note: 'a' } }, 'ui')
    expect(ledger.query({ kind: 'tripReviews', account })).toHaveLength(1)
    expect(ledger.query({ kind: 'tripReviews', account: 'nope' })).toHaveLength(0)
  })
})

describe('落盘与整库往返', () => {
  it('IndexedDB：写进去、关掉重开，标签与复盘都在', async () => {
    const first = await setup(await openIdbPort())
    const t = tag(first.ledger, '追高')
    first.ledger.action(
      { type: 'review.set', id: first.trip, account: first.account, patch: { note: '落盘', tagIds: [t] } },
      'ui',
    )
    await first.ledger.flush()
    first.ledger.close()
    const reopened = await make(await openIdbPort())
    expect(tags(reopened)).toMatchObject([{ id: t, name: '追高' }])
    expect(reviews(reopened)).toMatchObject([{ id: first.trip, note: '落盘', tagIds: [t] }])
  })

  it('导出、清空、导入：标签与复盘逐条一致；备份里引用坏了的整份不收', async () => {
    const { ledger, account, trip } = await setup()
    const t = tag(ledger, '追高')
    const p = playbook(ledger, '突破')
    ledger.action({ type: 'review.set', id: trip, account, patch: { note: '往返', tagIds: [t], playbookId: p } }, 'ui')
    const out = await ledger.exportAll()
    if (!out.ok) throw new Error(messageText(out.message))
    expect(out.counts).toMatchObject({ tags: 1, tripReviews: 1 })
    const beforeTags = structuredClone(tags(ledger))
    const beforeReviews = structuredClone(reviews(ledger))

    const target = await make()
    expect(await target.importAll(out.json)).toMatchObject({ ok: true })
    const strip = (rows: Array<{ rev: number }>) => rows.map((r) => ({ ...r, rev: 0 }))
    expect(strip(tags(target))).toEqual(strip(beforeTags))
    expect(strip(reviews(target))).toEqual(strip(beforeReviews))
    // 导入后分笔还能接上这份复盘
    expect((target.query({ kind: 'trips' }) as { id: string }[]).map((x) => x.id)).toContain(trip)

    const broken = (change: (records: Record<string, Record<string, unknown>[]>) => void) => {
      const file = JSON.parse(out.json)
      change(file.records)
      return parseBackup(JSON.stringify(file))
    }
    expect(broken((r) => (r.tripReviews[0].tagIds = ['nope']))).toMatchObject({ ok: false })
    expect(broken((r) => (r.tripReviews[0].playbookId = 'nope'))).toMatchObject({ ok: false })
    expect(broken((r) => (r.tripReviews[0].accountId = 'nope'))).toMatchObject({ ok: false })
    expect(broken((r) => (r.tripReviews[0].id = '别的账户|x|net|t:1'))).toMatchObject({ ok: false })
    expect(broken((r) => (r.tags[0].group = 'nope'))).toMatchObject({ ok: false })
    expect(broken((r) => r.tags.push({ ...r.tags[0] }))).toMatchObject({ ok: false })
    expect(broken(() => {})).toMatchObject({ ok: true })
  })
})
