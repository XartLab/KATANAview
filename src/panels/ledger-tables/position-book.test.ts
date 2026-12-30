// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  type PositionRow,
  type Account,
  type AccountSource,
  type InstrumentSpec,
  type Order,
  createLedger,
  createMemoryPort,
  bookLeaves,
  exitPricesOf,
  inflightByPair,
  type BookInput,
} from '@katanaview/ledger'
import { BTC_PERP, T0, trade } from '@katanaview/ledger/testing'
import { DASH, readAccounts, readLiveOrders, readPositions, readSpecs } from './ledger-view'
import {
  buildBook,
  openPnlPercent,
  sortValue,
  startsExpanded,
  visibleRows,
  withPnlShare,
  type BookRow,
  type BookView,
} from './position-book'
import {
  inflightText,
  moneyText,
  nameText,
  positionColumns,
  sizeText,
  weightText,
} from '../positions/positions-columns'

// 仓位簿的聚合规则（portfolio.md §2、PositionBook 卡）：每条规则一个用例，期望值是手算的。

const BTC = 'BTCUSDT-PERP.BINANCE'
const ETH = 'ETHUSDT-PERP.BINANCE'
const STOCK = '600519.XSHG'

const account = (id: string, name: string, source: AccountSource = 'manual', currency = 'USDT'): Account => ({
  id,
  name,
  source,
  currency,
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
})
const spec = (ref: string, kind: InstrumentSpec['kind'], quote: string, contractSize = '1'): InstrumentSpec => ({
  ref,
  kind,
  base: 'X',
  quote,
  tickSize: '0.01',
  contractSize,
  qtyStep: '0',
  allowShort: true,
  rev: 0,
  deletedAt: null,
})
const position = (accountId: string, instrument: string, qty: string, avgPrice: string): PositionRow => ({
  accountId,
  instrument,
  leg: 'net',
  qty,
  avgPrice,
  lots: [
    { id: `${accountId}${instrument}`, direction: Number(qty) > 0 ? 'long' : 'short', qty, price: avgPrice, time: 1 },
  ],
  realizedPnl: [],
  fees: [],
})
const order = (accountId: string, instrument: string, side: 'buy' | 'sell', qty: string, extra: Partial<Order> = {}) =>
  ({
    id: `o-${accountId}-${instrument}-${side}-${qty}-${extra.comment ?? ''}`,
    accountId,
    instrument,
    side,
    type: 'limit',
    qty,
    price: '1',
    stopPrice: null,
    state: 'working',
    filledQty: '0',
    comment: '',
    ...extra,
  }) as Order

it('仓位保护价格和自动规则只取自同一张有效腿', () => {
  const parent = order('a1', BTC, 'buy', '1', { id: 'pending' })
  const pending = order('a1', BTC, 'sell', '1', {
    type: 'stop',
    stopPrice: '60',
    parentId: parent.id,
    exchangeOrderId: 'bracket:pending',
    exit: { leg: 'stopLoss', protection: false, auto: { trailing: { unit: 'ticks', distance: '5', step: '1' } } },
  })
  const autoStop = { breakeven: { unit: 'ticks' as const, after: '10', offset: '1' } }
  const active = order('a1', BTC, 'sell', '1', {
    type: 'stop',
    stopPrice: '90',
    exit: { leg: 'stopLoss', protection: true, auto: autoStop },
  })
  const read = (...legs: Order[]) => exitPricesOf([parent, pending, ...legs], 'a1', BTC, '1')
  expect(read()).toEqual({ takeProfit: null, stopLoss: null })
  expect(read(active)).toMatchObject({ stopLoss: '90', autoStop })
  expect(
    read(
      { ...pending, exchangeOrderId: 'bracket:filled', parentId: 'filled' },
      {
        ...active,
        exit: { leg: 'stopLoss', protection: true },
      },
    ),
  ).toEqual({ takeProfit: null, stopLoss: '90' })
})

const base = (extra: Partial<BookInput> = {}): BookInput => ({
  positions: [],
  liveOrders: [],
  accounts: [account('a1', '主账户'), account('a2', '副账户')],
  specs: new Map([
    [BTC, spec(BTC, 'linear', 'USDT')],
    [ETH, spec(ETH, 'linear', 'USDT')],
    [STOCK, spec(STOCK, 'stock', 'CNY')],
  ]),
  prices: new Map(),
  classOf: () => null,
  ...extra,
})

const texts = (rows: readonly BookRow[]) => rows.map((row) => nameText(row))
const flat = (input: BookInput, view: BookView, expanded = true, sort = null as Parameters<typeof visibleRows>[1]) =>
  visibleRows(buildBook(input, view), sort, () => expanded)
const group = (input: BookInput, view: BookView, main: string) =>
  buildBook(input, view).groups.find((entry) => entry.row.main === main)!.row

describe('品种视角：聚合行', () => {
  const input = base({
    positions: [position('a1', BTC, '3', '100'), position('a2', BTC, '1', '200')],
    prices: new Map([[BTC, '150']]),
  })

  it('数量求和、均价按数量加权、盈亏与市值求和、折叠计数是账户数', () => {
    const row = group(input, 'symbol', 'BTCUSDT.P')
    expect(row).toMatchObject({
      qty: '4',
      avail: '4',
      // (3×100 + 1×200) / 4 = 125
      avgPrice: '125',
      last: '150',
      // 3×(150−100) + 1×(150−200) = 100
      openPnl: [{ currency: 'USDT', amount: '100' }],
      mv: [{ currency: 'USDT', amount: '600' }],
      count: '×2 账户',
      instrument: BTC,
      estimated: true,
    })
  })

  it('聚合行的数字等于子行之和', () => {
    const [head, ...children] = flat(input, 'symbol')
    const sum = (pick: (row: BookRow) => string | undefined) =>
      children.reduce((total, row) => total + Number(pick(row) ?? 0), 0)
    expect(Number(head.qty)).toBe(sum((row) => row.qty ?? undefined))
    expect(Number(head.openPnl![0].amount)).toBe(sum((row) => row.openPnl?.[0].amount))
    expect(Number(head.mv![0].amount)).toBe(sum((row) => row.mv?.[0].amount))
    expect(children.map((row) => nameText(row))).toEqual(['A 主账户', 'B 副账户'])
    expect(head.weight).toBeCloseTo(1)
  })

  it('多头和空头的账户：数量带符号相加，均价仍按绝对数量加权', () => {
    const row = group(
      base({ positions: [position('a1', BTC, '3', '100'), position('a2', BTC, '-1', '200')], prices: new Map() }),
      'symbol',
      'BTCUSDT.P',
    )
    expect(row).toMatchObject({ qty: '2', avgPrice: '125', openPnl: null, mv: null })
  })

  it('品种视角默认折叠，品种×账户默认全展开', () => {
    expect(startsExpanded('symbol')).toBe(false)
    expect(startsExpanded('symbolAccount')).toBe(true)
    for (const [view, length] of [
      ['symbol', 1],
      ['symbolAccount', 3],
    ] as const) {
      const tree = buildBook(input, view)
      expect(visibleRows(tree, null, () => startsExpanded(view))).toHaveLength(length)
    }
  })
})

describe('账户 / 策略 / 资产类别视角', () => {
  const input = base({
    positions: [position('a1', BTC, '1', '100'), position('a1', ETH, '2', '10'), position('a2', BTC, '1', '100')],
    prices: new Map([
      [BTC, '110'],
      [ETH, '12'],
    ]),
    classOf: (instrument) => (instrument === STOCK ? 'stocks' : 'crypto'),
  })

  it('账户：聚合行写仓位数与品种数，不加总量（不同品种的数量加不得）；盈亏、市值求和', () => {
    const rows = flat(input, 'account', false)
    expect(texts(rows)).toEqual(['A 主账户 ×2 品种', 'B 副账户 ×1 品种'])
    expect(rows[0]).toMatchObject({
      qty: null,
      avgPrice: null,
      last: null,
      holdings: 2,
      // BTC 1×10 + ETH 2×2
      openPnl: [{ currency: 'USDT', amount: '14' }],
      mv: [{ currency: 'USDT', amount: '134' }],
    })
    expect(sizeText(rows[0])).toBe('2 仓位')
    const children = flat(input, 'account')
    expect(texts(children).slice(1, 3)).toEqual(['BTCUSDT.P Binance', 'ETHUSDT.P Binance'])
  })

  it('策略：台账里没有策略的都归「未归属」；给了策略就按策略分，计数是账户数', () => {
    expect(texts(flat(input, 'strategy', false))).toEqual(['未归属 ×2 账户'])
    const withStrategy = {
      ...input,
      strategyOf: (accountId: string, instrument: string) =>
        accountId === 'a1' && instrument === BTC ? 'ma-cross' : null,
    }
    expect(texts(flat(withStrategy, 'strategy', false))).toEqual(['ma-cross ×1 账户', '未归属 ×2 账户'])
    expect(group(withStrategy, 'strategy', 'ma-cross').holdings).toBe(1)
  })

  it('资产类别：从品种目录取，取不到归「其他」；权重是类别占合计的比例', () => {
    const rows = flat(
      { ...input, classOf: (instrument) => (instrument === ETH ? null : 'crypto') },
      'assetClass',
      false,
    )
    expect(texts(rows)).toEqual(['加密货币 ×1 品种', '其他 ×1 品种'])
    // BTC 两个账户 110+110，ETH 24：合计 244
    expect(rows[0].weight).toBeCloseTo(220 / 244)
    expect(rows[1].weight).toBeCloseTo(24 / 244)
  })

  it('同一份数据五种视角：总盈亏、总市值不变', () => {
    const sums = (['symbol', 'account', 'strategy', 'assetClass', 'symbolAccount'] as const).map((view) => {
      const rows = flat(input, view, false)
      const add = (pick: (row: BookRow) => string | undefined) =>
        rows.reduce((total, row) => total + Number(pick(row)), 0)
      return [add((row) => row.openPnl?.[0].amount), add((row) => row.mv?.[0].amount)]
    })
    for (const pair of sums) expect(pair).toEqual([24, 244])
  })
})

describe('在途', () => {
  it('已被接受、还没成交的委托的净数量：挂单整张算，部分成交只算没成交的，买正卖负', () => {
    const live = [
      order('a1', BTC, 'buy', '3'),
      order('a1', BTC, 'sell', '5', { state: 'partial', filledQty: '3' }),
      order('a1', ETH, 'sell', '4'),
    ]
    const flight = inflightByPair(live)
    expect(flight.get('a1\u0000' + BTC)).toMatchObject({ count: 2, net: expect.objectContaining({}) })
    expect(flight.get('a1\u0000' + BTC)!.net.toFixed()).toBe('1')
    expect(flight.get('a1\u0000' + ETH)!.net.toFixed()).toBe('-4')
  })

  it('终态的委托不算；止盈止损（保护单、括号单的出场腿）不算，它们二选一共用一份量', () => {
    const live = [
      order('a1', BTC, 'buy', '2'),
      order('a1', BTC, 'sell', '1', { comment: '保护单：止盈' }),
      order('a1', BTC, 'sell', '1', { comment: '保护单：止损' }),
      order('a1', BTC, 'sell', '1', { comment: '括号单：止盈' }),
      order('a1', BTC, 'sell', '1', { state: 'filled', filledQty: '1' }),
      order('a1', BTC, 'sell', '1', { state: 'canceled' }),
    ]
    expect(inflightByPair(live).get('a1\u0000' + BTC)).toMatchObject({ count: 1 })
    expect(
      inflightByPair(live)
        .get('a1\u0000' + BTC)!
        .net.toFixed(),
    ).toBe('2')
  })

  it('在途单独一列，不和仓位相加；有仓位的行带在途，聚合行把账户的在途加起来', () => {
    const input = base({
      positions: [position('a1', BTC, '3', '100'), position('a2', BTC, '1', '100')],
      liveOrders: [order('a1', BTC, 'buy', '2'), order('a2', BTC, 'sell', '1')],
    })
    const [head, first, second] = flat(input, 'symbol')
    expect([head.qty, head.inflight]).toEqual(['4', '1'])
    expect([first.qty, first.inflight, first.flightOrders]).toEqual(['3', '2', 1])
    expect([second.qty, second.inflight]).toEqual(['1', '-1'])
    expect([inflightText(first), inflightText(second)]).toEqual(['+2', '−1'])
    expect(sizeText(first)).toBe('多 3')
  })

  it('只有在途、还没有仓位的品种也有一行：仓位 0，价格与盈亏是空的', () => {
    const input = base({ liveOrders: [order('a2', ETH, 'buy', '5')] })
    const leaves = bookLeaves(input)
    expect(leaves).toHaveLength(1)
    expect(leaves[0]).toMatchObject({ held: false, qty: '0', inflight: '5', avgPrice: null, openPnl: null, mv: null })
    const rows = flat(input, 'symbol')
    expect(texts(rows)).toEqual(['ETHUSDT.P Binance ×1 账户', 'B 副账户'])
    expect(rows[0]).toMatchObject({ holdings: 0, missing: 0 })
  })

  it('对冲账户同一个品种两条腿：在途只挂在第一条腿上，不重复', () => {
    const input = base({
      positions: [
        { ...position('a1', BTC, '2', '100'), leg: 'long' },
        { ...position('a1', BTC, '-1', '110'), leg: 'short' },
      ],
      liveOrders: [order('a1', BTC, 'buy', '3')],
    })
    const rows = flat(input, 'symbol')
    expect(rows.map((row) => row.inflight)).toEqual(['3', '3', '0'])
  })
})

describe('止盈止损（读持仓上还在场上的出场单，#1732）', () => {
  const exit = (
    accountId: string,
    side: 'buy' | 'sell',
    leg: '止盈' | '止损',
    price: string,
    extra: Partial<Order> = {},
  ) =>
    order(accountId, BTC, side, '3', {
      comment: `保护单：${leg}`,
      ...(leg === '止盈' ? { type: 'limit', price } : { type: 'stop', price: null, stopPrice: price }),
      ...extra,
    })
  const rows = (liveOrders: Order[], qty = '3') =>
    flat(base({ positions: [position('a1', BTC, qty, '100')], liveOrders, prices: new Map([[BTC, '100']]) }), 'symbol')

  it('多头读卖出方向的止盈（限价）与止损（触发价）；没有出场单是 null', () => {
    const [, leaf] = rows([exit('a1', 'sell', '止盈', '105'), exit('a1', 'sell', '止损', '95')])
    expect([leaf.takeProfit, leaf.stopLoss]).toEqual(['105', '95'])
    const [, bare] = rows([])
    expect([bare.takeProfit, bare.stopLoss]).toEqual([null, null])
  })

  it('撤掉的、别的账户的、方向不对的出场单不算；空头读买入方向', () => {
    const [, leaf] = rows([
      exit('a1', 'sell', '止盈', '105', { state: 'canceled' }),
      exit('a2', 'sell', '止损', '95'),
      exit('a1', 'buy', '止损', '94'),
    ])
    expect([leaf.takeProfit, leaf.stopLoss]).toEqual([null, null])
    const [, short] = rows([exit('a1', 'buy', '止盈', '95'), exit('a1', 'buy', '止损', '105')], '-3')
    expect([short.takeProfit, short.stopLoss]).toEqual(['95', '105'])
  })

  it('保护单优先于括号单；普通的限价卖单不是止盈；分组行不合计、两列是 null；在途不含出场单', () => {
    const bracket = exit('a1', 'sell', '止盈', '110', { comment: '括号单：止盈' })
    const protection = exit('a1', 'sell', '止盈', '105')
    const plain = order('a1', BTC, 'sell', '1', { price: '120' })
    const [head, leaf] = rows([bracket, protection, plain])
    expect(leaf.takeProfit).toBe('105')
    expect([head.takeProfit, head.stopLoss]).toEqual([null, null])
    expect(leaf.inflight).toBe('-1')
  })
})

describe('浮盈 %（价差 ÷ 开仓均价，#1732 F4）', () => {
  const pct = (rows: readonly BookRow[]) => rows.map((row) => openPnlPercent(row)?.toFixed(2) ?? null)
  const at = (positions: ReturnType<typeof position>[], last: string, extra: Partial<BookInput> = {}) =>
    flat(base({ positions, prices: new Map([[BTC, last]]), ...extra }), 'symbol')

  it('多头价涨为正，空头价涨为负；分组行同向时用加权均价', () => {
    // (150−100)/100 = 50%，(150−200)/200 = −25%；两条腿都是多头：加权均价 125，(150−125)/125 = 20%
    expect(pct(at([position('a1', BTC, '3', '100'), position('a2', BTC, '1', '200')], '150'))).toEqual([
      '20.00',
      '50.00',
      '-25.00',
    ])
    expect(pct(at([position('a1', BTC, '-2', '100')], '110'))).toEqual(['-10.00', '-10.00'])
  })

  it('多空腿混在一起的分组行、没有行情、只有在途的行都是 null', () => {
    expect(pct(at([position('a1', BTC, '3', '100'), position('a2', BTC, '-1', '100')], '110'))).toEqual([
      null,
      '10.00',
      '-10.00',
    ])
    expect(pct(flat(base({ positions: [position('a1', BTC, '3', '100')] }), 'symbol'))).toEqual([null, null])
    expect(pct(flat(base({ liveOrders: [order('a2', ETH, 'buy', '5')] }), 'symbol'))).toEqual([null, null])
  })

  it('排序值是百分比的十进制字符串', () => {
    const [, leaf] = at([position('a1', BTC, '3', '100')], '150')
    expect(sortValue(leaf, 'openPnlPct')).toBe('50')
  })
})

describe('可卖量', () => {
  it('没有交收规则时等于仓位，只写一个数', () => {
    const [row] = flat(base({ positions: [position('a1', STOCK, '4800', '231.4')] }), 'symbol').slice(1)
    expect(row.avail).toBe('4800')
    expect(sizeText(row)).toBe('多 4,800')
  })

  it('品种有规则时按规则给：两个数并列，聚合行相加', () => {
    const input = base({
      positions: [position('a1', STOCK, '3000', '228.1'), position('a2', STOCK, '1800', '236.9')],
      sellable: ({ accountId, qty }) => ({
        available: accountId === 'a2' ? '1000' : qty,
        t1Locked: accountId === 'a2' ? '800' : '0',
        reserved: '0',
      }),
    })
    const [head, first, second] = flat(input, 'symbol')
    expect([sizeText(head), sizeText(first), sizeText(second)]).toEqual([
      '多 4,800 / 4,000',
      '多 3,000',
      '多 1,800 / 1,000',
    ])
  })
})

describe('没有行情、跨币种、名义', () => {
  it('没有行情：浮盈与市值是 null 写「—」，不拿成交价冒充；聚合行标缺几个', () => {
    const input = base({
      positions: [position('a1', BTC, '1', '100'), position('a1', ETH, '1', '10')],
      prices: new Map([[BTC, '110']]),
    })
    const rows = flat(input, 'account', false)
    expect(rows[0]).toMatchObject({ openPnl: [{ currency: 'USDT', amount: '10' }], missing: 1 })
    const eth = flat(input, 'account').find((row) => row.instrument === ETH)!
    expect(eth).toMatchObject({ openPnl: null, mv: null, estimated: false })
    expect(moneyText(eth.openPnl, false)).toBe(DASH)
    // 全部没有行情：聚合行也是 null
    expect(group(base({ positions: [position('a1', ETH, '1', '10')] }), 'account', '主账户').openPnl).toBeNull()
  })

  it('不跨币种求和：币种不同的各算各的，权重只在同币种里比，聚合行混币种时没有权重', () => {
    const input = base({
      positions: [position('a1', BTC, '1', '100'), position('a1', STOCK, '10', '1500')],
      prices: new Map([
        [BTC, '110'],
        [STOCK, '1600'],
      ]),
    })
    const [head] = flat(input, 'account', false)
    expect(head.mv).toEqual([
      { currency: 'CNY', amount: '16000' },
      { currency: 'USDT', amount: '110' },
    ])
    expect(head.weight).toBeNull()
    expect(head.showCurrency).toBe(true)
    expect(moneyText(head.mv, head.showCurrency)).toBe('16,000.00 CNY；110.00 USDT')
    const leaves = flat(input, 'account').slice(1)
    expect(leaves.map((row) => row.weight)).toEqual([1, 1])
    expect(weightText(leaves[0])).toBe('100.0%')
  })

  it('期货、永续的市值是名义值：标出来，不进合计市值，单列名义', () => {
    const input = base({
      positions: [position('a1', BTC, '2', '100'), position('a1', STOCK, '10', '1500')],
      prices: new Map([
        [BTC, '110'],
        [STOCK, '1600'],
      ]),
    })
    const tree = buildBook(input, 'account')
    expect(tree.totals.marketValue).toEqual([{ currency: 'CNY', amount: '16000' }])
    expect(tree.totals.notional).toEqual([{ currency: 'USDT', amount: '220' }])
    const rows = visibleRows(tree, null, () => true)
    // 子行按代码排，数字开头的在前：股票、永续
    expect(rows.map((row) => row.notional)).toEqual(['some', null, 'all'])
  })

  it('合约乘数与反向合约：期货市值 = 手数 × 乘数 × 价；币本位合约的市值用基础币', () => {
    const future = 'IF2510.XCME'
    const inverse = 'BTCUSD@bitmex'
    const input = base({
      specs: new Map([
        [future, { ...spec(future, 'future', 'CNY', '300'), base: 'IF' }],
        [inverse, { ...spec(inverse, 'inverse', 'USD', '100'), base: 'BTC' }],
      ]),
      positions: [position('a1', future, '-3', '3912'), position('a1', inverse, '2', '50000')],
      prices: new Map([
        [future, '3948.2'],
        [inverse, '40000'],
      ]),
    })
    const [, inverseRow, futureRow] = flat(input, 'account')
    expect(futureRow.mv).toEqual([{ currency: 'CNY', amount: '-3553380' }])
    expect(inverseRow.mv).toEqual([{ currency: 'BTC', amount: '0.005' }])
  })

  it('页脚合计：市值与浮盈（没有行情的不算，数出缺几个）', () => {
    const input = base({
      positions: [position('a1', STOCK, '10', '1500'), position('a1', ETH, '1', '10')],
      prices: new Map([[STOCK, '1600']]),
    })
    const { totals } = buildBook(input, 'symbol')
    expect(totals).toMatchObject({
      instruments: 2,
      rows: 2,
      marketValue: [{ currency: 'CNY', amount: '16000' }],
      openPnl: [{ currency: 'CNY', amount: '1000' }],
      missing: 1,
      estimated: true,
    })
  })
})

describe('账户牌：模拟 / 回放 / 实盘（#1459）', () => {
  const input = base({
    accounts: [account('a1', '实盘', 'live'), account('a2', '模拟盘', 'sim'), account('a3', '回放', 'replay')],
    positions: [position('a1', BTC, '1', '100'), position('a2', BTC, '1', '100'), position('a3', ETH, '1', '10')],
  })

  it('模拟账户 PAPER、回放账户 SIM、实盘账户 LIVE（界面上写模拟 / 回放 / 实盘），手工 / 导入不带牌；分组里有实盘就写含实盘', () => {
    const rows = flat(input, 'symbol')
    expect(rows.map((row) => [row.main, row.sim])).toEqual([
      ['BTCUSDT.P', 'mixedLive'],
      ['实盘', 'LIVE'],
      ['模拟盘', 'PAPER'],
      ['ETHUSDT.P', 'SIM'],
      ['回放', 'SIM'],
    ])
  })

  it('断开的交易所账户：叶行与分组行标数据可能过期；对账不符的品种标与交易所不符', () => {
    const okx = base({
      accounts: [
        {
          ...account('a1', 'OKX 1', 'sim'),
          venue: {
            link: 'disconnected',
            linkAt: 1,
            baselined: true,
            hedge: false,
            mismatch: [{ instrument: BTC, ours: '1', theirs: '2' }],
          },
        },
        account('a2', '手工'),
      ],
      positions: [position('a1', BTC, '1', '100'), position('a2', ETH, '1', '10')],
    })
    const rows = flat(okx, 'account', false)
    expect(rows.map((row) => [row.main, row.stale, row.mismatch])).toEqual([
      ['OKX 1', true, true],
      ['手工', false, false],
    ])
    const leaves = flat(okx, 'symbol')
    expect(leaves.map((row) => [row.main, row.stale, row.mismatch])).toEqual([
      ['BTCUSDT.P', true, true],
      ['OKX 1', true, true],
      ['ETHUSDT.P', false, false],
      ['手工', false, false],
    ])
    expect(texts(rows)[0]).toContain('数据可能过期')
    expect(texts(rows)[0]).toContain('与交易所不符')
  })

  it('账户视角：账户行带标；复制出去的文字里也有', () => {
    const rows = flat(input, 'account', false)
    expect(texts(rows)).toEqual(['A 实盘 ×1 品种 实盘', 'B 模拟盘 ×1 品种 模拟', 'C 回放 ×1 品种 回放'])
  })
})

describe('排序与展开', () => {
  const input = base({
    positions: [position('a1', BTC, '1', '100'), position('a1', ETH, '2', '10'), position('a2', ETH, '3', '10')],
    prices: new Map([
      [BTC, '90'],
      [ETH, '12'],
    ]),
  })

  it('没指定排序：分组按名字，子行按账户先后', () => {
    expect(texts(flat(input, 'symbol'))).toEqual([
      'BTCUSDT.P Binance ×1 账户',
      'A 主账户',
      'ETHUSDT.P Binance ×2 账户',
      'A 主账户',
      'B 副账户',
    ])
  })

  it('排序只在分组层，子行跟着父行；升降序都把没有值的排最后', () => {
    const desc = flat(input, 'symbol', true, { id: 'openPnl', desc: true })
    // ETH 盈亏 +10 +... 比 BTC（−10）大
    expect(desc.filter((row) => row.kind === 'group').map((row) => row.main)).toEqual(['ETHUSDT.P', 'BTCUSDT.P'])
    expect(desc.map((row) => row.level)).toEqual([0, 1, 1, 0, 1])
    const asc = flat(input, 'symbol', true, { id: 'openPnl', desc: false })
    expect(asc.filter((row) => row.kind === 'group').map((row) => row.main)).toEqual(['BTCUSDT.P', 'ETHUSDT.P'])
    const blind = flat(base({ ...input, prices: new Map([[ETH, '12']]) }), 'symbol', false, {
      id: 'openPnl',
      desc: true,
    })
    expect(blind.map((row) => row.main)).toEqual(['ETHUSDT.P', 'BTCUSDT.P'])
    const blindAsc = flat(base({ ...input, prices: new Map([[ETH, '12']]) }), 'symbol', false, {
      id: 'openPnl',
      desc: false,
    })
    expect(blindAsc.map((row) => row.main)).toEqual(['ETHUSDT.P', 'BTCUSDT.P'])
  })

  it('折叠的分组不带子行，展开状态写在分组行上', () => {
    const tree = buildBook(input, 'symbol')
    const rows = visibleRows(tree, null, (row) => row.main === 'ETHUSDT.P')
    expect(rows.map((row) => [row.main, row.expanded])).toEqual([
      ['BTCUSDT.P', false],
      ['ETHUSDT.P', true],
      ['主账户', false],
      ['副账户', false],
    ])
  })
})

describe('列', () => {
  it('列 id 的顺序是卡片定的固定顺序，现价后面是强平价与距离，浮盈后面是浮盈 %（收起）、保证金与保证金率、止盈、止损，再后面是收起的两列和行尾的平仓钮', () => {
    expect(positionColumns.map((column) => column.id)).toEqual([
      'instrument',
      'size',
      'inflight',
      'avgPrice',
      'last',
      'liquidation',
      'liqDistance',
      'openPnl',
      'openPnlPct',
      'margin',
      'marginRatio',
      'takeProfit',
      'stopLoss',
      'mv',
      'weight',
      'closedPnl',
      'fees',
      'close',
    ])
  })

  it('平仓钮的文字：有仓位的叶行和分组行写「平仓」，没有仓位（只有在途）的行为空；行底下的仓位带着账户与品种', () => {
    const [head, leaf] = flat(base({ positions: [position('a1', BTC, '-2', '100')] }), 'symbol')
    const column = positionColumns.find((item) => item.id === 'close')!
    expect([column.text(head), column.text(leaf)]).toEqual(['平仓', '平仓'])
    expect(leaf.legs).toEqual([{ accountId: 'a1', instrument: BTC, leg: 'net', qty: '-2' }])
    expect(head.legs).toEqual(leaf.legs)
    const flight = flat(base({ positions: [], liveOrders: [order('a1', BTC, 'buy', '1')] }), 'symbol')
    expect(flight.map((row) => [column.text(row), row.legs])).toEqual([
      ['', []],
      ['', []],
    ])
  })

  it('估算：有行情算出的浮盈带估算标；没有行情的格子没有', () => {
    const rows = flat(base({ positions: [position('a1', BTC, '1', '100')], prices: new Map([[BTC, '110']]) }), 'symbol')
    const column = positionColumns.find((item) => item.id === 'openPnl')!
    expect(JSON.stringify(column.render!(rows[1]))).toContain('估算')
    const blind = flat(base({ positions: [position('a1', BTC, '1', '100')] }), 'symbol')
    expect(JSON.stringify(column.render!(blind[1]))).not.toContain('估算')
  })
})

describe('读真台账', () => {
  it('两个账户的成交经台账算出仓位，再聚合：数量、均价、盈亏与手算一致', async () => {
    let counter = 0
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => T0 + 24 * 3600_000,
      newId: () => String(++counter),
    })
    await ledger.ready
    const one = (ledger.action({ type: 'account.create', name: '甲', currency: 'USDT' }, 'ui') as { id: string }).id
    // 回放账户和挂单只由适配器写
    const writer = ledger.claimAdapter('venue')
    const two = (
      writer({
        type: 'account.create',
        name: '乙',
        currency: 'USDT',
        source: 'replay',
        external: { provider: 'venue', ref: 'x' },
      }) as { id: string }
    ).id
    ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    // 甲：买 2 @100、卖 1 @110（剩多 1 @100，已平 10）；乙：买 3 @130，另有一张卖 2 的限价单挂着
    ledger.action(
      { type: 'trade.add', account: one, trades: [trade(1, 'buy', '2', '100'), trade(2, 'sell', '1', '110')] },
      'ui',
    )
    writer({ type: 'trade.add', account: two, trades: [trade(3, 'buy', '3', '130')] })
    writer({
      type: 'order.add',
      account: two,
      orders: [
        {
          instrument: BTC_PERP.ref,
          side: 'sell',
          type: 'limit',
          qty: '2',
          price: '150',
          state: 'working',
          createdAt: T0,
        },
      ],
    })
    const tree = buildBook(
      {
        accounts: readAccounts(ledger),
        positions: readPositions(ledger),
        specs: readSpecs(ledger),
        liveOrders: readLiveOrders(ledger),
        prices: new Map([[BTC_PERP.ref, '140']]),
        classOf: () => 'crypto',
      },
      'symbol',
    )
    const [{ row, children }] = tree.groups
    expect(row).toMatchObject({
      qty: '4',
      // (1×100 + 3×130) / 4 = 122.5
      avgPrice: '122.5',
      inflight: '-2',
      // 1×(140−100) + 3×(140−130) = 70
      openPnl: [{ currency: 'USDT', amount: '70' }],
      mv: [{ currency: 'USDT', amount: '560' }],
      closedPnl: [{ currency: 'USDT', amount: '10' }],
    })
    expect(children.map((child) => [child.main, child.qty, child.inflight, child.sim])).toEqual([
      ['甲', '1', '0', null],
      ['乙', '3', '-2', 'SIM'],
    ])
  })
})

describe('位数：价格、均价、数量带千分位，价格照品种精度，数量照步长，金额照计价币种，均价多留两位', () => {
  const rowText = (id: string, row: BookRow) => positionColumns.find((item) => item.id === id)!.text(row)
  const long = (extra: Partial<BookInput> = {}) =>
    flat(
      base({
        positions: [position('a1', BTC, '1', '105091.98380762')],
        prices: new Map([[BTC, '105558.5']]),
        ...extra,
      }),
      'symbol',
    )[1]

  it('品种目录有精度就用它；没有就取最小价位的小数位（0.01 → 2 位）', () => {
    const fromTick = long()
    expect(fromTick.pricePlaces).toBe(2)
    expect(long({ pricePlaces: () => 1 }).pricePlaces).toBe(1)
  })

  it('现价按精度写满位，均价多两位、去掉多余的 0；浮盈、市值按计价币种 2 位', () => {
    const row = long({ pricePlaces: () => 1 })
    expect(rowText('last', row)).toBe('105,558.5')
    expect(rowText('avgPrice', row)).toBe('105,091.984')
    expect(rowText('openPnl', row)).toBe('466.52')
    expect(rowText('mv', row)).toBe('105,558.50 名义')
  })

  it('数量按品种的数量步长写（0.001 写 3 位），在途带符号；步长不知道时最多 8 位', () => {
    const stepped = (qtyStep: string) =>
      flat(
        base({
          positions: [position('a1', BTC, '1234.5', '100'), position('a2', ETH, '0.03715228', '100')],
          liveOrders: [order('a1', BTC, 'buy', '0.5')],
          specs: new Map([
            [BTC, { ...spec(BTC, 'linear', 'USDT'), qtyStep }],
            [ETH, { ...spec(ETH, 'linear', 'USDT'), qtyStep }],
          ]),
          prices: new Map([
            [BTC, '100'],
            [ETH, '100'],
          ]),
        }),
        'symbol',
      )
    const [btc, eth] = stepped('0.001').filter((row) => row.kind === 'group')
    expect([sizeText(btc), sizeText(eth), inflightText(btc)]).toEqual(['多 1,234.5', '多 0.037', '+0.5'])
    const [unknownBtc, unknownEth] = stepped('0').filter((row) => row.kind === 'group')
    expect([sizeText(unknownBtc), sizeText(unknownEth), inflightText(unknownBtc)]).toEqual([
      '多 1,234.5',
      '多 0.03715228',
      '+0.5',
    ])
  })
})

describe('回放账户只用回放时刻的价估值（#336）', () => {
  // 回放账户与手工账户持有同一个品种；实时行情 150，回放走到了 110。表里的现价、浮盈、市值必须是回放那一刻的，
  // 不然跟平仓确认框（按回放价算）对不上：#351 截图里表是 0.60、框里是 +1.50。
  const accounts = [account('a1', '手工'), account('a3', '回放', 'replay')]
  const input = (own: BookInput['ownQuote']) =>
    base({
      accounts,
      positions: [position('a1', BTC, '1', '100'), position('a3', BTC, '1', '100')],
      prices: new Map([[BTC, '150']]),
      ownQuote: own,
    })
  const leafOf = (own: BookInput['ownQuote'], id: string) =>
    bookLeaves(input(own)).find((leaf) => leaf.account.id === id)!

  it('回放账户取回放到的价，手工账户仍用实时价', () => {
    const own: BookInput['ownQuote'] = (accountId) => (accountId === 'a3' ? '110' : undefined)
    expect(leafOf(own, 'a3')).toMatchObject({ last: '110', openPnl: '10', mv: '110' })
    expect(leafOf(own, 'a1')).toMatchObject({ last: '150', openPnl: '50', mv: '150' })
  })

  it('回放还没有逐笔（或已结束）：没有价、没有浮盈，不拿实时价顶', () => {
    const own: BookInput['ownQuote'] = (accountId) => (accountId === 'a3' ? null : undefined)
    expect(leafOf(own, 'a3')).toMatchObject({ last: null, openPnl: null, mv: null })
    const tree = buildBook(input(own), 'symbolAccount')
    expect(tree.totals.missing).toBe(1)
  })

  it('品种分组行的现价是回放账户与手工账户各自的价算出来的盈亏之和，不是一个价乘出来的', () => {
    const own: BookInput['ownQuote'] = (accountId) => (accountId === 'a3' ? '110' : undefined)
    const row = group(input(own), 'symbol', 'BTCUSDT.P')
    expect(row.openPnl).toEqual([{ currency: 'USDT', amount: '60' }])
    expect(row.mv).toEqual([{ currency: 'USDT', amount: '260' }])
    // 两个账户的现价不同：分组行不写一个现价（悬停里说明），子行各写各的
    expect(row).toMatchObject({ last: null, mixedLast: true })
    const [head, ...children] = flat(input(own), 'symbol')
    const lastText = (item: BookRow) => positionColumns.find((column) => column.id === 'last')!.text(item)
    expect([head, ...children].map(lastText)).toEqual(['', '150.00', '110.00'])
  })
})

describe('浮盈横条', () => {
  const row = (id: string, level: 0 | 1, amount: string | null, currency = 'USDT'): BookRow =>
    ({ id, level, holdings: 1, openPnl: amount === null ? null : [{ amount, currency }] }) as BookRow
  it('同层同币种按绝对值最大的归一，亏的是负数；没有浮盈、多币种的不画', () => {
    const rows = withPnlShare([
      row('g', 0, '40'),
      row('a', 1, '-20'),
      row('b', 1, '10'),
      row('c', 1, '5', 'USD'),
      row('d', 1, null),
    ])
    expect(rows.map((item) => item.pnlShare)).toEqual([1, -1, 0.5, 1, undefined])
  })
})

it('策略视角拆开同账户的已成交批次，账面总值守恒且虚拟行没有平仓或再平衡入口', () => {
  const pos = position('a1', BTC, '3', '100')
  pos.lots = [
    { id: 'alpha', direction: 'long', time: 1, qty: '2', price: '90' },
    { id: 'beta', direction: 'long', time: 2, qty: '1', price: '120' },
  ]
  const input = {
    ...base({ positions: [pos], prices: new Map([[BTC, '110']]) }),
    ownerOf: (id: string) => ({ kind: 'strategy' as const, name: id }),
  }
  const tree = buildBook(input, 'strategy')
  // 汇总行允许跨品种，数量与均价只在展开后的品种行。
  expect(tree.groups.map((g) => [g.row.main, g.row.openPnl, g.row.legs, g.row.sources])).toEqual([
    ['alpha', [{ amount: '40', currency: 'USDT' }], [], []],
    ['beta', [{ amount: '-10', currency: 'USDT' }], [], []],
  ])
  expect(tree.groups.flatMap((g) => g.children)).toMatchObject([
    {
      qty: '2',
      avgPrice: '90',
      openPnl: [{ amount: '40' }],
      mv: [{ amount: '220' }],
      legs: [],
      sources: [],
      avail: null,
    },
    {
      qty: '1',
      avgPrice: '120',
      openPnl: [{ amount: '-10' }],
      mv: [{ amount: '110' }],
      legs: [],
      sources: [],
      avail: null,
    },
  ])
  expect(buildBook(input, 'account').groups[0].children[0]).toMatchObject({ qty: '3', openPnl: [{ amount: '30' }] })
})
