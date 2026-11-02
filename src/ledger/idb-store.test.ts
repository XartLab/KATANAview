// SPDX-License-Identifier: AGPL-3.0-only
import { messageContaining } from '@katanaview/ledger/testing'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import { type TradeInput, createLedger, LEDGER_FORMAT, messageText, type Account, type Trade } from '@katanaview/ledger'
import { openIdbPort } from './idb-store'
import { BTC_PERP, T0, trade } from '@katanaview/ledger/testing'

// 每个用例一个全新的 IndexedDB（fake-indexeddb 是内存实现，测试里没有真浏览器的持久化）
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

let counter = 0
const row = (id: string, extra: Partial<Trade> = {}): Trade => ({
  id,
  accountId: 'a',
  instrument: 'X',
  kind: 'fill',
  side: 'buy',
  qty: '1',
  price: '1',
  time: 1,
  seq: 1,
  execId: null,
  orderId: null,
  fees: [],
  liquidity: null,
  positionSide: null,
  effectHint: null,
  note: '',
  playbookId: null,
  batchId: 'b',
  origin: 'ui',
  dedupeKey: null,
  rev: 0,
  deletedAt: null,
  ...extra,
})
const account = (extra: Partial<Account> = {}): Account => ({
  id: 'a1',
  name: 'x',
  source: 'manual',
  currency: 'USDT',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 1,
  rev: 0,
  deletedAt: null,
  ...extra,
})
const open = () => createLedger({ open: openIdbPort, now: () => T0 + 24 * 3600_000, newId: () => String(++counter) })

describe('IndexedDB 存储', () => {
  it('写进去、关掉重开，记录、rev 和派生都还在', async () => {
    const first = open()
    await first.ready
    const id = (first.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
    first.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    first.action(
      {
        type: 'trade.add',
        account: id,
        trades: [trade(1, 'buy', '2', '100'), trade(2, 'sell', '2', '101')] as TradeInput[],
      },
      'ui',
    )
    await first.flush()
    first.close()
    const second = open()
    await second.ready
    expect(second.store.state.status).toBe('ready')
    expect(second.query({ kind: 'trades', account: id })).toHaveLength(2)
    expect(second.query({ kind: 'matches', account: id })).toMatchObject([{ pnl: '2' }])
    expect(second.snapshot().rev).toBeGreaterThan(0)
  })

  it('撤销一次导入后同一份文件可以再导，落盘不被唯一索引拦住', async () => {
    const ledger = open()
    await ledger.ready
    const id = (
      ledger.action({ type: 'account.create', name: '导入', currency: 'USDT', source: 'import' }, 'ui') as {
        id: string
      }
    ).id
    ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    const file = { name: 'a.csv', rows: 1, profile: 'katana', timeZone: 'UTC' }
    const rows = [trade(1, 'buy', '1', '100', { execId: 'e1' })] as TradeInput[]
    const first = ledger.action({ type: 'import.commit', account: id, rows, file }, 'import')
    await ledger.flush()
    ledger.action({ type: 'batch.undo', batch: first.batchId! }, 'ui')
    expect(ledger.action({ type: 'import.commit', account: id, rows, file }, 'import')).toMatchObject({ added: 1 })
    await ledger.flush()
    expect(ledger.store.state.status).toBe('ready')
    ledger.close()
    const reopened = open()
    await reopened.ready
    expect(reopened.query({ kind: 'trades', account: id })).toHaveLength(1)
  })

  it('去重键在库里是唯一索引：同一账户同一键写两次会被库拒绝', async () => {
    const port = await openIdbPort()
    await port.commit({ trades: [row('t1', { dedupeKey: 'k' })] })
    await expect(port.commit({ trades: [row('t2', { dedupeKey: 'k' })] })).rejects.toThrow()
    // 墓碑的去重键是 null，不占索引
    await port.commit({ trades: [row('t1', { deletedAt: 5 })] })
    await port.commit({ trades: [row('t3', { dedupeKey: 'k' })] })
    port.close()
  })

  it('一次提交在一个事务里：中途失败，前面的也不落', async () => {
    const port = await openIdbPort()
    await expect(
      port.commit({ trades: [row('t1', { dedupeKey: 'a' }), row('t2', { dedupeKey: 'a' })] }),
    ).rejects.toThrow()
    expect((await port.load()).records.trades).toHaveLength(0)
    port.close()
  })

  it('墓碑：读增量能看到删除；加载只给活的', async () => {
    const port = await openIdbPort()
    const { lastRev } = await port.commit({ accounts: [account()] })
    await port.commit({ accounts: [account({ deletedAt: 9 })] })
    expect((await port.since(lastRev)).changes.accounts).toMatchObject([{ id: 'a1', deletedAt: 9 }])
    expect((await port.load()).records.accounts).toHaveLength(0)
    port.close()
  })

  it('格式版本对不上：不清库、不读记录、台账只读；重置后才能写', async () => {
    const port = await openIdbPort()
    await port.commit({
      accounts: [
        {
          id: 'a1',
          name: 'x',
          source: 'manual',
          currency: 'USDT',
          positionMode: 'netting',
          costMethod: 'fifo',
          external: null,
          archivedAt: null,
          createdAt: 1,
          rev: 0,
          deletedAt: null,
        },
      ],
    })
    port.close()
    const db = await openDB('katana.console.ledger', 4)
    await db.put('meta', { key: 'format', value: LEDGER_FORMAT + 1 })
    db.close()
    const ledger = open()
    await ledger.ready
    expect(ledger.store.state).toMatchObject({ status: 'locked', formatFound: LEDGER_FORMAT + 1 })
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(0)
    expect(ledger.action({ type: 'account.create', name: 'y', currency: 'USDT' }, 'ui')).toMatchObject({
      ok: false,
      message: messageContaining('只读'),
    })
    // 库里的记录没被动
    const check = await openDB('katana.console.ledger', 4)
    expect(await check.count('accounts')).toBe(1)
    check.close()
    // 没导出过就不让清（不静默清库）；先导出再清
    expect(await ledger.reset()).toMatchObject({ ok: false, message: messageContaining('导出') })
    expect(await openDB('katana.console.ledger', 4).then((d) => d.count('accounts'))).toBe(1)
    expect((await ledger.exportAll()).ok).toBe(true)
    expect(await ledger.reset()).toMatchObject({ ok: true })
    expect(ledger.store.state.status).toBe('ready')
    expect(ledger.action({ type: 'account.create', name: 'y', currency: 'USDT' }, 'ui').ok).toBe(true)
  })

  it('1 版的库（没有 playbooks 仓库）：升级只补建缺的仓库，已有记录原样在，格式版本不对所以台账只读', async () => {
    // 手工造一个 1 版的库：除 playbooks 外的仓库，格式记 1
    const old = await openDB('katana.console.ledger', 1, {
      upgrade(db) {
        for (const kind of ['accounts', 'instruments', 'trades', 'orders', 'cashflows', 'batches']) {
          const store = db.createObjectStore(kind, { keyPath: kind === 'instruments' ? 'ref' : 'id' })
          store.createIndex('rev', 'rev')
          if (kind === 'trades') store.createIndex('dedupe', ['accountId', 'dedupeKey'], { unique: true })
        }
        db.createObjectStore('meta', { keyPath: 'key' })
      },
    })
    await old.put('accounts', account({ rev: 1 }))
    await old.put('meta', { key: 'format', value: 1 })
    await old.put('meta', { key: 'rev', value: 1 })
    old.close()
    const ledger = open()
    await ledger.ready
    expect(ledger.store.state).toMatchObject({ status: 'locked', formatFound: 1 })
    const check = await openDB('katana.console.ledger', 4)
    expect([...check.objectStoreNames].includes('playbooks')).toBe(true)
    expect([...check.objectStoreNames].includes('tags')).toBe(true)
    expect(await check.count('accounts')).toBe(1)
    check.close()
    // 导出得到库里原样的记录，playbooks 是空的
    const exported = await ledger.exportAll()
    expect(exported).toMatchObject({ ok: true, version: 1, counts: { accounts: 1, playbooks: 0 } })
  })

  it('2 版的库（现行格式的上一版，没有 tags、tripReviews 仓库）：升级只补建缺的仓库，已有记录原样在，台账只读，导出带旧版本，重置后现行格式可写（#390）', async () => {
    const old = await openDB('katana.console.ledger', 2, {
      upgrade(db) {
        for (const kind of ['accounts', 'instruments', 'trades', 'orders', 'cashflows', 'batches', 'playbooks']) {
          const store = db.createObjectStore(kind, { keyPath: kind === 'instruments' ? 'ref' : 'id' })
          store.createIndex('rev', 'rev')
          if (kind === 'trades') store.createIndex('dedupe', ['accountId', 'dedupeKey'], { unique: true })
        }
        db.createObjectStore('meta', { keyPath: 'key' })
      },
    })
    await old.put('accounts', account({ rev: 1 }))
    await old.put('playbooks', {
      id: 'p1',
      name: '突破',
      icon: '',
      description: '',
      createdAt: 1,
      rev: 2,
      deletedAt: null,
    })
    await old.put('meta', { key: 'format', value: 2 })
    await old.put('meta', { key: 'rev', value: 2 })
    old.close()

    const ledger = open()
    await ledger.ready
    expect(LEDGER_FORMAT).toBeGreaterThan(2)
    expect(ledger.store.state).toMatchObject({ status: 'locked', formatFound: 2 })
    // 只读：任何写入（含新的标签、复盘动作）都拒绝
    expect(ledger.action({ type: 'tag.create', name: '追高' }, 'ui')).toMatchObject({
      ok: false,
      message: messageContaining('只读'),
    })
    const check = await openDB('katana.console.ledger', 4)
    expect([...check.objectStoreNames].includes('tags')).toBe(true)
    expect([...check.objectStoreNames].includes('tripReviews')).toBe(true)
    expect(await check.count('accounts')).toBe(1)
    expect(await check.count('playbooks')).toBe(1)
    check.close()

    // 导出得到库里原样的记录，版本写 2；新代码不收这份文件（不迁移）
    const exported = await ledger.exportAll()
    expect(exported).toMatchObject({
      ok: true,
      version: 2,
      counts: { accounts: 1, playbooks: 1, tags: 0, tripReviews: 0 },
    })
    if (!exported.ok) throw new Error(messageText(exported.message))
    // 导出过了，人才能重置；之后现行格式可写，旧文件仍然导不进来
    expect(await ledger.reset()).toMatchObject({ ok: true })
    expect(ledger.store.state.status).toBe('ready')
    expect(await ledger.importAll(exported.json)).toMatchObject({ ok: false, message: messageContaining('版本') })
    expect(ledger.action({ type: 'tag.create', name: '追高' }, 'ui').ok).toBe(true)
  })

  it('3 版的库（上一版格式，没有意图、策略版本、账户快照、对账记录四个仓库）：升级只补建缺的仓库，已有记录原样在，台账只读，给出明确提示，导出带旧版本，重置后现行格式可写（#429）', async () => {
    const old = await openDB('katana.console.ledger', 3, {
      upgrade(db) {
        for (const kind of [
          'accounts',
          'instruments',
          'trades',
          'orders',
          'cashflows',
          'batches',
          'playbooks',
          'tags',
          'tripReviews',
        ]) {
          const store = db.createObjectStore(kind, { keyPath: kind === 'instruments' ? 'ref' : 'id' })
          store.createIndex('rev', 'rev')
          if (kind === 'trades') store.createIndex('dedupe', ['accountId', 'dedupeKey'], { unique: true })
        }
        db.createObjectStore('meta', { keyPath: 'key' })
      },
    })
    await old.put('accounts', account({ rev: 1 }))
    await old.put('meta', { key: 'format', value: 3 })
    await old.put('meta', { key: 'rev', value: 1 })
    old.close()

    const ledger = open()
    await ledger.ready
    expect(LEDGER_FORMAT).toBe(4)
    expect(ledger.store.state).toMatchObject({ status: 'locked', formatFound: 3 })
    // 只读，并且提示写明是旧格式、该怎么办：新的四类记录的动作同样被拒
    const refused = ledger.action({ type: 'snapshot.add', account: 'a', snapshots: [] }, 'ui')
    expect(refused).toMatchObject({ ok: false, message: messageContaining('旧格式（3）') })
    expect(refused.ok === false && messageText(refused.message)).toContain('先用旧版导出')
    const check = await openDB('katana.console.ledger', 4)
    for (const kind of ['intents', 'strategyVersions', 'accountSnapshots', 'reconcileRuns'])
      expect([...check.objectStoreNames].includes(kind)).toBe(true)
    expect(await check.count('accounts')).toBe(1)
    check.close()

    const exported = await ledger.exportAll()
    expect(exported).toMatchObject({ ok: true, version: 3 })
    if (!exported.ok) throw new Error(messageText(exported.message))
    expect(await ledger.reset()).toMatchObject({ ok: true })
    expect(ledger.store.state.status).toBe('ready')
    expect(await ledger.importAll(exported.json)).toMatchObject({ ok: false, message: messageContaining('版本') })
  })

  it('库的版本比这份代码新：打不开的错误由台账当作不可用处理', async () => {
    const db = await openDB('katana.console.ledger', 5)
    db.close()
    const ledger = open()
    await ledger.ready
    expect(ledger.store.state.status).toBe('unavailable')
  })
})
