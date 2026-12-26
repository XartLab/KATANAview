// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  type InstrumentInput,
  type Account,
  type Order,
  createLedger,
  type Ledger,
  createMemoryPort,
} from '@katanaview/ledger'
import { T0, why, messageContaining } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import type { MarginRules } from './margin-rules.ts'
import { createFakeReplayPort, rawPrint } from './test-port.ts'
import type { OrderRequest } from './types.ts'

// 永续合约的保证金模式与杠杆在 Execution Gateway 里的行为（决策记录 0026）：改杠杆、改保证金模式的规则，下单按可用保证金校验，
// 持仓带杠杆与保证金，现货不受影响。回放用测试自己放的逐笔成交，最小价位 1；手算的结果写在用例注释里。
// 默认规则（表里没有 't' 这个场所）：全仓、20 倍、最大 20 倍、维持保证金率 0.4%；要更大杠杆的用例注入 RULES_125。

const PERP = 'PERP@t'
const SPOT = 'SPOT@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
  [SPOT]: { ref: SPOT, kind: 'spot', base: 'S', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const RULES_125: MarginRules = {
  maxLeverage: 125,
  defaultLeverage: 20,
  defaultMode: 'cross',
  brackets: [{ upTo: null, rate: '0.004', cum: '0' }],
}
const START = T0 + 1000
const t = (ms: number) => START + ms

async function setup(options: { rules?: MarginRules; cash?: string | null; instrument?: string } = {}) {
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => `l${Math.random().toString(16).slice(2, 10)}${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const fake = createFakeReplayPort()
  let ids = 0
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    marginRulesFor: options.rules ? () => options.rules! : undefined,
    newId: () => `g${++ids}x${Math.random().toString(16).slice(2, 10)}`,
    riskPollMs: 0,
  })
  fake.start(1, START)
  const instrument = options.instrument ?? PERP
  const cash = options.cash === undefined ? '10000' : options.cash
  const opened = gateway.openReplayAccount({
    name: '回放',
    currency: 'USDT',
    instrument,
    ...(cash === null ? {} : { initialCash: cash }),
  })
  if (!opened.ok) throw new Error(why(opened))
  return { ledger, gateway, fake, account: opened.id! }
}

const limit = (
  account: string,
  side: 'buy' | 'sell',
  qty: string,
  price: string,
  extra: Partial<OrderRequest> = {},
): OrderRequest => ({ account, instrument: PERP, side, type: 'limit', qty, price, ...extra })
const market = (account: string, side: 'buy' | 'sell', qty: string): OrderRequest => ({
  account,
  instrument: PERP,
  side,
  type: 'market',
  qty,
})
const accountOf = (ledger: Ledger): Account => (ledger.query({ kind: 'accounts' }) as Account[])[0]
const live = (ledger: Ledger) =>
  (ledger.query({ kind: 'orders' }) as Order[]).filter((o) => o.state === 'working' || o.state === 'partial')

/** 最新价 100 时下一张限价买单 qty @100，挂着；成交：价 99 穿过 100 → 按 100 成交；最新价变成 99。 */
async function holdLong(env: Awaited<ReturnType<typeof setup>>, qty: string, at = 10) {
  env.fake.feed(PERP, [rawPrint(t(at - 1), 100, 1)])
  expect(env.gateway.place(limit(env.account, 'buy', qty, '100'), 'ui')).toMatchObject({ ok: true })
  env.fake.feed(PERP, [rawPrint(t(at), 99, Number(qty))])
}

describe('改杠杆、改保证金模式', () => {
  it('没记过就是规则的默认（全仓 20x）；改了记在账户上（按品种），读出来 custom 为真', async () => {
    const { ledger, gateway, account } = await setup()
    expect(gateway.margin.setting(account, PERP)).toMatchObject({ mode: 'cross', leverage: 20, custom: false })
    expect(accountOf(ledger).margin ?? []).toEqual([])
    expect(gateway.setLeverage(account, PERP, 10, 'ui')).toMatchObject({ ok: true })
    expect(accountOf(ledger).margin).toEqual([{ instrument: PERP, mode: 'cross', leverage: 10 }])
    expect(gateway.setMarginMode(account, PERP, 'isolated', 'ui')).toMatchObject({ ok: true })
    expect(accountOf(ledger).margin).toEqual([{ instrument: PERP, mode: 'isolated', leverage: 10 }])
    expect(gateway.margin.setting(account, PERP)).toMatchObject({ mode: 'isolated', leverage: 10, custom: true })
    // 改成和现在一样：不写
    const rev = accountOf(ledger).rev
    expect(gateway.setLeverage(account, PERP, 10, 'ui')).toMatchObject({
      ok: true,
      message: messageContaining('已经是'),
    })
    expect(accountOf(ledger).rev).toBe(rev)
  })

  it('杠杆要是 1 到规则最大值的整数；超出、小数、不是数字都拒', async () => {
    const { ledger, gateway, account } = await setup()
    for (const bad of [0, -1, 1.5, 21, Number.NaN, '10' as unknown as number]) {
      expect(gateway.setLeverage(account, PERP, bad, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(accountOf(ledger).margin ?? []).toEqual([])
    expect(gateway.setMarginMode(account, PERP, 'both' as never, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(gateway.setLeverage(account, PERP, 20, 'ui')).toMatchObject({ ok: true })
    // 规则给到 125 倍就能设 125
    const big = await setup({ rules: RULES_125 })
    expect(big.gateway.setLeverage(big.account, PERP, 125, 'ui')).toMatchObject({ ok: true })
    expect(big.gateway.setLeverage(big.account, PERP, 126, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('有仓位不能切换保证金模式；有挂单也不能；平仓撤单之后可以。杠杆有仓位时可以改', async () => {
    const env = await setup()
    const { gateway, account } = env
    await holdLong(env, '5')
    const withPosition = gateway.setMarginMode(account, PERP, 'isolated', 'ui')
    expect(withPosition).toMatchObject({ ok: false, code: 'position' })
    expect(why(withPosition as Parameters<typeof why>[0])).toContain('仓位')
    expect(gateway.margin.setting(account, PERP)?.mode).toBe('cross')
    expect(gateway.setLeverage(account, PERP, 10, 'ui')).toMatchObject({ ok: true })

    gateway.close(account, PERP, 'ui')
    env.fake.feed(PERP, [rawPrint(t(20), 100, 9)])
    // 平掉了，还剩一张挂单
    gateway.place(limit(account, 'buy', '1', '50'), 'ui')
    const withOrder = gateway.setMarginMode(account, PERP, 'isolated', 'ui')
    expect(withOrder).toMatchObject({ ok: false, code: 'position' })
    expect(why(withOrder as Parameters<typeof why>[0])).toContain('挂单')
    gateway.cancelAll(account, undefined, 'ui')
    expect(gateway.setMarginMode(account, PERP, 'isolated', 'ui')).toMatchObject({ ok: true })
  })

  it('受全局交易锁和 actor 约束：锁着拒，Agent 直接调拒，台账里什么也没改', async () => {
    const { ledger, gateway, account } = await setup()
    gateway.setLocked(true)
    expect(gateway.setLeverage(account, PERP, 25, 'ui')).toMatchObject({ ok: false, code: 'locked' }) // 提高杠杆：增加敞口
    expect(gateway.setMarginMode(account, PERP, 'isolated', 'ui')).toMatchObject({ ok: false, code: 'locked' })
    gateway.setLocked(false)
    expect(gateway.setLeverage(account, PERP, 10, 'agent' as never)).toMatchObject({ ok: false, code: 'actor' })
    expect(gateway.setMarginMode(account, PERP, 'isolated', 'agent' as never)).toMatchObject({
      ok: false,
      code: 'actor',
    })
    expect(accountOf(ledger).margin ?? []).toEqual([])
  })

  it('只有 Gateway 写得了：界面和 Agent 的台账动作不能记保证金设置', async () => {
    const { ledger, account } = await setup()
    const patch = { margin: { instrument: PERP, mode: 'isolated' as const, leverage: 5 } }
    expect(ledger.action({ type: 'account.update', account, patch }, 'ui')).toMatchObject({ ok: false })
    expect(ledger.action({ type: 'account.update', account, patch }, 'agent')).toMatchObject({ ok: false })
    expect(accountOf(ledger).margin ?? []).toEqual([])
  })

  it('手工账户没有场所、没有杠杆可改；账户不存在、品种不认得都拒并说明', async () => {
    const { ledger, gateway } = await setup()
    const manual = ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui')
    expect(manual.ok).toBe(true)
    expect(gateway.setLeverage(manual.ok ? manual.id! : '', PERP, 10, 'ui')).toMatchObject({ ok: false, code: 'venue' })
    expect(gateway.setLeverage('nope', PERP, 10, 'ui')).toMatchObject({ ok: false, code: 'account' })
    const env = await setup()
    expect(env.gateway.setLeverage(env.account, 'NOPE@t', 10, 'ui')).toMatchObject({ ok: false, code: 'unknown' })
  })

  it('现货没有杠杆和保证金模式：改杠杆拒，读设置是 null，仓位上没有保证金', async () => {
    const env = await setup({ instrument: SPOT })
    expect(env.gateway.setLeverage(env.account, SPOT, 3, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.setMarginMode(env.account, SPOT, 'isolated', 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.margin.setting(env.account, SPOT)).toBeNull()
    env.gateway.place(
      { account: env.account, instrument: SPOT, side: 'buy', type: 'limit', qty: '2', price: '100' },
      'ui',
    )
    env.fake.feed(SPOT, [rawPrint(t(10), 99, 2)])
    expect(env.gateway.positions(env.account)).toMatchObject([{ instrument: SPOT, qty: '2', margin: null }])
  })
})

describe('账户的保证金读数带维持保证金与浮动盈亏的合计（账户条的保证金余量要它）', () => {
  it('持有 150 @100、最新价 99：浮亏 150，维持保证金等于这个仓位自己的那一份；没有仓位两项都是 0', async () => {
    const env = await setup()
    expect(env.gateway.margin.account(env.account)).toMatchObject({ maintenance: '0', unrealized: '0' })
    await holdLong(env, '150')
    const row = env.gateway.positions(env.account).find((item) => item.instrument === PERP)
    expect(env.gateway.margin.account(env.account)).toMatchObject({
      unrealized: '-150',
      maintenance: row?.margin?.maintenanceMargin,
    })
    expect(row?.margin?.maintenanceMargin).toMatch(/^\d/)
  })
})

describe('降低杠杆要有足够保证金；提高杠杆不能让逐仓当场越过强平价', () => {
  it('全仓：持有 150 @100（20x，占 750），最新价 99 浮亏 150；降到 2x 占 7,500 够，降到 1x 占 15,000 不够就拒', async () => {
    const env = await setup()
    await holdLong(env, '150')
    expect(env.gateway.margin.account(env.account)).toMatchObject({ crossMargin: '750', available: '9100' })
    // 2x：可用 = 10,000 − 150 − 7,500 = 2,350 ≥ 0
    expect(env.gateway.setLeverage(env.account, PERP, 2, 'ui')).toMatchObject({ ok: true })
    expect(env.gateway.margin.account(env.account)).toMatchObject({ crossMargin: '7500', available: '2350' })
    // 1x：可用 = 10,000 − 150 − 15,000 = −5,150 < 0，比现在更差 → 拒，设置不变
    const refused = env.gateway.setLeverage(env.account, PERP, 1, 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'margin' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('保证金不够')
    expect(env.gateway.margin.setting(env.account, PERP)?.leverage).toBe(2)
    // 提高回去永远放行
    expect(env.gateway.setLeverage(env.account, PERP, 20, 'ui')).toMatchObject({ ok: true })
  })

  it('没有仓位和挂单时，降到 1x 也行（没有东西要多押）', async () => {
    const { gateway, account } = await setup()
    expect(gateway.setLeverage(account, PERP, 1, 'ui')).toMatchObject({ ok: true })
  })

  it('逐仓：持有 150 @100、20x（保证金 750，强平价 95.38），提高到 125x 保证金只剩 120，强平价 99.60 已被最新价 99 越过 → 拒', async () => {
    const env = await setup({ rules: RULES_125 })
    expect(env.gateway.setMarginMode(env.account, PERP, 'isolated', 'ui')).toMatchObject({ ok: true })
    await holdLong(env, '150')
    // 逐仓 20x：P = (15,000 − 750) / (150 × 0.996) = 14,250 / 149.4 = 95.38，按多头向上取到最小价位 1 → 96
    expect(env.gateway.positions(env.account)[0].margin).toMatchObject({
      mode: 'isolated',
      leverage: 20,
      liquidationPrice: '96',
    })
    // 125x：保证金 15,000 ÷ 125 = 120；P = (15,000 − 120) / 149.4 = 99.60 > 最新价 99
    const refused = env.gateway.setLeverage(env.account, PERP, 125, 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'margin' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('强平价')
    // 100x：保证金 150；P = (15,000 − 150) / 149.4 = 99.40 也越过 → 拒；50x：保证金 300，P = 14,700 / 149.4 = 98.39 < 99 → 放行
    expect(env.gateway.setLeverage(env.account, PERP, 100, 'ui')).toMatchObject({ ok: false, code: 'margin' })
    expect(env.gateway.setLeverage(env.account, PERP, 50, 'ui')).toMatchObject({ ok: true })
  })
})

describe('下单按可用保证金校验', () => {
  it('开仓所需保证金超过可用保证金就拒：钱包 1,000、10x，限价买 100 @100 押 1,000 刚好，101 个就不够', async () => {
    const { gateway, account, ledger } = await setup({ cash: '1000' })
    gateway.setLeverage(account, PERP, 10, 'ui')
    const refused = gateway.place(limit(account, 'buy', '101', '100'), 'ui')
    expect(refused).toMatchObject({ ok: false, code: 'margin' })
    expect(why(refused as Parameters<typeof why>[0])).toContain('保证金不够')
    expect(why(refused as Parameters<typeof why>[0])).toContain('全仓 10x')
    expect(live(ledger)).toHaveLength(0)
    expect(gateway.place(limit(account, 'buy', '100', '100'), 'ui')).toMatchObject({ ok: true })
  })

  it('挂单冻结保证金：20x 下挂买 150 @100 冻结 750；再挂 100 @100 要 500，可用只剩 250 → 拒；撤了第一张就行', async () => {
    const { gateway, account } = await setup({ cash: '1000' })
    const first = gateway.place(limit(account, 'buy', '150', '100'), 'ui')
    expect(first).toMatchObject({ ok: true })
    expect(gateway.margin.account(account)).toMatchObject({ reserved: '750', available: '250' })
    expect(gateway.place(limit(account, 'buy', '100', '100'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
    gateway.cancel(first.ok ? first.id! : '', 'ui')
    expect(gateway.place(limit(account, 'buy', '100', '100'), 'ui')).toMatchObject({ ok: true })
  })

  it('括号单：入场一张的保证金，止盈止损是出场单不额外冻结', async () => {
    const { gateway, account } = await setup({ cash: '1000' })
    // 买 100 @100，20x，押 500；止盈 110、止损 95 都是反向的出场单
    expect(
      gateway.place(limit(account, 'buy', '100', '100', { takeProfit: '110', stopLoss: '95' }), 'ui'),
    ).toMatchObject({
      ok: true,
    })
    expect(gateway.margin.account(account)).toMatchObject({ reserved: '500', available: '500' })
  })

  it('市价单：有最新价就用它预检，限价单照常', async () => {
    const { gateway, account, fake } = await setup()
    expect(gateway.place(limit(account, 'buy', '1', '100'), 'ui')).toMatchObject({ ok: true })
    // 有了最新价 100：市价买 4,000 个要押 20,000 > 可用（挂单冻结了 5）
    fake.feed(PERP, [rawPrint(t(5), 100, 1)])
    expect(gateway.place(market(account, 'buy', '4000'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
    expect(gateway.place(market(account, 'buy', '100'), 'ui')).toMatchObject({ ok: true })
  })

  it('市价单下单时还没有最新价：不拒（回放刚开就能下），第一笔成交前按那一笔的价补检，够就成交', async () => {
    const { gateway, account, fake, ledger } = await setup()
    // 没有最新价：预检算不出，放行
    expect(gateway.check(market(account, 'buy', '100'))).toMatchObject({ ok: true })
    const placed = gateway.place(market(account, 'buy', '100'), 'ui')
    expect(placed).toMatchObject({ ok: true })
    expect(live(ledger)).toHaveLength(1)
    // 第一笔成交 100：要押 100×100÷20 = 500 ≤ 10,000，成交
    fake.feed(PERP, [rawPrint(t(5), 100, 1000)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '100' }])
    expect(live(ledger)).toHaveLength(0)
  })

  it('市价单下单时没有最新价、第一笔成交时保证金不够：撤单并写原因，不成交；功能不在时会成交', async () => {
    const { gateway, account, fake, ledger } = await setup()
    // 买 4,000 @100 要押 20,000 > 10,000
    expect(gateway.place(market(account, 'buy', '4000'), 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(5), 100, 100000)])
    expect(gateway.positions(account)).toEqual([])
    const orders = ledger.query({ kind: 'orders' }) as Order[]
    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({ state: 'canceled' })
    expect(orders[0].comment).toContain('成交前补检保证金')
    expect(orders[0].comment).toContain('保证金不够')
  })

  it('补检对开空也一样：没有最新价时卖出（空仓上是开仓）同样延到成交前；有了价以后下单时就预检', async () => {
    const env = await setup()
    const { gateway, account, fake } = env
    expect(gateway.place(market(account, 'sell', '4000'), 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(5), 100, 100000)])
    expect(gateway.positions(account)).toEqual([])
    // 有了价以后，同样的单下单时就被拒（预检），不进场所
    expect(gateway.place(market(account, 'sell', '4000'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
  })

  it('减仓、平仓、反手从不被保证金拦：账户浮亏到可用保证金为负，平仓照样放行，新的开仓被拒', async () => {
    const env = await setup({ cash: '1000' })
    const { gateway, account, fake } = env
    // 买 200 @100（20x，押 1,000 = 全部），最新价 99：浮亏 200，可用 = 1,000 − 200 − 1,000 = −200
    await holdLong(env, '200')
    expect(gateway.margin.account(account)?.available).toBe('-200')
    expect(gateway.place(limit(account, 'buy', '1', '90'), 'ui')).toMatchObject({ ok: false, code: 'margin' })
    // 减仓的限价卖单放行
    expect(gateway.place(limit(account, 'sell', '50', '120'), 'ui')).toMatchObject({ ok: true })
    // 反手：卖 400，持仓从多 200 变空 200，绝对值没变，不多押
    expect(gateway.reverse(account, PERP, 'ui')).toMatchObject({ ok: true })
    fake.feed(PERP, [rawPrint(t(20), 99, 999)])
    expect(gateway.positions(account)).toMatchObject([{ qty: '-200' }])
    expect(gateway.close(account, PERP, 'ui')).toMatchObject({ ok: true })
  })

  it('改单：把量改大超出保证金就拒，改小或不变放行', async () => {
    const { gateway, account, ledger } = await setup({ cash: '1000' })
    const placed = gateway.place(limit(account, 'buy', '100', '100'), 'ui')
    const id = placed.ok ? placed.id! : ''
    expect(gateway.amend(id, { qty: '300' }, 'ui')).toMatchObject({ ok: false, code: 'margin' })
    // 改价：100 个 @300 要押 100 × 300 ÷ 20 = 1,500 > 1,000
    expect(gateway.amend(id, { price: '300' }, 'ui')).toMatchObject({ ok: false, code: 'margin' })
    expect(live(ledger)[0]).toMatchObject({ qty: '100', price: '100' })
    expect(gateway.amend(id, { qty: '50' }, 'ui')).toMatchObject({ ok: true })
    expect(gateway.amend(id, { price: '90' }, 'ui')).toMatchObject({ ok: true })
  })

  it('Agent 的待确认订单：提交时按保证金预检，接受时重新校验——中途保证金被占了，接受就拒并记下原因', async () => {
    const { gateway, account } = await setup({ cash: '1000' })
    expect(gateway.submitPending(limit(account, 'buy', '1000', '100'), '太大', 'script:t')).toMatchObject({
      ok: false,
      code: 'margin',
    })
    const queued = gateway.submitPending(limit(account, 'buy', '100', '100'), '合适', 'script:t')
    expect(queued.ok).toBe(true)
    // 用户自己先下了一张，把保证金占光
    expect(gateway.place(limit(account, 'buy', '150', '100'), 'ui')).toMatchObject({ ok: true })
    const accepted = gateway.acceptPending(queued.ok ? queued.id! : '')
    expect(accepted).toMatchObject({ ok: false, code: 'margin' })
    expect(gateway.store.state.pending[0]).toMatchObject({ state: 'rejected' })
  })

  it('dry-run（check）也带保证金校验，且不写任何东西', async () => {
    const { gateway, account, ledger } = await setup({ cash: '1000' })
    expect(gateway.check(limit(account, 'buy', '1000', '100'))).toMatchObject({ ok: false, code: 'margin' })
    expect(gateway.check(limit(account, 'buy', '10', '100'))).toMatchObject({ ok: true })
    expect(live(ledger)).toHaveLength(0)
  })

  it('开账户没填起始资金：不检查保证金（没有钱包余额可比，同决策记录 0017），读数里标 fundsKnown: false', async () => {
    const { gateway, account } = await setup({ cash: null })
    expect(gateway.place(limit(account, 'buy', '1000000', '100'), 'ui')).toMatchObject({ ok: true })
    expect(gateway.margin.account(account)).toMatchObject({ fundsKnown: false, balance: null, available: null })
  })
})

describe('现货、A 股没有杠杆：行为不变', () => {
  it('现货账户记了起始资金，下单也不按保证金查（买 100 万的现货，钱包只有 1,000，照样放行，跟以前一样）', async () => {
    const env = await setup({ instrument: SPOT, cash: '1000' })
    const request = {
      account: env.account,
      instrument: SPOT,
      side: 'buy' as const,
      type: 'limit' as const,
      qty: '10000',
      price: '100',
    }
    expect(env.gateway.check(request)).toMatchObject({ ok: true })
    expect(env.gateway.place(request, 'ui')).toMatchObject({ ok: true })
    expect(await env.gateway.margin.estimate(request)).toMatchObject({ ok: false, code: 'invalid' })
    env.fake.feed(SPOT, [rawPrint(t(10), 99, 10000)])
    expect(env.gateway.positions(env.account)).toMatchObject([{ qty: '10000', margin: null }])
  })

  it('币本位、期货等别的合约种类这一版也不查（只有 U 本位线性合约有保证金）', async () => {
    const specs: Record<string, InstrumentInput> = {
      'INV@t': {
        ref: 'INV@t',
        kind: 'inverse',
        base: 'B',
        quote: 'USD',
        tickSize: '1',
        contractSize: '100',
        qtyStep: '0',
      },
    }
    let counter = 0
    const ledger = createLedger({
      open: () => Promise.resolve(createMemoryPort()),
      now: () => T0 + 24 * 3600_000,
      newId: () => `l${++counter}x${Math.random().toString(16).slice(2, 10)}`,
    })
    await ledger.ready
    const fake = createFakeReplayPort()
    const gateway = createGateway({
      ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: fake.port,
      specFor: (ref) => specs[ref] ?? null,
      riskPollMs: 0,
    })
    fake.start(1, START)
    const opened = gateway.openReplayAccount({ name: 'x', currency: 'USD', instrument: 'INV@t', initialCash: '10' })
    const id = opened.ok ? opened.id! : ''
    expect(
      gateway.place({ account: id, instrument: 'INV@t', side: 'buy', type: 'limit', qty: '1000', price: '100' }, 'ui'),
    ).toMatchObject({ ok: true })
    expect(gateway.setLeverage(id, 'INV@t', 5, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('仓位带杠杆和保证金；预估', () => {
  it('成交后仓位上有模式、杠杆、名义价值、占用保证金、维持保证金、预估强平价（全仓）', async () => {
    const env = await setup()
    await holdLong(env, '150')
    // 持有 150 @100，最新价 99，20x 全仓，钱包 10,000
    // 名义价值 150 × 99 = 14,850；占用保证金 150 × 100 ÷ 20 = 750；维持保证金 14,850 × 0.004 = 59.4
    // 强平价 = (15,000 − 10,000) / (150 × 0.996) = 5,000 / 149.4 = 33.47，多头向上取到最小价位 1 → 34
    expect(env.gateway.positions(env.account)).toMatchObject([
      {
        qty: '150',
        avgPrice: '100',
        last: '99',
        unrealized: { currency: 'USDT', amount: '-150' },
        margin: {
          mode: 'cross',
          leverage: 20,
          notional: '14850',
          initialMargin: '750',
          maintenanceMargin: '59.4',
          liquidationPrice: '34',
        },
      },
    ])
    // 可用保证金 = 10,000 − 150 − 750 = 9,100；权益 = 10,000 − 150
    expect(env.gateway.margin.account(env.account)).toMatchObject({
      balance: '10000',
      equity: '9850',
      crossMargin: '750',
      isolatedMargin: '0',
      reserved: '0',
      available: '9100',
    })
  })

  it('逐仓和全仓分开：同一个仓位逐仓只押自己那份，强平价更近；改杠杆后读数跟着变', async () => {
    const env = await setup()
    env.gateway.setMarginMode(env.account, PERP, 'isolated', 'ui')
    await holdLong(env, '150')
    // 逐仓 20x：保证金 750，P = (15,000 − 750) / 149.4 = 95.38 → 向上取 96；可用 = 10,000 − 750（浮亏在逐仓保证金里消化）
    expect(env.gateway.positions(env.account)[0].margin).toMatchObject({
      mode: 'isolated',
      initialMargin: '750',
      liquidationPrice: '96',
    })
    expect(env.gateway.margin.account(env.account)).toMatchObject({ isolatedMargin: '750', available: '9250' })
    env.gateway.setLeverage(env.account, PERP, 10, 'ui')
    // 10x：保证金 1,500，P = 13,500 / 149.4 = 90.36 → 91
    expect(env.gateway.positions(env.account)[0].margin).toMatchObject({
      leverage: 10,
      initialMargin: '1500',
      liquidationPrice: '91',
    })
  })

  it('下单前预估：名义价值、要押的保证金、成交后的可用保证金和强平价（不下单）', async () => {
    const { gateway, account, ledger } = await setup()
    // 空仓限价买 150 @100，20x 全仓：名义价值 15,000，押 750，成交后可用 10,000 − 750 = 9,250，强平价 33.47 → 34
    expect(await gateway.margin.estimate(limit(account, 'buy', '150', '100'))).toMatchObject({
      notional: '15000',
      initialMargin: '750',
      fees: [],
      availableBefore: '10000',
      after: { available: '9250', positions: [{ qty: '150', liquidationPrice: '34', crossPeers: 0 }] },
    })
    expect(live(ledger)).toHaveLength(0)
    // 市价单还没有最新价：没法估
    expect(await gateway.margin.estimate(market(account, 'buy', '1'))).toMatchObject({ ok: false, code: 'margin' })
  })

  it('预估把已有仓位合并进去：已持有 150 @100，再买 150，强平价按合并后的仓位算', async () => {
    const env = await setup()
    await holdLong(env, '150')
    // 最新价 99，限价 120 是吃单，按 99 成交：合并后 300 @99.5，强平价 = (29,850 − 10,000) / (300 × 0.996) = 66.43 → 67
    expect(await env.gateway.margin.estimate(limit(env.account, 'buy', '150', '120'))).toMatchObject({
      notional: '14850',
      initialMargin: '742.5',
      after: { positions: [{ qty: '300', liquidationPrice: '67' }] },
    })
  })
})

describe('Agent 只能提交待确认的改杠杆 / 改保证金模式', () => {
  it('提交后进待确认队列，人接受才真改；拒绝则不改', async () => {
    const { gateway, account, ledger } = await setup()
    const queued = gateway.submitPendingMargin(
      { kind: 'leverage', account, instrument: PERP, leverage: 5 },
      '风险太大，降一降',
      'script:t',
    )
    expect(queued).toMatchObject({ ok: true })
    expect(gateway.store.state.pending).toMatchObject([{ kind: 'margin', state: 'pending', note: '风险太大，降一降' }])
    expect(accountOf(ledger).margin ?? []).toEqual([])
    expect(gateway.acceptPending(queued.ok ? queued.id! : '')).toMatchObject({ ok: true })
    expect(accountOf(ledger).margin).toEqual([{ instrument: PERP, mode: 'cross', leverage: 5 }])
    expect(gateway.store.state.pending[0]).toMatchObject({ state: 'accepted' })

    const other = gateway.submitPendingMargin(
      { kind: 'mode', account, instrument: PERP, mode: 'isolated' },
      '',
      'script:t',
    )
    expect(gateway.rejectPending(other.ok ? other.id! : '')).toMatchObject({ ok: true })
    expect(accountOf(ledger).margin).toEqual([{ instrument: PERP, mode: 'cross', leverage: 5 }])
  })

  it('提交时先校验、锁着时拒；接受时重新校验——提交后有了仓位，切模式的请求接受就拒', async () => {
    const env = await setup()
    const { gateway, account } = env
    expect(
      gateway.submitPendingMargin({ kind: 'leverage', account, instrument: PERP, leverage: 999 }, '', 'script:t'),
    ).toMatchObject({ ok: false, code: 'invalid' })
    gateway.setLocked(true)
    expect(
      gateway.submitPendingMargin({ kind: 'leverage', account, instrument: PERP, leverage: 25 }, '', 'script:t'),
    ).toMatchObject({ ok: false, code: 'locked' })
    gateway.setLocked(false)
    const queued = gateway.submitPendingMargin(
      { kind: 'mode', account, instrument: PERP, mode: 'isolated' },
      '',
      'script:t',
    )
    expect(queued.ok).toBe(true)
    gateway.setLocked(true)
    expect(gateway.acceptPending(queued.ok ? queued.id! : '')).toMatchObject({ ok: false, code: 'locked' })
    gateway.setLocked(false)
    await holdLong(env, '5')
    expect(gateway.acceptPending(queued.ok ? queued.id! : '')).toMatchObject({ ok: false, code: 'position' })
    expect(gateway.store.state.pending[0]).toMatchObject({ state: 'rejected' })
    expect(gateway.margin.setting(account, PERP)?.mode).toBe('cross')
  })
})
