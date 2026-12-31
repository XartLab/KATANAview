// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { LedgerAction, TradeInput } from './actions.ts'
import { createLedger, MIRROR_OWNED_MESSAGE, type ChannelLike, type Ledger } from './ledger-store.ts'
import type { Changes } from './types.ts'
import { createMemoryPort, type LedgerPort } from './port.ts'
import { BTC_PERP, ETH_PERP, messageContaining, T0, trade, usdt } from './test-data.ts'

let counter = 0
const make = async (port: LedgerPort = createMemoryPort(), extra: Partial<Parameters<typeof createLedger>[0]> = {}) => {
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => T0 + 24 * 3600_000,
    newId: () => String(++counter),
    ...extra,
  })
  await ledger.ready
  return ledger
}

/** 一个手工账户 + 两个永续品种。 */
async function setup(extra: Partial<Parameters<typeof createLedger>[0]> = {}, port?: LedgerPort) {
  const ledger = await make(port, extra)
  const account = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui')
  expect(account.ok).toBe(true)
  const id = (account as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action({ type: 'instrument.upsert', spec: ETH_PERP }, 'ui')
  return { ledger, id }
}
const add = (ledger: Ledger, account: string, trades: unknown[], origin: 'ui' | 'agent' = 'ui') =>
  ledger.action({ type: 'trade.add', account, trades: trades as TradeInput[] }, origin)

describe('台账：账户与成交', () => {
  it('补录成交后能读到仓位、配对和账户汇总', async () => {
    const { ledger, id } = await setup()
    ledger.action(
      {
        type: 'cashflow.add',
        account: id,
        cashflows: [{ time: T0, kind: 'deposit', currency: 'USDT', amount: '1000' }],
      },
      'ui',
    )
    const result = add(ledger, id, [
      trade(1, 'buy', '2', '100', { fees: [usdt('0.4')] }),
      trade(2, 'sell', '2', '101.5', { fees: [usdt('0.6')] }),
    ])
    expect(result).toMatchObject({ ok: true, added: 2, skipped: 0 })
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(2)
    expect(ledger.query({ kind: 'matches', account: id })).toMatchObject([{ pnl: '3', ticks: '15', qty: '2' }])
    expect(ledger.query({ kind: 'positions', account: id })).toMatchObject([{ qty: '0' }])
    // 余额 = 入金 1000 + 已平 3 − 手续费 1
    expect(ledger.query({ kind: 'summary', account: id })).toEqual([
      {
        accountId: id,
        currency: 'USDT',
        balance: '1002',
        closedPnl: [{ currency: 'USDT', amount: '3' }],
        fees: [{ currency: 'USDT', amount: '1' }],
        cashflows: [{ currency: 'USDT', amount: '1000' }],
      },
    ])
  })

  it('资金费是资金流水，要写品种；不进配对', async () => {
    const { ledger, id } = await setup()
    const flow = (extra: Record<string, unknown>) =>
      ledger.action(
        {
          type: 'cashflow.add',
          account: id,
          cashflows: [{ time: T0, kind: 'funding', currency: 'USDT', amount: '-1.25', ...extra }],
        },
        'ui',
      )
    expect(flow({}).ok).toBe(false)
    expect(flow({ instrument: BTC_PERP.ref }).ok).toBe(true)
    add(ledger, id, [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '110')])
    expect(ledger.query({ kind: 'summary', account: id })).toMatchObject([{ balance: '8.75' }])
    expect(ledger.query({ kind: 'matches', account: id })).toMatchObject([{ pnl: '10' }])
  })

  it('校验：数量步长、最小价位、未来时间、没有规格的品种；整批要么全写要么全不写', async () => {
    const { ledger, id } = await setup()
    const bad = (extra: Record<string, unknown>) =>
      add(ledger, id, [trade(1, 'buy', '1', '100'), trade(2, 'buy', '1', '100', extra)])
    expect(bad({ qty: '0.0005' })).toMatchObject({ ok: false, message: messageContaining('数量步长') })
    expect(bad({ price: '100.05' })).toMatchObject({ ok: false, message: messageContaining('最小价位') })
    expect(bad({ time: T0 + 48 * 3600_000 })).toMatchObject({ ok: false, message: messageContaining('未来') })
    expect(bad({ instrument: 'XYZ.NOWHERE' })).toMatchObject({
      ok: false,
      message: messageContaining('instrument.upsert'),
    })
    expect(bad({ qty: 1 })).toMatchObject({ ok: false })
    expect(bad({ qty: '1e3' })).toMatchObject({ ok: false })
    expect(ledger.query({ kind: 'trades' })).toHaveLength(0)
  })

  it('对冲账户的成交要写 positionSide，多空两条腿各自配对', async () => {
    const { ledger } = await setup()
    const hedge = (
      ledger.action({ type: 'account.create', name: '对冲', currency: 'USDT', positionMode: 'hedge' }, 'ui') as {
        id: string
      }
    ).id
    expect(add(ledger, hedge, [trade(1, 'buy', '1', '100')]).ok).toBe(false)
    add(ledger, hedge, [
      trade(1, 'buy', '1', '100', { positionSide: 'long' }),
      trade(2, 'sell', '2', '100', { positionSide: 'short' }),
      trade(3, 'sell', '1', '110', { positionSide: 'long' }),
      trade(4, 'buy', '1', '90', { positionSide: 'short' }),
    ])
    const matches = ledger.query({ kind: 'matches', account: hedge }) as {
      direction: string
      pnl: string
      leg: string
    }[]
    expect(matches.map((m) => [m.leg, m.direction, m.pnl])).toEqual([
      ['long', 'long', '10'],
      ['short', 'short', '10'],
    ])
    expect(ledger.query({ kind: 'positions', account: hedge })).toMatchObject([
      { leg: 'long', qty: '0' },
      { leg: 'short', qty: '-1' },
    ])
  })

  it('来源与发起者：sim / replay / live 账户用户不能手写成交，只有适配器能；用户不能创建这些账户', async () => {
    const { ledger } = await setup()
    expect(ledger.action({ type: 'account.create', name: '实盘', currency: 'USDT', source: 'live' }, 'ui').ok).toBe(
      false,
    )
    const binance = ledger.claimAdapter('binance')
    // 适配器的写入口只能占一次，也不能绕过它直接传 adapter 来源
    expect(() => ledger.claimAdapter('binance')).toThrow('已经被占用')
    expect(
      ledger.action({ type: 'account.create', name: 'x', currency: 'USDT', source: 'live' }, 'adapter:binance').ok,
    ).toBe(false)
    const live = binance({
      type: 'account.create',
      name: '实盘',
      currency: 'USDT',
      source: 'live',
      external: { provider: 'binance', ref: 'main' },
    }) as { id: string }
    expect(live.id).toBeTruthy()
    expect(add(ledger, live.id, [trade(1, 'buy', '1', '100')])).toMatchObject({
      ok: false,
      message: messageContaining('适配器'),
    })
    expect(
      binance({ type: 'trade.add', account: live.id, trades: [trade(1, 'buy', '1', '100')] as TradeInput[] }).ok,
    ).toBe(true)
    // 实盘成交只读：用户不能改、不能删，但日志的备注可以写
    const t = ledger.query({ kind: 'trades', account: live.id })[0] as { id: string }
    expect(ledger.action({ type: 'trade.delete', ids: [t.id] }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'trade.annotate', id: t.id, note: '计划内' }, 'ui').ok).toBe(true)
    // 手工账户的 external 必须是 null
    expect(
      ledger.action(
        { type: 'account.create', name: 'x', currency: 'USDT', external: { provider: 'a', ref: 'b' } },
        'ui',
      ).ok,
    ).toBe(false)
  })

  it('交易所账户的余额快照（#1660）：只有适配器能写、形状不对的拒、读出来是 account.venue.balances', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const made = writer({
      type: 'account.create',
      name: 'OKX 1',
      currency: 'USDT',
      source: 'sim',
      external: { provider: 'venue', ref: 'x' },
    } as never) as { id: string }
    const item = { ccy: 'USDT', equity: '10000', cash: '9990', available: '9000', frozen: '1000', equityUsd: '10000' }
    const venue = (balances: unknown) => ({
      link: 'connected',
      linkAt: 1,
      baselined: true,
      hedge: false,
      mismatch: [],
      balances,
    })
    const update = (balances: unknown) =>
      ({ type: 'account.update', account: made.id, patch: { venue: venue(balances) } }) as never
    expect(ledger.action(update({ at: 5, equityUsd: '10000', items: [item] }), 'ui').ok).toBe(false)
    expect(writer(update({ at: 5, equityUsd: 'abc', items: [item] })).ok).toBe(false)
    expect(writer(update({ at: 5, equityUsd: '1', items: [{ ...item, available: 'x' }] })).ok).toBe(false)
    expect(writer(update({ at: 5, equityUsd: '1', items: [{ ...item, cash: 'x' }] })).ok).toBe(false)
    expect(writer(update({ at: -1, equityUsd: '1', items: [] })).ok).toBe(false)
    expect(writer(update({ at: 5, equityUsd: '10000.0', items: [item] })).ok).toBe(true)
    expect(ledger.query({ kind: 'accounts' })).toMatchObject([
      { venue: { balances: { at: 5, equityUsd: '10000', items: [item] } } },
    ])
    expect(writer(update(null)).ok).toBe(true)
  })

  it('回放账户的回放交易设置：只有适配器能给、能改进度；形状不对的拒；读出来是 account.replay', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const replay = {
      instrument: BTC_PERP.ref,
      start: T0,
      cash: '1000',
      commissionRate: '0.0004',
      commissionPerUnit: '0',
      slippageTicks: 0,
      limitTouchFills: false,
      lastTime: T0,
      endedAt: null,
    }
    const create = (origin: 'ui' | 'writer', extra: Record<string, unknown> = {}) =>
      (origin === 'ui' ? (a: LedgerAction) => ledger.action(a, 'ui') : writer)({
        type: 'account.create',
        name: '回放',
        currency: 'USDT',
        source: 'replay',
        external: { provider: 'venue', ref: 'x' },
        replay,
        ...extra,
      } as never)
    expect(create('ui').ok).toBe(false)
    expect(create('writer', { replay: { ...replay, commissionRate: 'abc' } }).ok).toBe(false)
    expect(create('writer', { replay: { ...replay, slippageTicks: 1.5 } }).ok).toBe(false)
    const made = create('writer') as { id: string }
    expect(ledger.query({ kind: 'accounts' })).toMatchObject([
      { id: made.id, replay: { instrument: BTC_PERP.ref, cash: '1000' } },
    ])

    // 进度与重新绑定只由适配器改，用户改不了
    const update = (patch: Record<string, unknown>) => ({ type: 'account.update', account: made.id, patch }) as never
    expect(ledger.action(update({ replay: { lastTime: T0 + 5 } }), 'ui').ok).toBe(false)
    expect(ledger.action(update({ external: { provider: 'venue', ref: 'y' } }), 'ui').ok).toBe(false)
    expect(writer(update({ replay: { lastTime: T0 + 5 } })).ok).toBe(true)
    expect(writer(update({ replay: { endedAt: T0 + 9 } })).ok).toBe(true)
    expect(writer(update({ external: { provider: 'venue', ref: 'y' } })).ok).toBe(true)
    expect(ledger.query({ kind: 'accounts' })).toMatchObject([
      { replay: { lastTime: T0 + 5, endedAt: T0 + 9 }, external: { ref: 'y' } },
    ])
    // 手工账户没有回放交易的设置
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
    expect(
      writer({ type: 'account.update', account: manual.id, patch: { replay: { lastTime: T0 } } } as never).ok,
    ).toBe(false)
    expect(
      (ledger.query({ kind: 'accounts' }) as { id: string; replay?: unknown }[]).find((a) => a.id === manual.id)
        ?.replay,
    ).toBeUndefined()
  })

  it('委托只记终态，挂单只由适配器写', async () => {
    const { ledger, id } = await setup()
    const order = (state: string) => ({
      instrument: BTC_PERP.ref,
      side: 'buy',
      type: 'limit',
      qty: '1',
      price: '100',
      state,
      createdAt: T0,
    })
    expect(ledger.action({ type: 'order.add', account: id, orders: [order('working')] as never }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'order.add', account: id, orders: [order('canceled')] as never }, 'ui').ok).toBe(true)
  })

  it('order.update 只由适配器写，已结束的委托不能再改；order.add 返回新委托的 id', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const account = writer({
      type: 'account.create',
      name: '回放',
      currency: 'USDT',
      source: 'replay',
      external: { provider: 'venue', ref: 'x' },
    }) as { id: string }
    writer({ type: 'instrument.upsert', spec: BTC_PERP })
    const added = writer({
      type: 'order.add',
      account: account.id,
      orders: [
        {
          instrument: BTC_PERP.ref,
          side: 'buy',
          type: 'limit',
          qty: '2',
          price: '100',
          state: 'working',
          createdAt: T0,
        },
        {
          instrument: BTC_PERP.ref,
          side: 'sell',
          type: 'limit',
          qty: '1',
          price: '110',
          state: 'working',
          createdAt: T0,
        },
      ] as never,
    })
    expect(added.ids).toHaveLength(2)
    const [first] = added.ids!
    expect(
      ledger.action({ type: 'order.update', updates: [{ id: first, patch: { state: 'partial' } }] }, 'ui').ok,
    ).toBe(false)
    expect(
      writer({
        type: 'order.update',
        updates: [{ id: first, patch: { state: 'partial', filledQty: '1', avgPrice: '100' } }],
      }).ok,
    ).toBe(true)
    expect(ledger.query({ kind: 'orders', account: account.id })[0]).toMatchObject({
      state: 'partial',
      filledQty: '1',
      avgPrice: '100',
    })
    // 已成交量不能超过委托量
    expect(writer({ type: 'order.update', updates: [{ id: first, patch: { filledQty: '3' } }] }).ok).toBe(false)
    expect(
      writer({
        type: 'order.update',
        updates: [{ id: first, patch: { state: 'filled', filledQty: '2', endedAt: T0 + 1 } }],
      }).ok,
    ).toBe(true)
    // 结束了就不能再改
    expect(writer({ type: 'order.update', updates: [{ id: first, patch: { state: 'canceled' } }] }).ok).toBe(false)
  })

  it('改订单时自己记过程：发出、确认、改单、部分成交、撤销；父单只能挂一次（#1992）', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const account = writer({
      type: 'account.create',
      name: '回放',
      currency: 'USDT',
      source: 'replay',
      external: { provider: 'venue', ref: 'x' },
    }) as { id: string }
    writer({ type: 'instrument.upsert', spec: BTC_PERP })
    const added = writer({
      type: 'order.add',
      account: account.id,
      orders: [1, 2].map(() => ({
        instrument: BTC_PERP.ref,
        side: 'buy',
        type: 'limit',
        qty: '2',
        price: '100',
        state: 'working',
        createdAt: T0,
      })) as never,
    })
    const [parent, child] = added.ids!
    const update = (patch: object, id = parent) => writer({ type: 'order.update', updates: [{ id, patch }] } as never)
    expect(update({ exchangeOrderId: 'x77' }).ok).toBe(true)
    expect(update({ price: '101' }).ok).toBe(true)
    expect(update({ state: 'partial', filledQty: '1', avgPrice: '101' }).ok).toBe(true)
    expect(update({ state: 'canceled', endedAt: T0 + 5, comment: '用户撤单' }).ok).toBe(true)
    const [row] = (ledger.query({ kind: 'orders', account: account.id }) as { id: string }[]).filter(
      (item) => item.id === parent,
    ) as unknown as {
      events: { kind: string; note: string; time: number }[]
    }[]
    expect(row.events.map((event) => event.kind)).toEqual(['sent', 'ack', 'amended', 'partial', 'canceled'])
    expect(row.events[2].note).toBe('price 100 → 101')
    expect(row.events[4]).toMatchObject({ time: T0 + 5, note: '用户撤单' })
    // 括号单的归属记号不是交易所确认
    update({ exchangeOrderId: `bracket:${parent}`, parentId: parent }, child)
    expect(update({ parentId: 'o-other' }, child).ok).toBe(false)
    expect(
      (ledger.query({ kind: 'orders', account: account.id }) as { id: string }[]).find((item) => item.id === child),
    ).toMatchObject({
      parentId: parent,
    })
  })

  it('改持仓模式、删账户、改记账方法的规矩', async () => {
    const { ledger, id } = await setup()
    add(ledger, id, [trade(1, 'buy', '1', '100')])
    expect(ledger.action({ type: 'account.update', account: id, patch: { positionMode: 'hedge' } }, 'ui').ok).toBe(
      false,
    )
    expect(ledger.action({ type: 'account.delete', account: id }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'account.delete', account: id }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'account.delete', account: id, withRecords: true }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(0)
    expect(ledger.query({ kind: 'trades' })).toHaveLength(0)
  })
})

describe('台账：待确认批次（Agent 补录）', () => {
  it('Agent 的补录进待确认批次，接受前不进仓位与统计；接受后才算', async () => {
    const { ledger, id } = await setup()
    const result = add(ledger, id, [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '110')], 'agent')
    expect(result).toMatchObject({ ok: true, added: 2, message: messageContaining('待确认') })
    const batchId = result.batchId!
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(0)
    expect(ledger.query({ kind: 'trades', account: id, pending: true })).toHaveLength(2)
    expect(ledger.query({ kind: 'matches', account: id })).toHaveLength(0)
    expect(ledger.action({ type: 'batch.accept', batch: batchId }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'batch.accept', batch: batchId }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'matches', account: id })).toMatchObject([{ pnl: '10' }])
    expect(ledger.query({ kind: 'trades', account: id, pending: true })).toHaveLength(0)
  })

  it('拒绝待确认批次：记录去掉，同一批以后还能再补', async () => {
    const { ledger, id } = await setup()
    const rows = [trade(1, 'buy', '1', '100', { execId: 'e1' })]
    const first = add(ledger, id, rows, 'agent')
    expect(add(ledger, id, rows, 'agent')).toMatchObject({ added: 0, skipped: 1 })
    expect(ledger.action({ type: 'batch.reject', batch: first.batchId! }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'trades', account: id, pending: true })).toHaveLength(0)
    expect(add(ledger, id, rows, 'agent')).toMatchObject({ added: 1 })
  })

  it('Agent 只能补录：不能改、删已有记录，不能改记账方法', async () => {
    const { ledger, id } = await setup()
    add(ledger, id, [trade(1, 'buy', '1', '100')])
    const t = ledger.query({ kind: 'trades', account: id })[0] as { id: string }
    expect(ledger.action({ type: 'trade.delete', ids: [t.id] }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'trade.update', id: t.id, patch: { price: '101' } }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'account.update', account: id, patch: { costMethod: 'average' } }, 'agent').ok).toBe(
      false,
    )
    expect(ledger.action({ type: 'instrument.upsert', spec: { ...BTC_PERP, contractSize: '10' } }, 'agent').ok).toBe(
      false,
    )
    expect(ledger.action({ type: 'trade.annotate', id: t.id, note: '复盘' }, 'agent').ok).toBe(true)
  })
})

describe('台账：重复导入与撤销', () => {
  const file = { name: 'perp.csv', rows: 3, profile: 'katana', timeZone: 'UTC' }
  const importAccount = async () => {
    const { ledger } = await setup()
    const id = (
      ledger.action({ type: 'account.create', name: '导入', currency: 'USDT', source: 'import' }, 'ui') as {
        id: string
      }
    ).id
    return { ledger, id }
  }
  const commit = (ledger: Ledger, id: string, rows: unknown[]) =>
    ledger.action({ type: 'import.commit', account: id, rows: rows as TradeInput[], file }, 'import')

  it('同一份文件再导入：有成交号的和没有的都按键对上，全部跳过', async () => {
    const { ledger, id } = await importAccount()
    const rows = [
      trade(1, 'buy', '1', '100', { execId: 'e1' }),
      trade(2, 'sell', '1', '101'),
      trade(3, 'sell', '0.5', '102'),
    ]
    expect(commit(ledger, id, rows)).toMatchObject({ ok: true, added: 3, skipped: 0 })
    expect(commit(ledger, id, rows)).toMatchObject({ ok: true, added: 0, skipped: 3 })
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(3)
  })

  it('一个文件里两笔一模一样的成交（没有成交号）仍是两笔，再导入一遍仍是两笔', async () => {
    const { ledger, id } = await importAccount()
    const rows = [trade(1, 'buy', '1', '100'), trade(1, 'buy', '1', '100')]
    expect(commit(ledger, id, rows)).toMatchObject({ added: 2 })
    expect(commit(ledger, id, rows)).toMatchObject({ added: 0, skipped: 2 })
    // 有成交号的重复行才是重复
    const dup = [trade(5, 'buy', '1', '100', { execId: 'x' }), trade(5, 'buy', '1', '100', { execId: 'x' })]
    expect(commit(ledger, id, dup)).toMatchObject({ added: 1, skipped: 1 })
  })

  it('同一成交号但价格不同是冲突：不写入，也不覆盖', async () => {
    const { ledger, id } = await importAccount()
    commit(ledger, id, [trade(1, 'buy', '1', '100', { execId: 'e1' })])
    const result = commit(ledger, id, [trade(1, 'buy', '1', '100.5', { execId: 'e1' })])
    expect(result).toMatchObject({ added: 0, conflicts: 1 })
    expect(ledger.query({ kind: 'trades', account: id })).toMatchObject([{ price: '100' }])
  })

  it('撤销一次导入：记录去掉，同样的文件以后可以再导', async () => {
    const { ledger, id } = await importAccount()
    const rows = [trade(1, 'buy', '1', '100', { execId: 'e1' }), trade(2, 'sell', '1', '110', { execId: 'e2' })]
    const first = commit(ledger, id, rows)
    expect(ledger.query({ kind: 'matches', account: id })).toHaveLength(1)
    expect(ledger.action({ type: 'batch.undo', batch: first.batchId! }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(0)
    expect(ledger.query({ kind: 'matches', account: id })).toHaveLength(0)
    expect(commit(ledger, id, rows)).toMatchObject({ added: 2 })
  })

  it('导入只进「导入」来源的账户，导入里带的品种规格只补不覆盖', async () => {
    const { ledger, id } = await setup()
    expect(commit(ledger, id, [trade(1, 'buy', '1', '100')]).ok).toBe(false)
    const target = (
      ledger.action({ type: 'account.create', name: '导入', currency: 'USDT', source: 'import' }, 'ui') as {
        id: string
      }
    ).id
    const result = ledger.action(
      {
        type: 'import.commit',
        account: target,
        rows: [{ ...trade(1, 'buy', '1', '5'), instrument: 'SOLUSDT-PERP.BINANCE' }] as TradeInput[],
        file,
        instruments: [
          { ref: 'SOLUSDT-PERP.BINANCE', kind: 'linear', base: 'SOL', quote: 'USDT' },
          { ...BTC_PERP, contractSize: '99' },
        ],
      },
      'import',
    )
    expect(result.ok).toBe(true)
    const specs = ledger.query({ kind: 'instruments' }) as { ref: string; contractSize: string; tickSize: string }[]
    expect(specs.find((s) => s.ref === 'SOLUSDT-PERP.BINANCE')).toMatchObject({ tickSize: '0', contractSize: '1' })
    expect(specs.find((s) => s.ref === BTC_PERP.ref)?.contractSize).toBe('1')
  })
})

describe('台账：派生缓存', () => {
  it('补录一个品种的成交，只重算那个品种', async () => {
    const { ledger, id } = await setup()
    add(ledger, id, [trade(1, 'buy', '1', '100'), { ...trade(1, 'buy', '1', '50'), instrument: ETH_PERP.ref }])
    ledger.query({ kind: 'positions', account: id })
    const before = ledger.derive().stats.computed
    expect(before).toBe(2)
    ledger.query({ kind: 'positions', account: id })
    expect(ledger.derive().stats.computed).toBe(before)
    add(ledger, id, [trade(2, 'sell', '1', '110')])
    ledger.query({ kind: 'positions', account: id })
    expect(ledger.derive().stats.computed).toBe(before + 1)
    // 改记账方法：账户下所有品种都要重算
    ledger.action({ type: 'account.update', account: id, patch: { costMethod: 'average' } }, 'ui')
    ledger.query({ kind: 'positions', account: id })
    expect(ledger.derive().stats.computed).toBe(before + 3)
  })
})

describe('台账：存储状态', () => {
  it('存储打不开：只在本次会话里记，状态是 unavailable', async () => {
    const ledger = createLedger({
      open: () => Promise.reject(new Error('blocked')),
      now: () => T0,
      newId: () => String(++counter),
    })
    await ledger.ready
    expect(ledger.store.state.status).toBe('unavailable')
    expect(ledger.action({ type: 'account.create', name: 'x', currency: 'USDT' }, 'ui').ok).toBe(true)
  })

  it('落盘失败：改动留在内存，状态是 unsaved，并记日志', async () => {
    const port = createMemoryPort()
    const entries: { source: string; level: string; message: string }[] = []
    const record = (level: string) => (source: string, message: string) => void entries.push({ source, level, message })
    const log = { error: record('error'), warn: record('warn'), info: record('info') }
    const { ledger } = await setup({ log }, { ...port, commit: () => Promise.reject(new Error('quota')) })
    await vi.waitFor(() => expect(ledger.store.state.status).toBe('unsaved'))
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(1)
    expect(entries).toContainEqual(
      expect.objectContaining({ source: 'ledger', level: 'error', message: expect.stringContaining('落盘失败') }),
    )
  })

  it('加载没完成前不收动作', async () => {
    const ledger = createLedger({ open: () => new Promise(() => {}) })
    expect(ledger.action({ type: 'account.create', name: 'x', currency: 'USDT' }, 'ui')).toMatchObject({ ok: false })
  })

  it('多个标签页：A 写的，B 收到通知后按 rev 读增量并进来；B 的删除 A 也看得见', async () => {
    const port = createMemoryPort()
    const bus: ChannelLike[] = []
    const channel = (): ChannelLike => {
      const self: ChannelLike = {
        onmessage: null,
        postMessage: (message) => {
          for (const other of bus) if (other !== self) other.onmessage?.({ data: message })
        },
        close: () => {},
      }
      bus.push(self)
      return self
    }
    const a = await make(port, { channel })
    const b = await make(port, { channel })
    const id = (a.action({ type: 'account.create', name: '共享', currency: 'USDT' }, 'ui') as { id: string }).id
    a.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    add(a, id, [trade(1, 'buy', '1', '100', { execId: 'e1' })])
    await vi.waitFor(() => expect(b.query({ kind: 'trades', account: id })).toHaveLength(1))
    // B 在 A 的基础上也写（两边的 rev 交错）
    add(b, id, [trade(2, 'sell', '1', '110', { execId: 'e2' })])
    await vi.waitFor(() => expect(a.query({ kind: 'matches', account: id })).toHaveLength(1))
    const t = b.query({ kind: 'trades', account: id })[0] as { id: string }
    b.action({ type: 'trade.delete', ids: [t.id] }, 'ui')
    await vi.waitFor(() => expect(a.query({ kind: 'trades', account: id })).toHaveLength(1))
    // 同一成交号在 B 删掉以后，A 这边可以再补
    expect(add(a, id, [trade(1, 'buy', '1', '100', { execId: 'e1' })])).toMatchObject({ added: 1 })
  })
})

describe('台账：永续合约的保证金设置（决策记录 0026）', () => {
  it('按（账户，品种）记模式与杠杆；只有适配器能写，写在模拟、回放、实盘账户上；形状不对的拒；整条替换同一个品种', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const made = writer({ type: 'account.create', name: '模拟', currency: 'USDT', source: 'sim' }) as { id: string }
    const setting = { instrument: BTC_PERP.ref, mode: 'isolated', leverage: 10 }
    const update = (margin: unknown) => ({ type: 'account.update', account: made.id, patch: { margin } }) as never
    // 用户、Agent 写不了
    expect(ledger.action(update(setting), 'ui').ok).toBe(false)
    expect(ledger.action(update(setting), 'agent').ok).toBe(false)
    // 形状不对
    expect(writer(update({ ...setting, mode: 'both' })).ok).toBe(false)
    expect(writer(update({ ...setting, leverage: 0 })).ok).toBe(false)
    expect(writer(update({ ...setting, leverage: 2.5 })).ok).toBe(false)
    expect(writer(update({ ...setting, leverage: 1001 })).ok).toBe(false)
    expect(writer(update({ ...setting, instrument: '' })).ok).toBe(false)
    expect(ledger.query({ kind: 'accounts' })).toMatchObject([{ id: made.id }])
    expect((ledger.query({ kind: 'accounts' }) as { margin?: unknown }[])[0].margin ?? []).toEqual([])
    // 写进去；同一个品种整条替换，别的品种不动
    expect(writer(update(setting)).ok).toBe(true)
    expect(writer(update({ instrument: ETH_PERP.ref, mode: 'cross', leverage: 3 })).ok).toBe(true)
    expect(writer(update({ ...setting, leverage: 25 })).ok).toBe(true)
    expect((ledger.query({ kind: 'accounts' }) as { margin: unknown[] }[])[0].margin).toEqual([
      { instrument: ETH_PERP.ref, mode: 'cross', leverage: 3 },
      { instrument: BTC_PERP.ref, mode: 'isolated', leverage: 25 },
    ])
  })

  it('手工账户上也写不了（手工、导入账户没有保证金）', async () => {
    const ledger = await make()
    const writer = ledger.claimAdapter('venue')
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }
    const patch = { margin: { instrument: BTC_PERP.ref, mode: 'cross', leverage: 5 } }
    expect(writer({ type: 'account.update', account: manual.id, patch } as never).ok).toBe(false)
  })
})

describe('台账：动作入口', () => {
  it('不认识的动作、不合法的输入都返回 ok:false 和原因，不抛', async () => {
    const { ledger } = await setup()
    expect(ledger.action({ type: 'nope' } as unknown as LedgerAction, 'ui')).toMatchObject({ ok: false })
    expect(ledger.action(null as unknown as LedgerAction, 'agent')).toMatchObject({ ok: false })
    expect(ledger.action({ type: 'trade.add', account: 'x', trades: [] }, 'ui')).toMatchObject({ ok: false })
    expect(ledger.action({ type: 'account.create', name: '', currency: 'USDT' }, 'ui')).toMatchObject({ ok: false })
  })
})

describe('台账：交易表要用的读与试算', () => {
  it('query.order=desc：最新的在前；行数超过 limit 时留下最新的', async () => {
    const { ledger, id } = await setup()
    add(ledger, id, [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '101'), trade(3, 'buy', '1', '102')])
    const times = (order?: 'asc' | 'desc', limit = 10) =>
      (ledger.query({ kind: 'trades', account: id, order, limit }) as { time: number }[]).map((t) => t.time)
    expect(times()).toEqual([T0 + 60_000, T0 + 120_000, T0 + 180_000])
    expect(times('desc')).toEqual([T0 + 180_000, T0 + 120_000, T0 + 60_000])
    expect(times('desc', 2)).toEqual([T0 + 180_000, T0 + 120_000])
  })

  it('preview：给出和提交一样的结果（新增 / 重复），但不写台账、不动版本', async () => {
    const { ledger } = await setup()
    const id = (
      ledger.action({ type: 'account.create', name: '导入', currency: 'USDT', source: 'import' }, 'ui') as {
        id: string
      }
    ).id
    const request = {
      type: 'import.commit' as const,
      account: id,
      rows: [trade(1, 'buy', '1', '100', { execId: 'e1' })] as TradeInput[],
      file: { name: 'p.csv', rows: 1, profile: 'katana', timeZone: 'UTC' },
    }
    const version = ledger.store.state.version
    expect(ledger.preview(request, 'import')).toMatchObject({ ok: true, added: 1, skipped: 0 })
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(0)
    expect(ledger.store.state.version).toBe(version)
    expect(ledger.action(request, 'import')).toMatchObject({ ok: true, added: 1 })
    expect(ledger.preview(request, 'import')).toMatchObject({ ok: true, added: 0, skipped: 1 })
    expect(ledger.query({ kind: 'trades', account: id })).toHaveLength(1)
  })
})

describe('台账：镜像（服务拥有的记录，决策记录 0029 第 2 节）', () => {
  /** 扮演服务：另一本台账里用适配器写一个回放账户和几笔成交，把它的记录原样交给前端台账的镜像。 */
  async function serverSide() {
    const server = await make(createMemoryPort(), { externalPlaybooks: true })
    const writer = server.claimAdapter('venue')
    writer({ type: 'instrument.upsert', spec: BTC_PERP })
    const made = writer({
      type: 'account.create',
      name: '回放账户',
      currency: 'USDT',
      source: 'replay',
      external: { provider: 'replay', ref: 'tok:1' },
      replay: {
        instrument: BTC_PERP.ref,
        start: T0,
        cash: '1000',
        commissionRate: '0',
        commissionPerUnit: '0',
        slippageTicks: 0,
        limitTouchFills: false,
        lastTime: T0,
        endedAt: null,
      },
    }) as { id: string }
    writer({
      type: 'trade.add',
      account: made.id,
      trades: [trade(1, 'buy', '2', '100'), trade(2, 'sell', '2', '110')] as TradeInput[],
    })
    const changes = (): Changes => ({
      accounts: server.queryAll({ kind: 'accounts' }) as never,
      instruments: server.queryAll({ kind: 'instruments' }) as never,
      trades: server.queryAll({ kind: 'trades' }) as never,
      orders: server.queryAll({ kind: 'orders' }) as never,
      cashflows: server.queryAll({ kind: 'cashflows' }) as never,
      batches: server.queryAll({ kind: 'batches' }) as never,
      intents: server.queryAll({ kind: 'intents' }) as never,
      accountSnapshots: server.queryAll({ kind: 'accountSnapshots' }) as never,
    })
    return { server, writer, account: made.id, changes }
  }

  it('镜像的记录和本地的一视同仁：query、仓位、配对都读得到；不落盘，不动本地的 rev', async () => {
    const port = createMemoryPort()
    const { ledger, id: manual } = await setup({}, port)
    await ledger.flush()
    const rev = ledger.snapshot().rev
    const { changes, account } = await serverSide()
    ledger.claimMirror().apply(changes())

    const accounts = ledger.queryAll({ kind: 'accounts' }) as { id: string }[]
    expect(accounts.map((item) => item.id).sort()).toEqual([manual, account].sort())
    expect(ledger.query({ kind: 'trades', account })).toHaveLength(2)
    expect(ledger.query({ kind: 'matches', account })).toMatchObject([{ pnl: '20', qty: '2' }])
    expect(ledger.isMirroredAccount(account)).toBe(true)
    expect(ledger.isMirroredAccount(manual)).toBe(false)
    // 不落盘：库里只有本地的，本地 rev 没被服务的 rev 顶高
    await ledger.flush()
    const dumped = await port.dump()
    expect(dumped.records.accounts.map((item) => item.id)).toEqual([manual])
    expect(dumped.records.trades).toHaveLength(0)
    expect(ledger.snapshot().rev).toBe(rev)
  })

  it('服务账户的历史净值参与收益核对，不能本地改写、入库或导出；断开后只移除镜像', async () => {
    const port = createMemoryPort()
    const { ledger } = await setup({}, port)
    const { changes, writer, account } = await serverSide()
    expect(
      writer({
        type: 'snapshot.add',
        account,
        snapshots: [
          {
            time: T0,
            equity: '1007',
            wallet: '1005',
            unrealized: '2',
            currency: 'USDT',
            source: 'exchange',
            reason: 'day_roll',
          },
        ],
      }).ok,
    ).toBe(true)
    const mirror = ledger.claimMirror()
    mirror.apply(changes())
    const snapshots = () => ledger.queryAll({ kind: 'accountSnapshots', account })
    expect(snapshots()).toMatchObject([{ equity: '1007', unrealized: '2' }])
    const id = changes().accountSnapshots![0]!.id
    expect(ledger.action({ type: 'snapshot.delete', ids: [id] }, 'ui').ok).toBe(false)
    await ledger.flush()
    expect((await port.dump()).records.accountSnapshots).toHaveLength(0)
    expect(await ledger.exportAll()).toMatchObject({ ok: true, counts: { accountSnapshots: 0 } })
    mirror.reset()
    expect(snapshots()).toEqual([])
  })

  it('镜像带着意图（订单追踪读它，#1992）：被拒的、带原话的意图在镜像里也读得到', async () => {
    const { ledger } = await setup()
    const { changes, writer, account } = await serverSide()
    const result = writer({
      type: 'intent.add',
      account,
      intents: [
        {
          instrument: BTC_PERP.ref,
          time: T0,
          by: 'human',
          verdict: 'rejected',
          rulesHit: ['locked'],
          reason: { id: 'x.locked', message: '交易已锁定' },
          request: { side: 'buy', type: 'market', qty: '1', price: null, stopPrice: null, reduceOnly: false },
        },
      ],
    } as never)
    expect(result.ok).toBe(true)
    ledger.claimMirror().apply(changes())
    expect(ledger.queryAll({ kind: 'intents' })).toMatchObject([
      { verdict: 'rejected', rulesHit: ['locked'], reason: { id: 'x.locked' } },
    ])
  })

  it('镜像的写入口只能占一次；镜像变了界面的版本号跟着变，但不清「已导出」', async () => {
    const { ledger } = await setup()
    const { changes } = await serverSide()
    const mirror = ledger.claimMirror()
    expect(() => ledger.claimMirror()).toThrow('已经被占用')
    const exported = await ledger.exportAll()
    expect(exported.ok).toBe(true)
    const version = ledger.store.state.version
    mirror.apply(changes())
    expect(ledger.store.state.version).toBeGreaterThan(version)
    expect(ledger.store.state.exported).toBe(true)
  })

  it('前端台账里指向镜像记录的写动作一律拒绝，说明归服务所有；本地的照常', async () => {
    const { ledger, id: manual } = await setup()
    const { changes, account } = await serverSide()
    ledger.claimMirror().apply(changes())
    const tradeId = (ledger.query({ kind: 'trades', account })[0] as { id: string }).id

    const owned = { ok: false, message: MIRROR_OWNED_MESSAGE }
    expect(ledger.action({ type: 'trade.annotate', id: tradeId, note: '改' }, 'ui')).toEqual(owned)
    expect(ledger.action({ type: 'trade.delete', ids: [tradeId] }, 'ui').ok).toBe(false)
    expect(ledger.action({ type: 'account.update', account, patch: { archived: true } }, 'ui')).toEqual(owned)
    expect(ledger.action({ type: 'account.delete', account, withRecords: true }, 'ui').ok).toBe(false)
    expect(add(ledger, account, [trade(3, 'buy', '1', '100')]).ok).toBe(false)
    expect(
      ledger.action(
        { type: 'cashflow.add', account, cashflows: [{ time: T0, kind: 'deposit', currency: 'USDT', amount: '5' }] },
        'ui',
      ).ok,
    ).toBe(false)
    expect(ledger.preview({ type: 'trade.annotate', id: tradeId, note: '改' }, 'ui')).toEqual(owned)
    expect(ledger.query({ kind: 'trades', account })).toHaveLength(2)

    // 本地账户照常写；复盘是人写的笔记，写在镜像账户的交易上也是本地记录
    expect(add(ledger, manual, [trade(1, 'buy', '1', '100')]).ok).toBe(true)
    const trip = (ledger.query({ kind: 'trips', account }) as { id: string }[])[0]
    expect(ledger.action({ type: 'review.set', id: trip.id, account, patch: { note: '复盘' } }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'tripReviews', account })).toHaveLength(1)
  })

  it('墓碑去掉镜像记录；reset 清空镜像，本地不动', async () => {
    const { ledger, id: manual } = await setup()
    const { changes, account } = await serverSide()
    const mirror = ledger.claimMirror()
    mirror.apply(changes())
    const first = (ledger.query({ kind: 'trades', account })[0] as { id: string }).id
    const record = (changes().trades ?? []).find((item) => item.id === first)!
    mirror.apply({ trades: [{ ...record, deletedAt: T0 }] })
    expect(ledger.query({ kind: 'trades', account })).toHaveLength(1)
    mirror.reset()
    expect(ledger.query({ kind: 'accounts' }).map((item) => (item as { id: string }).id)).toEqual([manual])
    expect(ledger.query({ kind: 'trades', account })).toHaveLength(0)
    expect(ledger.isMirroredAccount(account)).toBe(false)
    // 本地的品种规格还在（镜像的 reset 只去镜像来的那份）
    expect((ledger.queryAll({ kind: 'instruments' }) as { ref: string }[]).map((item) => item.ref)).toContain(
      BTC_PERP.ref,
    )
  })

  it('导出只含本地拥有的记录；整库导入只看本地是不是空的；本地整份重置后镜像还在', async () => {
    const { ledger, id: manual } = await setup()
    const { changes, account } = await serverSide()
    ledger.claimMirror().apply(changes())
    add(ledger, manual, [trade(1, 'buy', '1', '100')])
    const out = await ledger.exportAll()
    if (!out.ok) throw new Error('导出失败')
    const backup = JSON.parse(out.json) as { records: { accounts: { id: string }[]; trades: unknown[] } }
    expect(backup.records.accounts.map((item) => item.id)).toEqual([manual])
    expect(backup.records.trades).toHaveLength(1)

    // 本地清空后（镜像不算），整库导入能进
    expect((await ledger.reset({ discard: true })).ok).toBe(true)
    expect(ledger.isMirroredAccount(account)).toBe(true)
    expect(ledger.query({ kind: 'trades', account })).toHaveLength(2)
    expect((await ledger.importAll(out.json)).ok).toBe(true)
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(2)
  })

  it('品种规格是共用的：本地已有同一个 ref 的，本地那份优先，镜像的不覆盖', async () => {
    const { ledger } = await setup()
    const { changes } = await serverSide()
    const local = ledger.queryAll({ kind: 'instruments' }) as { ref: string; tickSize: string }[]
    expect(local.find((item) => item.ref === BTC_PERP.ref)?.tickSize).toBe('0.1')
    const served = (changes().instruments ?? []).map((spec) => ({ ...spec, tickSize: '0.5' }))
    ledger.claimMirror().apply({ instruments: served })
    const after = ledger.queryAll({ kind: 'instruments' }) as { ref: string; tickSize: string }[]
    expect(after.find((item) => item.ref === BTC_PERP.ref)?.tickSize).toBe('0.1')
  })
})

describe('台账：不足一个数量步长的零头当作平了（#407 跟进）', () => {
  const SPOT = {
    ref: 'BTCUSDT.OKX',
    kind: 'spot',
    base: 'BTC',
    quote: 'USDT',
    tickSize: '0.1',
    contractSize: '1',
    qtyStep: '0.00000001',
  } as const
  const fill = (minutes: number, side: 'buy' | 'sell', qty: string, fee: string, currency: string) => ({
    instrument: SPOT.ref,
    side,
    qty,
    price: '60000',
    time: T0 + minutes * 60_000,
    fees: [{ amount: fee, currency }],
  })

  it('现货买 0.001、手续费扣币后剩 0.00099899001；平 0.00099899 后剩的零头不再是一行「多头 0」', async () => {
    const { ledger, id } = await setup()
    ledger.action({ type: 'instrument.upsert', spec: SPOT }, 'ui')
    expect(add(ledger, id, [fill(1, 'buy', '0.001', '0.00000100999', 'BTC')])).toMatchObject({ ok: true })
    expect(
      ledger
        .derive()
        .positions(id)
        .find((row) => row.instrument === SPOT.ref),
    ).toMatchObject({
      qty: '0.00099899001',
    })
    // 平掉步长的整数倍部分（0.00099899），剩 0.00000000001，不足一个步长（1e-8）
    expect(add(ledger, id, [fill(2, 'sell', '0.00099899', '0', 'USDT')])).toMatchObject({ ok: true })
    const row = ledger
      .derive()
      .positions(id)
      .find((item) => item.instrument === SPOT.ref)
    expect(row?.qty ?? '0').toBe('0')
    expect(row?.lots ?? []).toEqual([])
  })

  it.each([
    { qtyStep: '0', dustBelow: '0.00000001' },
    { qtyStep: '0.00000001', minQty: '0.00001' },
  ])('交易所现货按步长隐藏尾差 %j', async (size) => {
    const { ledger, id } = await setup()
    ledger.action({ type: 'instrument.upsert', spec: { ...SPOT, ...size } }, 'ui')
    add(ledger, id, [fill(1, 'buy', '0.001', '0.00000100999', 'BTC'), fill(2, 'sell', '0.00099899', '0', 'USDT')])
    const row = ledger
      .derive()
      .positions(id)
      .find((item) => item.instrument === SPOT.ref)
    expect(row?.qty ?? '0').toBe('0')
    expect(row?.lots ?? []).toEqual([])
    // 没有 dustBelow 时（老库里的规格）零头还在：证明是这个字段在起作用
    ledger.action({ type: 'instrument.upsert', spec: { ...SPOT, qtyStep: '0' } }, 'ui')
    expect(
      ledger
        .derive()
        .positions(id)
        .find((item) => item.instrument === SPOT.ref)?.qty,
    ).toBe('0.00000000001')
    expect(ledger.action({ type: 'instrument.upsert', spec: { ...SPOT, dustBelow: '-1' } }, 'ui')).toMatchObject({
      ok: false,
    })
  })

  it('只有现货有零头：合约、股票不足最小下单量的持仓照样显示', async () => {
    const { ledger, id } = await setup()
    for (const kind of ['linear', 'stock'] as const) {
      const ref = kind === 'linear' ? 'BTCUSDT-PERP.OKX' : '600519.XSHG'
      ledger.action({ type: 'instrument.upsert', spec: { ...SPOT, ref, kind, qtyStep: '0', dustBelow: '100' } }, 'ui')
      expect(add(ledger, id, [{ ...fill(1, 'buy', '1', '0', 'USDT'), instrument: ref }])).toMatchObject({ ok: true })
      expect(
        ledger
          .derive()
          .positions(id)
          .find((row) => row.instrument === ref),
      ).toMatchObject({ qty: '1' })
    }
  })
})
