// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { assert, describe, expect, it } from 'vite-plus/test'
import {
  type TradeInput,
  formatAmount,
  placesFor,
  type PlacesOf,
  createLedger,
  type Account,
  type Ledger,
  createMemoryPort,
  positionOpenPnl,
  dec,
} from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'
import { setAccountNames } from '../../connections/connect/account-names'
import {
  DASH,
  accountCell,
  accountRows,
  feeText,
  formatMoneyList,
  holdingsTitle,
  orderPriceText,
  orderQtyText,
  orderRows,
  readAccounts,
  readLiveOrders,
  readPending,
  readPositions,
  readSpecs,
  readSummaries,
  readRejectedIntents,
  TABLE_LIMIT,
  readTrades,
  sign,
  tradeInfo,
  tradeRows,
} from './ledger-view'

let counter = 0
async function setup() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => String(++counter),
  })
  await ledger.ready
  const id = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action({ type: 'instrument.upsert', spec: ETH_PERP }, 'ui')
  return { ledger, id }
}
const add = (ledger: Ledger, account: string, trades: unknown[], origin: 'ui' | 'agent' = 'ui') =>
  ledger.action({ type: 'trade.add', account, trades: trades as TradeInput[] }, origin)
const BTC = BTC_PERP.ref

/** 一个账户：BTC 先买 2 卖 1（还剩多 1，已平 1 手），ETH 买 1 不动。 */
async function populated() {
  const { ledger, id } = await setup()
  add(ledger, id, [
    trade(1, 'buy', '2', '100', { fees: [usdt('0.4')] }),
    trade(2, 'sell', '1', '110', { fees: [usdt('0.2')] }),
    { ...trade(3, 'buy', '1', '50', { execId: 'x9' }), instrument: ETH_PERP.ref },
  ])
  return { ledger, id }
}
/** 品种的位数：台账规格里的最小价位与数量步长（BTC 0.1 / 0.001，ETH 0.01 / 0.001）。 */
const placesOf =
  (ledger: Ledger): PlacesOf =>
  (ref) =>
    placesFor(readSpecs(ledger).get(ref))
const snapshot = (ledger: Ledger) => ({
  accounts: readAccounts(ledger),
  summaries: readSummaries(ledger),
  positions: readPositions(ledger),
  specs: readSpecs(ledger),
})

describe('账户的显示名（#1670）', () => {
  // 只读 accounts 的台账：账户名是服务写的「OKX <uid>」，external.ref 是 okx:<uid>:<env>。
  const account = (id: string, name: string, external: { provider: string; ref: string } | null) => ({
    id,
    name,
    external,
  })
  const stub = {
    query: () => [
      account('a1', 'OKX 7700123456', { provider: 'okx', ref: 'okx:7700123456:demo' }),
      account('a2', 'OKX 99', { provider: 'okx', ref: 'okx:99:demo' }),
      account('a3', '手工', null),
    ],
  } as unknown as Ledger
  const names = () => readAccounts(stub).map((item) => item.name)

  it('对得上连接的交易所账户显示连接名；对不上的、手工账户照台账里的；连接改名后跟着变', () => {
    try {
      expect(names()).toEqual(['OKX 7700123456', 'OKX 99', '手工'])
      setAccountNames(new Map([['okx:7700123456:demo', 'OKX Paper']]))
      expect(names()).toEqual(['OKX Paper', 'OKX 99', '手工'])
      setAccountNames(new Map([['okx:7700123456:demo', '我的模拟盘']]))
      expect(names()[0]).toBe('我的模拟盘')
      // 连接删了：退回台账里的名字
      setAccountNames(new Map())
      expect(names()[0]).toBe('OKX 7700123456')
    } finally {
      setAccountNames(new Map())
    }
  })
})

describe('账户表的行', () => {
  it('余额、已平盈亏、手续费来自台账；有仓位没有行情，浮动盈亏是 null（不猜）', async () => {
    const { ledger, id } = await populated()
    const [row] = accountRows({ ...snapshot(ledger), prices: new Map(), state: 'ready', privacy: false })
    expect(row).toMatchObject({ id, name: '手工', currency: 'USDT', led: 'ok', closedPnl: '10', openPnl: null })
    expect(row.missingPrices).toBe(2)
    // 金额按账户币种（USDT 2 位）写
    expect(accountCell(row, 'closedPnl')).toBe('10.00')
    expect(accountCell(row, 'openPnl')).toBe(DASH)
  })

  it('交易所账户的「余额」不是台账算的现金（假的 0.00）：取交易所报的账户币种的现金（不是含浮盈的权益），没报过写「—」（#1689）', async () => {
    const { ledger, id } = await populated()
    const venue = { link: 'connected' as const, linkAt: 1, baselined: false, hedge: false, mismatch: [] }
    const balances = {
      at: 1,
      equityUsd: '40000',
      items: [
        { ccy: 'BTC', equity: '0.5', available: '0.5', frozen: '0', equityUsd: '30000' },
        { ccy: 'USDT', equity: '10100', cash: '10000', available: '9000', frozen: '1000', equityUsd: '10100' },
      ],
    }
    const cell = (withVenue: Account['venue']) => {
      const accounts = readAccounts(ledger).map((item) => (item.id === id ? { ...item, venue: withVenue } : item))
      const [row] = accountRows({ ...snapshot(ledger), accounts, prices: new Map(), state: 'ready', privacy: false })
      return accountCell(row!, 'balance')
    }
    expect(cell({ ...venue, balances })).toBe('10,000.00')
    expect(cell({ ...venue, balances: null })).toBe(DASH)
    expect(cell({ ...venue, balances: { ...balances, items: [balances.items[0]!] } })).toBe(DASH)
    // 旧库里的余额没有 cash：写「—」，不拿权益顶替
    const { cash: _cash, ...old } = balances.items[1]!
    expect(cell({ ...venue, balances: { ...balances, items: [old] } })).toBe(DASH)
    // 手工账户照旧是台账按成交算的现金
    expect(cell(undefined)).not.toBe(DASH)
  })

  it('交易所账户是双向持仓模式：行上带 hedge（账户面板据此写「暂不对账」的说明）', async () => {
    const { ledger, id } = await populated()
    const venue = { link: 'connected' as const, linkAt: 1, baselined: false, mismatch: [] }
    const rowsOf = (hedge: boolean) => {
      const accounts = readAccounts(ledger).map((item) =>
        item.id === id ? { ...item, venue: { ...venue, hedge } } : item,
      )
      return accountRows({ ...snapshot(ledger), accounts, prices: new Map(), state: 'ready', privacy: false })
    }
    expect(rowsOf(true)[0]!.hedge).toBe(true)
    expect(rowsOf(false)[0]!.hedge).toBe(false)
  })

  it('交易所账户的权益、各币种余额、账户币种的可用（#1660）：来自 venue.balances；手工账户写「—」；隐私模式遮住；断开仍显示断开前的并标过期', async () => {
    const { ledger, id } = await populated()
    const balances = {
      at: 5,
      equityUsd: '40000',
      items: [
        { ccy: 'USDT', equity: '10000', available: '9000', frozen: '1000', equityUsd: '10000' },
        { ccy: 'BTC', equity: '0.5', available: '0.5', frozen: '0', equityUsd: '30000' },
      ],
    }
    const rowsOf = (link: 'connected' | 'disconnected', privacy = false, withBalances = true) => {
      const venue = {
        link,
        linkAt: 1,
        baselined: true,
        hedge: false,
        mismatch: [],
        ...(withBalances ? { balances } : {}),
      }
      const accounts = readAccounts(ledger).map((item) => (item.id === id ? { ...item, venue } : item))
      return accountRows({ ...snapshot(ledger), accounts, prices: new Map(), state: 'ready', privacy })
    }
    const [row] = rowsOf('connected')
    expect(accountCell(row!, 'equity')).toBe('40,000.00')
    expect(accountCell(row!, 'holdings')).toBe('USDT 10,000.00 · BTC 0.5')
    expect(accountCell(row!, 'available')).toBe('9,000.00')
    expect(row!.stale).toBe(false)
    expect(holdingsTitle(row!)).toBe(
      'USDT：权益 10,000.00，可用 9,000.00，冻结 1,000.00\nBTC：权益 0.5，可用 0.5，冻结 0',
    )
    // 断开：数字还是断开前的，行标过期
    const [stale] = rowsOf('disconnected')
    expect(accountCell(stale!, 'equity')).toBe('40,000.00')
    expect(stale!.stale).toBe(true)
    // 隐私模式遮住
    const [hidden] = rowsOf('connected', true)
    for (const column of ['equity', 'holdings', 'available'] as const) expect(accountCell(hidden!, column)).toBe('••••')
    // 没报过余额的交易所账户、手工账户：「—」
    const [none] = rowsOf('connected', false, false)
    for (const column of ['equity', 'holdings', 'available'] as const) expect(accountCell(none!, column)).toBe(DASH)
    const [manual] = accountRows({ ...snapshot(ledger), prices: new Map(), state: 'ready', privacy: false })
    for (const column of ['equity', 'holdings', 'available'] as const) expect(accountCell(manual!, column)).toBe(DASH)
  })

  it('BIT 账户列表使用只读快照，未报的盈亏、费用和可用不从通用台账估算', async () => {
    const { ledger } = await populated()
    const bit = { at: T0, cash: '2135.4', available: '0', equityUsd: '3100', orders: [], positions: [] }
    const base = {
      ...readAccounts(ledger)[0],
      source: 'live' as const,
      currency: 'USD',
      external: { provider: 'bit', ref: 'bit:test:live' },
    }
    const venue = { link: 'connected' as const, linkAt: T0, baselined: true, hedge: false, mismatch: [] }
    const [row, missing, waiting] = accountRows({
      ...snapshot(ledger),
      prices: new Map(),
      state: 'ready',
      privacy: false,
      accounts: [
        { ...base, venue: { ...venue, bit } },
        { ...base, id: 'missing', venue: { ...venue, bit: { ...bit, available: null, equityUsd: null } } },
        { ...base, id: 'waiting', venue },
      ],
    })
    expect(accountCell(row, 'balance')).toBe('2,135.40')
    expect(accountCell(row, 'equity')).toBe('3,100.00')
    expect(accountCell(row, 'available')).toBe('0.00')
    for (const column of ['equity', 'available', 'balance'] as const) {
      expect(accountCell({ ...row, privacy: true }, column)).toBe('••••')
      expect(accountCell(waiting, column)).toBe(DASH)
    }
    for (const column of ['holdings', 'closedPnl', 'openPnl', 'fees', 'netPnl'] as const)
      expect(accountCell(row, column)).toBe(DASH)
    expect(accountCell(missing, 'available')).toBe(DASH)
    expect(accountCell(missing, 'equity')).toBe(DASH)
  })

  it('两个仓位都有行情：浮动盈亏按每个仓位各算再加总', async () => {
    const { ledger } = await populated()
    const prices = new Map([
      [BTC, '120'],
      [ETH_PERP.ref, '45'],
    ])
    const [row] = accountRows({ ...snapshot(ledger), prices, state: 'ready', privacy: false })
    // BTC 多 1 @100 → +20；ETH 多 1 @50 → −5
    expect(row.openPnl).toBe('15')
    expect(accountCell(row, 'openPnl')).toBe('15.00')
  })

  it('金额按账户币种的位数写、带千分位；手续费只有截成 0.00 的小额才写全位', async () => {
    const { ledger } = await populated()
    const [row] = accountRows({ ...snapshot(ledger), prices: new Map(), state: 'ready', privacy: false })
    const big = { ...row, balance: '1234567.891', fees: '0.0012' }
    expect(accountCell(big, 'balance')).toBe('1,234,567.89')
    expect(accountCell(big, 'fees')).toBe('0.0012')
    expect(accountCell({ ...big, fees: '29.73872743' }, 'fees')).toBe('29.74')
    expect(accountCell({ ...big, currency: 'JPY' }, 'balance')).toBe('1,234,568')
  })

  it('已平净盈亏 = 账户币种的已平盈亏 − 手续费', async () => {
    const { ledger } = await populated()
    const [row] = accountRows({ ...snapshot(ledger), prices: new Map(), state: 'ready', privacy: false })
    assert.isNotNull(row.closedPnl)
    assert.isNotNull(row.fees)
    expect(row.netPnl).toBe(dec(row.closedPnl).minus(dec(row.fees)).toFixed())
    expect(accountCell({ ...row, netPnl: '-26.12872743' }, 'netPnl')).toBe('-26.13')
  })

  it('回放账户的浮动盈亏只用回放那一刻的价，不用实时价（#336）：表里与平仓确认框同一个数', async () => {
    const { ledger } = await populated()
    const base = snapshot(ledger)
    const [manual] = base.accounts
    const replay = { ...manual, id: 'replay', name: '回放', source: 'replay' as const }
    const btc = base.positions.find((position) => position.instrument === BTC)!
    const input = {
      accounts: [manual, replay],
      summaries: new Map(),
      positions: [btc, { ...btc, accountId: 'replay' }],
      specs: base.specs,
      prices: new Map([[BTC, '120']]),
      state: 'ready' as const,
      privacy: false,
    }
    // 实时价 120，回放走到 110：手工账户 +20，回放账户 +10（多 1 @100）
    const run = (ownQuote: (accountId: string) => string | null | undefined) =>
      accountRows({ ...input, ownQuote: (accountId) => ownQuote(accountId) })
    expect(run((id) => (id === 'replay' ? '110' : undefined)).map((row) => row.openPnl)).toEqual(['20', '10'])
    // 回放还没有逐笔：算不出，不拿实时价顶
    const blind = run((id) => (id === 'replay' ? null : undefined))
    expect(blind.map((row) => row.openPnl)).toEqual(['20', null])
    expect(blind[1].missingPrices).toBe(1)
  })

  it('可用资金、购买力、保证金、杠杆：手工账户一律「—」；隐私模式遮住金额', async () => {
    const { ledger } = await populated()
    const prices = new Map([
      [BTC, '120'],
      [ETH_PERP.ref, '45'],
    ])
    const [row] = accountRows({ ...snapshot(ledger), prices, state: 'ready', privacy: true })
    for (const column of ['available', 'power', 'margin', 'leverage'] as const)
      expect(accountCell(row, column)).toBe(DASH)
    expect(accountCell(row, 'balance')).toBe('••••')
    expect(accountCell(row, 'closedPnl')).toBe('••••')
    expect(accountCell(row, 'openPnl')).toBe('••••')
    // 算不出的仍是「—」，不被遮成圆点
    const [blind] = accountRows({ ...snapshot(ledger), prices: new Map(), state: 'ready', privacy: true })
    expect(accountCell(blind, 'openPnl')).toBe(DASH)
  })

  it('状态灯：台账的存储状态；归档账户熄灯', async () => {
    const { ledger } = await populated()
    const rowFor = (state: Parameters<typeof accountRows>[0]['state']) =>
      accountRows({ ...snapshot(ledger), prices: new Map(), state, privacy: false })[0]
    expect(rowFor('unsaved').led).toBe('warn')
    expect(rowFor('locked').led).toBe('danger')
    expect(rowFor('loading').led).toBe('off')
  })
})

describe('浮动盈亏与在场的委托', () => {
  it('浮动盈亏：有行情有规格才算，没有就是 null', async () => {
    const { ledger } = await populated()
    const [position] = readPositions(ledger).filter((p) => p.instrument === BTC)
    const spec = readSpecs(ledger).get(BTC)
    expect(positionOpenPnl(position, spec, new Map([[BTC, '130']]))).toEqual({ currency: 'USDT', amount: '30' })
    expect(positionOpenPnl(position, spec, new Map())).toBeNull()
    expect(positionOpenPnl(position, undefined, new Map([[BTC, '130']]))).toBeNull()
  })

  it('在场的委托只有挂单和部分成交，终态的不算（挂单只由适配器写）', async () => {
    const { ledger } = await setup()
    const writer = ledger.claimAdapter('venue')
    const replay = writer({
      type: 'account.create',
      name: '回放',
      currency: 'USDT',
      source: 'replay',
      external: { provider: 'venue', ref: 'x' },
    }) as { id: string }
    const order = (state: string, extra: Record<string, unknown> = {}) => ({
      instrument: BTC,
      side: 'buy',
      type: 'limit',
      qty: '3',
      price: '100',
      state,
      createdAt: T0,
      ...extra,
    })
    const orders = ['working', 'partial', 'filled', 'canceled', 'rejected', 'expired'].map((state) =>
      order(state, state === 'partial' ? { filledQty: '1' } : {}),
    )
    writer({ type: 'order.add', account: replay.id, orders: orders as never })
    expect(readLiveOrders(ledger).map((entry) => entry.state)).toEqual(['working', 'partial'])
  })
})

describe('交易表与订单表的行', () => {
  it('交易按时间新的在前；Id 与 Exec id 写进右键菜单的灰字', async () => {
    const { ledger } = await populated()
    const rows = tradeRows(readTrades(ledger), readAccounts(ledger), placesOf(ledger))
    expect(rows.map((row) => row.time)).toEqual([T0 + 180_000, T0 + 120_000, T0 + 60_000])
    expect(rows[0].account).toBe('手工')
    expect(tradeInfo(rows[0])).toBe(`Id ${rows[0].id} · Exec id x9`)
    expect(tradeInfo(rows[1])).toBe(`Id ${rows[1].id} · Exec id ${DASH}`)
    expect(feeText(rows[2].fees)).toBe('0.40 USDT')
    expect(feeText([])).toBe(DASH)
  })

  it('订单：终态灰掉；没有的价格写「—」，不写 0；部分成交写「已成交 / 总量」', async () => {
    const { ledger, id } = await setup()
    const order = (state: string, extra: Record<string, unknown> = {}) => ({
      instrument: BTC,
      side: 'buy',
      type: 'limit',
      qty: '3',
      price: '100',
      state,
      createdAt: T0,
      ...extra,
    })
    ledger.action(
      {
        type: 'order.add',
        account: id,
        orders: [order('canceled'), order('filled', { type: 'market', price: undefined, filledQty: '3' })] as never,
      },
      'ui',
    )
    const rows = orderRows(
      ledger.query({ kind: 'orders', account: id }) as Parameters<typeof orderRows>[0],
      readAccounts(ledger),
      placesOf(ledger),
    )
    expect(rows.every((row) => row.ended)).toBe(true)
    // 价格补到品种精度（BTC 最小价位 0.1 → 1 位），数量补到步长（0.001 → 3 位）
    expect(rows.map((row) => orderPriceText(row)).sort()).toEqual([`100.0 / ${DASH}`, DASH])
    expect(orderQtyText({ ...rows[0], state: 'partial', filledQty: '1', qty: '3' })).toBe('1.000 / 3.000')
    expect(orderQtyText({ ...rows[0], state: 'filled', qty: '3' })).toBe('3.000')
  })

  it('触发价类型列：止损单与止盈止损腿有（台账没记按最新价），普通委托是 null', () => {
    const base = {
      accountId: 'a',
      instrument: 'X',
      side: 'sell',
      type: 'limit',
      tif: 'GTC',
      qty: '1',
      price: '110',
      stopPrice: null,
      state: 'working',
      filledQty: '0',
      avgPrice: null,
      createdAt: 1,
      endedAt: null,
      exchangeOrderId: null,
      comment: '',
    }
    const rows = orderRows(
      [
        { ...base, id: 'plain' },
        {
          ...base,
          id: 'tp',
          comment: '括号单：止盈',
          exchangeOrderId: 'bracket:e',
          parentId: 'e',
          triggerPxType: 'mark',
        },
        {
          ...base,
          id: 'sl',
          type: 'stop',
          price: null,
          stopPrice: '90',
          comment: '括号单：止损',
          exchangeOrderId: 'bracket:e',
          parentId: 'e',
        },
      ] as unknown as Parameters<typeof orderRows>[0],
      [],
      () => ({ price: null, qty: null }),
    )
    expect(rows.map((row) => [row.id, row.triggerPxType])).toEqual([
      ['plain', null],
      ['tp', 'mark'],
      ['sl', 'last'],
    ])
  })
})

describe('待确认批次与格式', () => {
  it('Agent 补录的批次带着它的成交，按批次列出；人补录的不在里面', async () => {
    const { ledger, id } = await setup()
    add(ledger, id, [trade(1, 'buy', '1', '100')])
    expect(readPending(ledger)).toEqual([])
    add(ledger, id, [trade(2, 'buy', '1', '101'), trade(3, 'sell', '1', '102')], 'agent')
    const pending = readPending(ledger)
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ account: '手工' })
    expect(pending[0].trades).toHaveLength(2)
    // 待确认的不进持仓表
    expect(readTrades(ledger)).toHaveLength(1)
  })

  it('数字去掉多余的零、加千分位；正负分色；多币种用「；」连起来', () => {
    expect(formatAmount('1234567.5')).toBe('1,234,567.5')
    expect(sign('-0.1')).toBe('down')
    expect(sign('2')).toBe('up')
    expect(sign('0')).toBeUndefined()
    expect(
      formatMoneyList([
        { currency: 'USDT', amount: '1.5' },
        { currency: 'BNB', amount: '0.01' },
      ]),
    ).toContain('BNB')
  })
})

describe('被拒意图的读取（#1992）', () => {
  it('先筛被拒的再截断：放行的意图再多也不会把更早的被拒意图挤出表', () => {
    const allowed = Array.from({ length: TABLE_LIMIT + 50 }, (_, index) => ({
      id: `a${index}`,
      verdict: 'allowed',
      time: 1000 + index,
    }))
    const rejected = { id: 'r1', verdict: 'rejected', time: 1 }
    const ledger = { queryAll: () => [rejected, ...allowed] } as unknown as Ledger
    expect(readRejectedIntents(ledger).map((intent) => intent.id)).toEqual(['r1'])
  })
})
