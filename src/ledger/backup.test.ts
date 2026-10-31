// SPDX-License-Identifier: AGPL-3.0-only
import { messageContaining } from '@katanaview/ledger/testing'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  type TradeInput,
  parseBackup,
  messageText,
  createLedger,
  type Ledger,
  createMemoryPort,
  type LedgerPort,
  LEDGER_FORMAT,
  RECORD_KINDS,
  type LedgerRecords,
} from '@katanaview/ledger'
import { openIdbPort } from './idb-store'
import { BTC_PERP, ETH_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

let counter = 0
const make = async (port: LedgerPort) => {
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => T0 + 24 * 3600_000,
    newId: () => `id${++counter}`,
  })
  await ledger.ready
  return ledger
}

/** 每种记录都有：账户、两个品种、含手续费的成交、委托、资金流水，一个人工应用的批次、一个 Agent 的待确认批次、一个已撤销的批次。 */
async function populate(ledger: Ledger) {
  const created = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui')
  const id = (created as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action({ type: 'instrument.upsert', spec: ETH_PERP }, 'ui')
  const playbook = ledger.action({ type: 'playbook.create', name: '突破', icon: '🚀', description: '放量突破' }, 'ui')
  const playbookId = (playbook as { id: string }).id
  ledger.action(
    {
      type: 'cashflow.add',
      account: id,
      cashflows: [{ time: T0, kind: 'deposit', currency: 'USDT', amount: '1000.5' }],
    },
    'ui',
  )
  const filled = ledger.action(
    {
      type: 'trade.add',
      account: id,
      trades: [
        trade(1, 'buy', '2', '100.2', { fees: [usdt('0.4')] }),
        trade(2, 'sell', '2', '101.5', { fees: [usdt('0.6')], playbookId, note: '按计划' }),
      ] as TradeInput[],
    },
    'ui',
  )
  expect(filled, JSON.stringify(filled)).toMatchObject({ ok: true })
  // 标签（错误类型）和一笔交易的复盘（#390）：复盘的 id 是分笔得到的那一笔的 id
  const tag = ledger.action({ type: 'tag.create', name: '追高', description: '涨了一截才进' }, 'ui') as { id: string }
  const [trip] = ledger.query({ kind: 'trips', account: id }) as { id: string }[]
  const reviewed = ledger.action(
    { type: 'review.set', id: trip.id, account: id, patch: { note: '没等回踩', playbookId, tagIds: [tag.id] } },
    'ui',
  )
  expect(reviewed, JSON.stringify(reviewed)).toMatchObject({ ok: true })
  ledger.action(
    {
      type: 'order.add',
      account: id,
      orders: [
        {
          instrument: BTC_PERP.ref,
          side: 'buy',
          type: 'limit',
          qty: '1',
          price: '99',
          createdAt: T0,
          endedAt: T0 + 1000,
          state: 'canceled',
        },
      ],
    } as never,
    'ui',
  )
  // 意图、策略版本、账户快照、对账记录（#429）：意图指着策略版本，委托指着意图
  const version = ledger.action(
    {
      type: 'strategyVersion.add',
      account: id,
      versions: [
        {
          strategyId: 'grid1',
          engine: 'nautilus',
          fingerprint: 'abcdef0123456789',
          params: { n: '5' },
          firstSeenAt: T0,
        },
      ],
    },
    'ui',
  ) as { id: string }
  const intent = ledger.action(
    {
      type: 'intent.add',
      account: id,
      intents: [
        {
          instrument: BTC_PERP.ref,
          time: T0,
          by: 'strategy',
          strategyId: 'grid1',
          strategyVersionId: version.id,
          verdict: 'allowed',
          rulesHit: ['max-position'],
          request: { side: 'buy', type: 'limit', qty: '1', price: '99', stopPrice: null, reduceOnly: false },
          arrival: { time: T0, bid: '98.9', ask: '99.1', last: '99', source: 'book' },
          plan: { reason: '网格下沿', entry: '99', stop: '95', target: '105', initialRisk: '4' },
        },
      ],
    },
    'ui',
  ) as { id: string }
  expect(intent, JSON.stringify(intent)).toMatchObject({ ok: true })
  ledger.action(
    {
      type: 'order.add',
      account: id,
      orders: [
        {
          instrument: BTC_PERP.ref,
          side: 'buy',
          type: 'limit',
          qty: '1',
          price: '99',
          createdAt: T0,
          endedAt: T0 + 1000,
          state: 'canceled',
          by: 'strategy',
          intentId: intent.id,
          clientId: intent.id,
        },
      ],
    },
    'ui',
  )
  ledger.action(
    {
      type: 'snapshot.add',
      account: id,
      snapshots: [
        { time: T0, equity: '1000.5', wallet: '1000.5', currency: 'USDT', source: 'derived', reason: 'timer' },
      ],
    },
    'ui',
  )
  ledger.action(
    {
      type: 'reconcile.add',
      account: id,
      runs: [
        {
          from: T0,
          to: T0 + 1000,
          layer: 'trades',
          status: 'diff',
          counts: { ours: 2, theirs: 1, matched: 1 },
          diffs: [{ kind: 'missing', ourId: 't2', theirId: null, field: null, ours: null, theirs: null }],
          at: T0 + 2000,
          endpoint: '/api/v5/trade/fills',
        },
      ],
    },
    'ui',
  )
  ledger.action({ type: 'trade.add', account: id, trades: [trade(3, 'buy', '1', '102')] as TradeInput[] }, 'agent')
  const undone = ledger.action(
    { type: 'trade.add', account: id, trades: [trade(4, 'buy', '1', '103')] as TradeInput[] },
    'ui',
  ) as { batchId?: string }
  if (undone.batchId) ledger.action({ type: 'batch.undo', batch: undone.batchId }, 'ui')
  await ledger.flush()
  return id
}

/** 派生结果里带记录的 rev，导入时重新盖，比较时去掉。 */
const noRev = (value: unknown): unknown[] | Record<string, unknown[]> =>
  JSON.parse(JSON.stringify(value), (key, v) => (key === 'rev' ? 0 : v))

const keyOf = (row: { id?: string; ref?: string }) => row.id ?? row.ref ?? ''

/** 导出的记录，去掉导入时重新盖的 rev，按 id 排序，方便逐条比。 */
async function snapshot(ledger: Ledger): Promise<LedgerRecords> {
  const out = await ledger.exportAll()
  if (!out.ok) throw new Error(messageText(out.message))
  const parsed = parseBackup(out.json)
  if (!parsed.ok) throw new Error(messageText(parsed.message))
  const records = parsed.records as unknown as Record<string, Array<{ id?: string; ref?: string; rev?: number }>>
  for (const kind of RECORD_KINDS)
    records[kind] = records[kind].map((row) => ({ ...row, rev: 0 })).sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
  return records as unknown as LedgerRecords
}

const ports: Array<[string, () => Promise<LedgerPort>]> = [
  ['内存', () => Promise.resolve(createMemoryPort())],
  ['IndexedDB', () => openIdbPort()],
]

describe.each(ports)('整库导出导入（%s）', (_name, openPort) => {
  it('导出、清空、导入：前后逐条一致，仓位与配对也一样；别的标签页重开也读得到', async () => {
    const port = await openPort()
    const ledger = await make(port)
    const id = await populate(ledger)
    const before = await snapshot(ledger)
    for (const kind of RECORD_KINDS) expect(before[kind].length, kind).toBeGreaterThan(0)
    const derivedBefore = noRev({
      positions: ledger.query({ kind: 'positions', account: id }),
      matches: ledger.query({ kind: 'matches', account: id }),
      pending: ledger.query({ kind: 'trades', account: id, pending: true }),
    })
    const exported = await ledger.exportAll()
    if (!exported.ok) throw new Error(messageText(exported.message))

    expect(await ledger.reset()).toMatchObject({ ok: true })
    for (const kind of RECORD_KINDS) expect(ledger.query({ kind } as never), kind).toHaveLength(0)
    expect(await ledger.importAll(exported.json)).toMatchObject({ ok: true })

    expect(await snapshot(ledger)).toEqual(before)
    expect(
      noRev({
        positions: ledger.query({ kind: 'positions', account: id }),
        matches: ledger.query({ kind: 'matches', account: id }),
        pending: ledger.query({ kind: 'trades', account: id, pending: true }),
      }),
    ).toEqual(derivedBefore)
    expect((derivedBefore as unknown as Record<string, unknown[]>).matches.length).toBeGreaterThan(0)

    // 落盘了：重开一个台账读同一个库，内容还在
    await ledger.flush()
    if (_name === 'IndexedDB') {
      const reopened = await make(await openPort())
      expect(await snapshot(reopened)).toEqual(before)
    }
  })

  it('重置：有数据而没导出过就拒绝；导出过、或明确放弃才清；导出后又改了就再要求导出', async () => {
    const ledger = await make(await openPort())
    await populate(ledger)
    expect(await ledger.reset()).toMatchObject({ ok: false, message: messageContaining('导出') })
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(1)

    await ledger.exportAll()
    ledger.action({ type: 'account.create', name: '另一个', currency: 'USDT' }, 'ui')
    expect(ledger.store.state.exported).toBe(false)
    expect(await ledger.reset()).toMatchObject({ ok: false })

    expect(await ledger.reset({ discard: true })).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(0)
    // 空台账随时能重置
    expect(await ledger.reset()).toMatchObject({ ok: true })
  })

  it('导入只进空台账；不是备份、版本不对、结构坏了都拒绝，台账原样', async () => {
    const source = await make(await openPort())
    await populate(source)
    const out = await source.exportAll()
    if (!out.ok) throw new Error(messageText(out.message))

    // 源和目标共用同一个 IndexedDB 名字，目标用独立的内存口
    const target = await make(createMemoryPort())
    expect(await target.importAll('不是 json')).toMatchObject({ ok: false })
    expect(await target.importAll('{"kind":"别的"}')).toMatchObject({ ok: false })
    const wrongVersion = JSON.stringify({ ...JSON.parse(out.json), version: LEDGER_FORMAT + 1 })
    expect(await target.importAll(wrongVersion)).toMatchObject({ ok: false, message: messageContaining('版本') })
    const broken = JSON.parse(out.json)
    broken.records.trades[0].accountId = 'nope'
    expect(await target.importAll(JSON.stringify(broken))).toMatchObject({ ok: false })
    expect(target.query({ kind: 'accounts' })).toHaveLength(0)

    expect(await target.importAll(out.json)).toMatchObject({ ok: true })
    expect(await target.importAll(out.json)).toMatchObject({
      ok: false,
      message: messageContaining('已经有记录'),
    })
  })
})

describe('台账锁住时', () => {
  it('能导出库里原样的记录（版本写库里的）；不能导入；重置要先导出；导出的旧版本文件新代码不收', async () => {
    const port = await openIdbPort()
    const first = await make(port)
    await populate(first)
    const expected = await snapshot(first)
    port.close()
    const db = await openDB('katana.console.ledger', 4)
    await db.put('meta', { key: 'format', value: LEDGER_FORMAT + 1 })
    db.close()

    const locked = await make(await openIdbPort())
    expect(locked.store.state).toMatchObject({ status: 'locked', formatFound: LEDGER_FORMAT + 1 })
    expect(await locked.importAll('{}')).toMatchObject({ ok: false })
    expect(await locked.reset()).toMatchObject({ ok: false })

    const out = await locked.exportAll()
    if (!out.ok) throw new Error(messageText(out.message))
    expect(out.version).toBe(LEDGER_FORMAT + 1)
    const file = JSON.parse(out.json)
    expect(file.version).toBe(LEDGER_FORMAT + 1)
    expect(file.counts.trades).toBe(expected.trades.length)
    for (const kind of RECORD_KINDS)
      expect(file.records[kind].map((row: { id?: string; ref?: string }) => keyOf(row)).sort(), kind).toEqual(
        expected[kind].map(keyOf),
      )
    expect(parseBackup(out.json)).toMatchObject({ ok: false })
    expect(locked.store.state.exported).toBe(true)

    // 导出过了，人才能重置；之后台账可写，库里是空的
    expect(await locked.reset()).toMatchObject({ ok: true })
    expect(locked.store.state.status).toBe('ready')
    expect(locked.action({ type: 'account.create', name: 'y', currency: 'USDT' }, 'ui').ok).toBe(true)
  })
})

describe('对账备份与动作校验一致', () => {
  it.each([
    ['ok 不能带差异', { status: 'ok' }],
    ['diff 不能没有差异', { diffs: [] }],
    ['counts 不能缺字段', { counts: {} }],
    ['counts 不能为负', { counts: { ours: -1, theirs: 1, matched: 0 } }],
    ['matched 不能超过任何一边', { counts: { ours: 1, theirs: 2, matched: 2 } }],
  ])('对账备份拒绝：%s，空台账不落入任何记录', async (_label, patch) => {
    const source = await make(createMemoryPort())
    const account = await populate(source)
    const out = await source.exportAll()
    if (!out.ok) throw new Error(messageText(out.message))
    const doc = JSON.parse(out.json)
    Object.assign(doc.records.reconcileRuns[0], patch)
    expect(source.action({ type: 'reconcile.add', account, runs: [doc.records.reconcileRuns[0]] }, 'ui').ok).toBe(false)
    const target = await make(createMemoryPort())
    expect(await target.importAll(JSON.stringify(doc))).toMatchObject({ ok: false })
    await target.flush()
    for (const kind of RECORD_KINDS) expect(target.query({ kind } as never), kind).toHaveLength(0)
    expect(parseBackup(JSON.stringify(doc))).toMatchObject({ ok: false })
  })
})
