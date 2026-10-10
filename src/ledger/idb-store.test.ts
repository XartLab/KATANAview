import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vite-plus/test'
import type { TradeInput } from './actions'
import { openIdbPort } from './idb-store'
import { createLedger } from './ledger-store'
import { BTC_PERP, T0, trade } from './test-data'
import { LEDGER_FORMAT } from './types'

// 每个用例一个全新的 IndexedDB（fake-indexeddb 是内存实现，测试里没有真浏览器的持久化）
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

let counter = 0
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

  it('去重键在库里是唯一索引：同一账户同一键写两次会被库拒绝', async () => {
    const port = await openIdbPort()
    const base = {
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
      dedupeKey: 'k',
      rev: 0,
      deletedAt: null,
    } as const
    await port.commit({ trades: [{ ...base, id: 't1' }] })
    await expect(port.commit({ trades: [{ ...base, id: 't2' }] })).rejects.toThrow()
    // 墓碑的去重键是 null，不占索引
    await port.commit({ trades: [{ ...base, id: 't1', deletedAt: 5, dedupeKey: null }] })
    await port.commit({ trades: [{ ...base, id: 't3' }] })
    port.close()
  })

  it('一次提交在一个事务里：中途失败，前面的也不落', async () => {
    const port = await openIdbPort()
    const base = {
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
      rev: 0,
      deletedAt: null,
    } as const
    await expect(
      port.commit({
        trades: [
          { ...base, id: 't1', dedupeKey: 'a' },
          { ...base, id: 't2', dedupeKey: 'a' },
        ],
      }),
    ).rejects.toThrow()
    expect((await port.load()).records.trades).toHaveLength(0)
    port.close()
  })

  it('墓碑：读增量能看到删除；加载只给活的', async () => {
    const port = await openIdbPort()
    const account = {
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
    } as const
    const { lastRev } = await port.commit({ accounts: [{ ...account }] })
    await port.commit({ accounts: [{ ...account, deletedAt: 9 }] })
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
    const db = await openDB('katana.console.ledger', 1)
    await db.put('meta', { key: 'format', value: LEDGER_FORMAT + 1 })
    db.close()
    const ledger = open()
    await ledger.ready
    expect(ledger.store.state).toMatchObject({ status: 'locked', formatFound: LEDGER_FORMAT + 1 })
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(0)
    expect(ledger.action({ type: 'account.create', name: 'y', currency: 'USDT' }, 'ui')).toMatchObject({
      ok: false,
      message: expect.stringContaining('只读'),
    })
    // 库里的记录没被动
    const check = await openDB('katana.console.ledger', 1)
    expect(await check.count('accounts')).toBe(1)
    check.close()
    await ledger.reset()
    expect(ledger.store.state.status).toBe('ready')
    expect(ledger.action({ type: 'account.create', name: 'y', currency: 'USDT' }, 'ui').ok).toBe(true)
  })

  it('库的版本比这份代码新：打不开的错误由台账当作不可用处理', async () => {
    const db = await openDB('katana.console.ledger', 2)
    db.close()
    const ledger = open()
    await ledger.ready
    expect(ledger.store.state.status).toBe('unavailable')
  })
})
