// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createGateway } from '../../execution'
import { createFakeReplayPort, rawPrint } from '../../execution/test-port'
import { createLedger } from '../../ledger/ledger-store'
import { createMemoryPort } from '../../ledger/port'
import { T0 } from '../../ledger/test-data'
import type { Account, AccountSource, Order } from '../../ledger/types'
import type { CloseLeg } from './position-book'
import {
  asCloseRequest,
  availability,
  partialError,
  planClose,
  planLeg,
  runClose,
  sentText,
  uniqueLegs,
} from './position-close'

// 仓位簿的平仓、反手、全平（#349）：每条仓位去哪（Gateway / 补录成交 / 灰着）的规则，和交给真 Gateway 之后台账里真的出现平仓单。

const BTC = 'BTCUSDT.P@binance'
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

describe('一条仓位去哪', () => {
  it('回放账户（回放没结束）经 Gateway；手工、导入账户补录成交；别的灰着写原因', () => {
    const route = (id: string) => planLeg(leg(id, '3'), 'close', accounts, live)
    expect(route('replay')).toMatchObject({ route: 'gateway', side: 'sell', qty: '3' })
    expect(route('manual')).toMatchObject({ route: 'ledger' })
    expect(route('import')).toMatchObject({ route: 'ledger' })
    expect(route('old')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('回放已经结束') })
    expect(route('sim')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('模拟账户') })
    expect(route('live')).toMatchObject({ route: 'blocked', reason: expect.stringContaining('实盘') })
    expect(route('gone')).toMatchObject({ route: 'blocked', reason: '账户已归档' })
    expect(route('nobody')).toMatchObject({ route: 'blocked', reason: '没有这个账户' })
  })

  it('方向和持仓相反；空头平仓是买；反手的数量是持仓的两倍', () => {
    expect(planLeg(leg('replay', '-2.5'), 'close', accounts, live)).toMatchObject({ side: 'buy', qty: '2.5' })
    expect(planLeg(leg('replay', '2.5'), 'reverse', accounts, live)).toMatchObject({ side: 'sell', qty: '5' })
  })

  it('对冲账户的分腿、数量为 0 的不平', () => {
    expect(planLeg(leg('replay', '1', { leg: 'long' }), 'close', accounts, live)).toMatchObject({ route: 'blocked' })
    expect(planLeg(leg('replay', '0'), 'close', accounts, live)).toMatchObject({ route: 'blocked', reason: '没有持仓' })
  })

  it('选了分组行又选了它下面的子行：同一条只算一次', () => {
    const one = leg('replay', '1')
    expect(uniqueLegs([one, { ...one }, leg('manual', '1')])).toHaveLength(2)
    expect(planClose([one, one], 'close', accounts, live)).toHaveLength(1)
  })
})

describe('能不能点', () => {
  it('有一条能平就能点；全灰写第一条的原因；没有仓位、多条反手都不行', () => {
    const plans = (legs: CloseLeg[], action: 'close' | 'reverse' = 'close') => planClose(legs, action, accounts, live)
    expect(availability(plans([leg('sim', '1'), leg('replay', '1')]), 'close')).toEqual({ ok: true, why: '' })
    expect(availability(plans([leg('sim', '1'), leg('live', '1')]), 'close')).toMatchObject({
      ok: false,
      why: expect.stringContaining('模拟账户'),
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

describe('交给 Gateway', () => {
  async function setup() {
    let n = 0
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => T0 + 86_400_000,
      newId: () => `i${++n}`,
    })
    await ledger.ready
    const fake = createFakeReplayPort()
    const memory = new Map<string, string>()
    const execution = createGateway({
      ledger,
      storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
      replay: fake.port,
      specFor: (ref) =>
        ref === BTC
          ? { ref, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' }
          : null,
    })
    const start = T0 + 1000
    fake.start(1, start)
    const opened = execution.openReplayAccount({ name: '回放', currency: 'USDT', instrument: BTC })
    if (!opened.ok) throw new Error(opened.message)
    const id = opened.id!
    execution.place({ account: id, instrument: BTC, side: 'buy', type: 'market', qty: '3' }, 'ui')
    fake.feed(BTC, [rawPrint(start + 10, 100, 9)])
    const orders = () => ledger.query({ kind: 'orders', account: id }) as Order[]
    return { execution, fake, id, start, orders }
  }

  it('平仓：撤这个品种的挂单、市价卖出持仓那么多；账户不是活着的回放账户就不下', async () => {
    const { execution, id, orders } = await setup()
    execution.place({ account: id, instrument: BTC, side: 'sell', type: 'limit', qty: '1', price: '120' }, 'ui')
    const real = new Map([[id, account(id, 'replay')]])
    const plans = planClose([leg(id, '3')], 'close', real, { accountId: id })
    expect(runClose(execution, 'close', plans)).toMatchObject({ result: { ok: true }, sent: 1 })
    expect(orders().map((order) => `${order.side}/${order.type}/${order.state}/${order.qty}`)).toEqual([
      'buy/market/filled/3',
      'sell/limit/canceled/1',
      'sell/market/working/3',
    ])
    // 回放账户不是活着的：计划是灰的，runClose 什么也不下
    const dead = planClose([leg(id, '3')], 'close', real, { accountId: null })
    expect(runClose(execution, 'close', dead)).toMatchObject({ sent: 0 })
    expect(orders()).toHaveLength(3)
  })

  it('反手：市价反向两倍；锁上时被拒，台账里什么也没多', async () => {
    const { execution, id, orders } = await setup()
    const plans = planClose([leg(id, '3')], 'reverse', new Map([[id, account(id, 'replay')]]), { accountId: id })
    execution.setLocked(true)
    expect(runClose(execution, 'reverse', plans)).toMatchObject({ result: { ok: false, code: 'locked' }, sent: 0 })
    expect(orders()).toHaveLength(1)
    execution.setLocked(false)
    expect(runClose(execution, 'reverse', plans)).toMatchObject({ result: { ok: true }, sent: 1 })
    expect(orders().at(-1)).toMatchObject({ side: 'sell', type: 'market', qty: '6' })
  })

  it('提交后的话是「已提交」，不说已平', () => {
    expect(sentText('close', 1)).toContain('已提交')
    expect(sentText('close', 3)).toContain('3 条')
    expect(sentText('reverse', 1)).toContain('反手')
  })
})

describe('部分平仓的数量', () => {
  it('必须是正数且小于持仓；等于或大于持仓是全平，不算部分', () => {
    expect(partialError('1', '0.4')).toBeNull()
    expect(partialError('-1', '0.999')).toBeNull()
    expect(partialError('1', '')).toMatch(/正数/)
    expect(partialError('1', 'abc')).toMatch(/正数/)
    expect(partialError('1', '0')).toMatch(/大于 0/)
    expect(partialError('1', '1')).toMatch(/小于持仓/)
    expect(partialError('-1', '2')).toMatch(/小于持仓/)
  })
})
