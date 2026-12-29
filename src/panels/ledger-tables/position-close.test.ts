// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { rawPrint } from '@katanaview/execution/testing'
import type { Account, AccountSource, Order } from '@katanaview/ledger'
import { START, tradingEnv, type TradingEnv } from '../../execution/test-env'
import type { CloseLeg } from './position-book'
import {
  asCloseRequest,
  askedAgain,
  availability,
  partialError,
  planClose,
  planLeg,
  runClose,
  runPartial,
  sentText,
  uniqueLegs,
  untouchedText,
  orderLine,
  withPreview,
} from './position-close'
import type { ExecutionClient } from '../../execution/client'
import type { CloseOrder } from '@katanaview/market/wire/trading'

// 仓位簿的平仓、反手、全平（#349）：每条仓位去哪（Gateway / 补录成交 / 灰着）的规则，和交给服务里的真网关之后台账（镜像）里真的出现平仓单。

const BTC = 'BTCUSDT-PERP.BINANCE'
const opened: TradingEnv[] = []
afterEach(() => {
  for (const env of opened.splice(0)) env.dispose()
})
const account = (id: string, source: AccountSource, extra: Partial<Account> = {}): Account => ({
  id,
  name: `账户 ${id}`,
  source,
  currency: 'USDT',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 0,
  deletedAt: null,
  ...extra,
})
const accounts = new Map(
  [
    account('manual', 'manual'),
    account('import', 'import'),
    account('replay', 'replay'),
    account('old', 'replay'),
    account('sim', 'sim'),
    account('paper', 'paper'),
    account('live', 'live'),
    account('gone', 'manual', { archivedAt: 5 }),
  ].map((item) => [item.id, item]),
)
const leg = (accountId: string, qty: string, extra: Partial<CloseLeg> = {}): CloseLeg => ({
  accountId,
  instrument: BTC,
  leg: 'net',
  qty,
  ...extra,
})
const live = { accountId: 'replay' }

beforeAll(() => activateLocale('zh-CN'))

describe('一条仓位去哪', () => {
  it('回放账户（回放没结束）经 Gateway；手工、导入账户补录成交；别的灰着写原因', () => {
    const route = (id: string) => planLeg(leg(id, '3'), 'close', accounts, live)
    expect(route('replay')).toMatchObject({ route: 'gateway', side: 'sell', qty: '3' })
    expect(route('manual')).toMatchObject({ route: 'ledger' })
    expect(route('import')).toMatchObject({ route: 'ledger' })
    expect(route('old')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('回放已经结束') })
    expect(route('sim')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('模拟盘账户没连上') })
    expect(
      planLeg(leg('sim', '3'), 'close', accounts, { accountId: null, tradable: (a) => a.id === 'sim' }),
    ).toMatchObject({
      route: 'gateway',
      side: 'sell',
      qty: '3',
    })
    // 本机服务的模拟盘：场所装配了就经网关平，不是「实盘还没接」
    expect(
      planLeg(leg('paper', '3'), 'reverse', accounts, { accountId: null, tradable: (a) => a.id === 'paper' }),
    ).toMatchObject({ route: 'gateway', side: 'sell', qty: '6' })
    expect(route('paper')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('模拟盘场所') })
    expect(route('live')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('实盘') })
    expect(route('gone')).toMatchObject({ route: 'blocked', reason: '账户已归档' })
    expect(route('nobody')).toMatchObject({ route: 'blocked', reason: '没有这个账户' })
  })

  it('方向和仓位相反；空头平仓是买；反手的数量是仓位的两倍', () => {
    expect(planLeg(leg('replay', '-2.5'), 'close', accounts, live)).toMatchObject({ side: 'buy', qty: '2.5' })
    expect(planLeg(leg('replay', '2.5'), 'reverse', accounts, live)).toMatchObject({ side: 'sell', qty: '5' })
  })

  it('对冲账户的分腿、数量为 0 的不平', () => {
    expect(planLeg(leg('replay', '1', { leg: 'long' }), 'close', accounts, live)).toMatchObject({ route: 'blocked' })
    expect(planLeg(leg('replay', '0'), 'close', accounts, live)).toMatchObject({ route: 'blocked', reason: '没有仓位' })
  })

  it('选了分组行又选了它下面的子行：同一条只算一次', () => {
    const one = leg('replay', '1')
    expect(uniqueLegs([one, { ...one }, leg('manual', '1')])).toHaveLength(2)
    expect(planClose([one, one], 'close', accounts, live)).toHaveLength(1)
  })
})

describe('OKX 的逐份仓位与现货', () => {
  const okx = account('okx', 'sim', {
    external: { provider: 'okx', ref: 'okx:1' },
  } as Partial<Account>)
  const env = { accountId: null, tradable: () => true }
  const plan = (legs: CloseLeg[], action: 'close' | 'reverse' = 'close') =>
    planClose(legs, action, new Map([['okx', okx]]), env)
  const perp = (mode: 'cross' | 'isolated', qty: string) => leg('okx', qty, { instrument: 'BTCUSDT-PERP.OKX', mode })
  const spot = leg('okx', '2', { instrument: 'ETHUSDT.OKX' })

  it('全仓、逐仓各是一条，选了分组再选子行也不会重', () => {
    const legs = [perp('cross', '2'), perp('isolated', '-2')]
    expect(plan([...legs, ...legs]).map((item) => [item.leg.mode, item.side, item.qty])).toEqual([
      ['cross', 'sell', '2'],
      ['isolated', 'buy', '2'],
    ])
  })

  it('现货单独平要填数量；一起平时跳过、写几个没动；不能反手', () => {
    expect(plan([spot])).toMatchObject([{ spot: true, route: 'gateway' }])
    const both = plan([perp('cross', '2'), spot])
    expect(both.map((item) => item.route)).toEqual(['gateway', 'blocked'])
    expect(untouchedText(both)).toBe('现货 1 个没动')
    expect(plan([spot], 'reverse')).toMatchObject([{ route: 'blocked', reason: '现货不能反手' }])
  })

  it('照服务说的换数、列挂单；没读到的写明，请求里不带挂单', async () => {
    const order = { id: 'O1', instrument: 'BTCUSDT-PERP.OKX', side: 'buy' as const, qty: '2', price: '50000' }
    const limit: CloseOrder = { ...order, type: 'limit', outside: true }
    const sent: unknown[] = []
    const execution = {
      previewClose: async () => [
        {
          accountId: 'okx',
          instrument: 'BTCUSDT-PERP.OKX',
          books: [{ mode: 'cross', leg: 'net', qty: '3', orders: [limit] }],
        },
        { accountId: 'okx', instrument: 'ETHUSDT-PERP.OKX' },
      ],
      flatten: async (targets: unknown) => {
        sent.push(targets)
        return { ok: true }
      },
    } as unknown as ExecutionClient
    const other = leg('okx', '1', { instrument: 'ETHUSDT-PERP.OKX', mode: 'cross' })
    const legs = await withPreview(execution, [perp('cross', '2'), other])
    expect(legs).toMatchObject([
      { qty: '3', orders: [limit] },
      { qty: '1', unread: true },
    ])
    expect(orderLine(limit, { price: 1, qty: 2 })).toBe('买 2.00 @ 50,000.0 限价（不是在这里挂的）')
    expect(orderLine({ ...limit, type: 'stop', outside: undefined, contracts: true }, { price: 1, qty: 2 })).toBe(
      '买 2 张 @ 50,000.0 止盈止损',
    )
    expect(orderLine({ ...limit, type: 'stop', outside: undefined, takeProfit: '61000' }, { price: 1, qty: 2 })).toBe(
      '买 2.00 @ 50,000.0 / 61,000.0 止盈止损',
    )
    await runClose(execution, 'close', plan(legs))
    expect(sent).toMatchObject([
      [{ books: [{ seen: '3', orders: ['O1'] }] }, { books: [{ seen: '1', leg: 'net', mode: 'cross' }] }],
    ])
    expect(JSON.stringify(sent).match(/orders/g)).toHaveLength(1)
  })

  it('一批里有一份变了：平掉的去掉，变了的换成新的数', () => {
    const other = leg('okx', '1', { instrument: 'ETHUSDT-PERP.OKX', mode: 'cross' })
    const again = askedAgain([perp('cross', '2'), other], {
      ok: false,
      code: 'position',
      message: '',
      legs: [
        {
          accountId: 'okx',
          instrument: 'BTCUSDT-PERP.OKX',
          ok: false,
          message: '',
          ask: { kind: 'books', books: [{ mode: 'cross', leg: 'net', qty: '3', orders: [] }] },
        },
        { accountId: 'okx', instrument: 'ETHUSDT-PERP.OKX', ok: true, message: '' },
      ],
    })
    expect(again).toEqual([{ ...perp('cross', '3'), orders: [] }])
  })
})

describe('能不能点', () => {
  it('有一条能平就能点；全灰写第一条的原因；没有仓位、多条反手都不行', () => {
    const plans = (legs: CloseLeg[], action: 'close' | 'reverse' = 'close') => planClose(legs, action, accounts, live)
    expect(availability(plans([leg('sim', '1'), leg('replay', '1')]), 'close')).toEqual({ ok: true, why: '' })
    expect(availability(plans([leg('sim', '1'), leg('live', '1')]), 'close')).toMatchObject({
      ok: false,
      why: expect.stringContaining('模拟盘账户没连上'),
    })
    expect(availability([], 'close').ok).toBe(false)
    expect(availability(plans([leg('replay', '1'), leg('manual', '1')], 'reverse'), 'reverse')).toMatchObject({
      ok: false,
      why: '反手一次只能反一条仓位',
    })
    expect(availability(plans([leg('replay', '1')], 'reverse'), 'reverse').ok).toBe(true)
  })

  it('确认框的参数：形状不对不认', () => {
    expect(asCloseRequest({ action: 'close', legs: [leg('replay', '1')] })).toEqual({
      action: 'close',
      legs: [leg('replay', '1')],
    })
    expect(asCloseRequest({ action: 'sell', legs: [] })).toBeNull()
    expect(asCloseRequest(null)).toBeNull()
  })
})

describe('交给服务里的网关', () => {
  async function setup() {
    const env = await tradingEnv({
      specs: {
        [BTC]: { ref: BTC, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
      },
    })
    opened.push(env)
    const id = await env.openReplay({ instrument: BTC })
    await env.client.place({ account: id, instrument: BTC, side: 'buy', type: 'market', qty: '3' })
    env.fake.feed(BTC, [rawPrint(START + 10, 100, 9)])
    await env.settle()
    const orders = () => env.ledger.query({ kind: 'orders', account: id }) as Order[]
    return { execution: env.client, ledger: env.ledger, settle: env.settle, id, orders }
  }

  it('部分平仓保留挂单，按只减仓交给网关，剩余可平不足不会反手', async () => {
    const { execution, ledger, id, orders, settle } = await setup()
    const plan = planLeg(leg(id, '3'), 'close', new Map([[id, account(id, 'replay')]]), { accountId: id })
    expect(
      (await execution.place({ account: id, instrument: BTC, side: 'sell', type: 'limit', qty: '2', price: '120' })).ok,
    ).toBe(true)
    // 仓位 3，其他挂单已占用 2。输入的 2 小于总持仓，但不再有足够的可平量。
    expect(await runPartial({ execution, ledger }, plan, '2')).toMatchObject({ ok: false, code: 'position' })
    expect((await runPartial({ execution, ledger }, plan, '1')).ok).toBe(true)
    await settle()
    expect(orders().slice(1)).toMatchObject([
      { accountId: id, instrument: BTC, side: 'sell', type: 'limit', qty: '2', state: 'working' },
      { accountId: id, instrument: BTC, side: 'sell', type: 'market', qty: '1', state: 'working' },
    ])
  })

  it('平仓：撤这个品种的挂单、市价卖出仓位那么多；账户不是活着的回放账户就不下', async () => {
    const { execution, id, orders, settle } = await setup()
    await execution.place({ account: id, instrument: BTC, side: 'sell', type: 'limit', qty: '1', price: '120' })
    const real = new Map([[id, account(id, 'replay')]])
    const plans = planClose([leg(id, '3')], 'close', real, { accountId: id })
    expect(await runClose(execution, 'close', plans)).toMatchObject({ result: { ok: true }, sent: 1 })
    await settle()
    expect(orders().map((order) => `${order.side}/${order.type}/${order.state}/${order.qty}`)).toEqual([
      'buy/market/filled/3',
      'sell/limit/canceled/1',
      'sell/market/working/3',
    ])
    // 回放账户不是活着的：计划是灰的，runClose 什么也不下
    const dead = planClose([leg(id, '3')], 'close', real, { accountId: null })
    expect(await runClose(execution, 'close', dead)).toMatchObject({ sent: 0 })
    expect(orders()).toHaveLength(3)
  })

  it('反手：市价反向两倍；锁上时被拒（反手会开出反向的仓），台账里什么也没多', async () => {
    const { execution, id, orders, settle } = await setup()
    const plans = planClose([leg(id, '3')], 'reverse', new Map([[id, account(id, 'replay')]]), { accountId: id })
    await execution.setLocked(true)
    expect(await runClose(execution, 'reverse', plans)).toMatchObject({
      result: { ok: false, code: 'locked' },
      sent: 0,
    })
    await settle()
    expect(orders()).toHaveLength(1)
    await execution.setLocked(false)
    expect(await runClose(execution, 'reverse', plans)).toMatchObject({ result: { ok: true }, sent: 1 })
    await settle()
    expect(orders().at(-1)).toMatchObject({ side: 'sell', type: 'market', qty: '6' })
  })

  it('提交后的话是「已提交」，不说已平', () => {
    expect(sentText('close', 1)).toContain('已提交')
    expect(sentText('close', 3)).toContain('3 条')
    expect(sentText('reverse', 1)).toContain('反手')
  })
})

describe('部分平仓的数量', () => {
  it('必须是正数且小于仓位；等于或大于仓位是全平，不算部分', () => {
    expect(partialError('1', '0.4')).toBeNull()
    expect(partialError('-1', '0.999')).toBeNull()
    expect(partialError('1', '')).toMatch(/正数/)
    expect(partialError('1', 'abc')).toMatch(/正数/)
    expect(partialError('1', '0')).toMatch(/大于 0/)
    expect(partialError('1', '1')).toMatch(/小于仓位/)
    expect(partialError('-1', '2')).toMatch(/小于仓位/)
  })
})
