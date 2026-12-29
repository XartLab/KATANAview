// SPDX-License-Identifier: AGPL-3.0-only
import { rawPrint } from '@katanaview/execution/testing'
import type { Order } from '@katanaview/ledger'
import { afterEach, beforeAll, expect, it, vi } from 'vite-plus/test'
import { publishCapabilities } from '../connections/connect/connection-capabilities'
import { START, tradingEnv, type TradingEnv } from '../execution/test-env'
import { activateLocale } from '../i18n/i18n'
import { createConsoleController } from '../workspace/store'
import { connectTestAgent } from './test-agent'

const ref = 'ETHUSDT.OKX'
let env: TradingEnv
beforeAll(() => activateLocale('zh-CN'))
afterEach(() => env?.dispose())

async function setup() {
  const tapes = new Set<(prints: ReturnType<typeof rawPrint>[]) => void>()
  let now = START
  env = await tradingEnv({
    now: () => now,
    specs: {
      [ref]: { ref, kind: 'spot', base: 'ETH', quote: 'USDT', tickSize: '0.01', contractSize: '1', qtyStep: '0.001' },
    },
    paper: {
      feed: {
        now: () => now,
        tape: (_, cb) => {
          tapes.add(cb)
          return () => void tapes.delete(cb)
        },
      },
      rules: {
        market: () => 'crypto',
        ashare: () => {
          throw new Error('unexpected A-share')
        },
        settled: () => null,
        sealed: () => null,
      },
    },
  })
  const data = new Map<string, string>()
  const controller = createConsoleController(
    {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
    },
    env.ledger,
    env.client,
  )
  const agent = connectTestAgent(controller)
  const market = () =>
    publishCapabilities(controller, [
      {
        provider: 'okx',
        env: 'demo',
        venues: ['OKX'],
        preferred: false,
        market: { state: 'connected' },
        account: { state: 'missingCredentials' },
        trading: { state: 'unconfigured' },
      },
    ])
  market()
  const opened = await env.client.openPaperAccount({
    name: '练习',
    market: 'crypto',
    initialCash: '100000',
    slippageBps: '0',
  })
  if (!opened.ok) throw new Error(opened.message)
  const account = opened.id!
  await env.settle()
  const propose = async (qty = '0.01') => {
    const pending = await agent.execution.requestPaperCycle(account, ref, qty, '90.00')
    if (!pending.ok || !('id' in pending)) throw new Error('not queued')
    return () => controller.acceptPending('action:' + pending.id)
  }
  const orders = () => env.ledger.queryAll({ kind: 'orders', account }) as Order[]
  const tick = async (amount = 10) => {
    now += 1000
    for (const send of tapes) send([rawPrint(now, 100, amount)])
    await env.settle()
  }
  return { controller, agent, account, market, propose, orders, tick }
}

it('原始确认参数带尾零，按十进制核对挂单、撤单、两笔成交与净仓', async () => {
  const { propose, orders, account, tick, market } = await setup()
  const accept = await propose('0.0100')
  expect(orders()).toEqual([])
  const result = accept()
  await env.settle()
  expect(orders()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'limit', state: 'canceled', filledQty: '0' }),
      expect.objectContaining({ type: 'market', side: 'buy', state: 'working' }),
    ]),
  )
  const cleanup = market()
  cleanup()
  market()
  await tick()
  await tick()
  expect(await result).toMatchObject({ ok: true, message: expect.stringContaining('④ 已平仓') })
  expect(orders()).toHaveLength(3)
  expect(
    orders()
      .filter((row) => row.state === 'filled')
      .map((row) => row.side)
      .sort(),
  ).toEqual(['buy', 'sell'])
  expect(env.client.positions(account)).toMatchObject([{ qty: '0' }])
  expect(await accept()).toMatchObject({ ok: false })
})

it.each(['等待确认', '等待成交'])('%s时撤销读交易权限再恢复，原计划不能继续', async (phase) => {
  const { controller, agent, propose, orders, tick } = await setup()
  const accept = await propose()
  const running = phase === '等待成交' ? accept() : null
  await env.settle()
  if (running) expect(orders()).toHaveLength(2)
  controller.setAgentGrant(agent.identity.key, { levels: { tradeRead: 'deny' } })
  controller.setAgentGrant(agent.identity.key, { levels: { tradeRead: 'allow' } })
  await tick()
  await tick()
  expect(await (running ?? accept())).toMatchObject({ ok: false })
  expect(orders()).toHaveLength(running ? 2 : 0)
})

it('确认参数原串被替换，数值相同也不能执行', async () => {
  const { controller, propose, orders, account } = await setup()
  const accept = await propose('0.0100')
  const { store } = controller.proposals
  store.setState((state) => ({
    ...state,
    items: state.items.map((item) => ({ ...item, detail: [account, ref, '0.01', '90.00'] })),
  }))
  expect(await accept()).toMatchObject({ ok: false })
  expect(orders()).toHaveLength(0)
})

it('委托限价与确认参数不符时停止，不撤错单', async () => {
  const { propose, orders } = await setup()
  const original = env.client.place
  using place = vi
    .spyOn(env.client, 'place')
    .mockImplementation((request, options) => original({ ...request, price: '89' }, options))
  const result = (await propose())()
  await env.settle()
  expect(await result).toMatchObject({ ok: false, message: expect.stringContaining('委托变化') })
  expect(place).toHaveBeenCalledTimes(1)
  expect(orders()).toMatchObject([{ state: 'working', price: '89' }])
})

it('买入部分成交后停止，不补单或按计划数量卖出', async () => {
  const { propose, orders, tick } = await setup()
  const result = (await propose())()
  await env.settle()
  await tick(0.005)
  expect(orders().find((row) => row.type === 'market')).toMatchObject({ state: 'partial', filledQty: '0.005' })
  expect(await result).toMatchObject({ ok: false })
  expect(orders()).toHaveLength(2)
})

it('市价单一直没成交：超时停下并撤掉那张单，之后来成交也不会买进', async () => {
  const { account, propose, orders, tick } = await setup()
  const accept = await propose()
  using timers = vi.spyOn(globalThis, 'setTimeout')
  const result = accept()
  await env.settle()
  const expire = timers.mock.calls.filter(([, delay]) => delay === 8000).at(-1)![0] as () => void
  expire()
  await env.settle()
  expect(await result).toMatchObject({ ok: false, message: expect.stringContaining('已撤掉没成交的委托') })
  await tick()
  expect(orders().map((row) => row.state)).toEqual(['canceled', 'canceled'])
  expect(env.client.positions(account).every((row) => row.qty === '0')).toBe(true)
})

it('网关回执未到时行情断开，立即结束，迟到的回执不触发撤单', async () => {
  const { controller, propose, orders, market } = await setup()
  const original = env.client.place
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  using place = vi.spyOn(env.client, 'place').mockImplementation(async (...args) => {
    const reply = await original(...args)
    await delayed
    return reply
  })
  const result = (await propose())()
  await env.settle()
  expect(place).toHaveBeenCalledTimes(1)
  publishCapabilities(controller, [])
  market()
  await env.settle()
  const state = controller.proposals.store.state.items[0].state
  release()
  expect(await result).toMatchObject({ ok: false })
  expect(state).toBe('rejected')
  expect(orders()).toMatchObject([{ state: 'working' }])
})

it('等待确认时行情瞬断，原计划失效但不会替用户决定', async () => {
  const { controller, market, propose, orders } = await setup()
  const accept = await propose()
  publishCapabilities(controller, [])
  market()
  expect(controller.proposals.store.state.items[0].state).toBe('pending')
  expect(await accept()).toMatchObject({ ok: false, message: expect.stringContaining('已变化') })
  expect(orders()).toEqual([])
})

it('等待成交期间行情瞬断，恢复后不补发平仓单', async () => {
  const { controller, market, propose, orders, tick } = await setup()
  const result = (await propose())()
  await env.settle()
  expect(orders()).toHaveLength(2)
  publishCapabilities(controller, [])
  market()
  await tick()
  await tick()
  expect(await result).toMatchObject({ ok: false })
  expect(orders()).toHaveLength(2)
})

it.each(['place', 'cancel'])('模拟计划 %s 在途断线后不重发', async (op) => {
  const { propose, orders } = await setup()
  const accept = await propose()
  const original = env.client.cancel
  using cancel = vi.spyOn(env.client, 'cancel').mockImplementation((...args) => {
    const pending = original(...args)
    env.wire.drop()
    env.wire.connect()
    return pending
  })
  const result = accept()
  if (op === 'place') {
    env.wire.drop()
    env.wire.connect()
  }
  await env.settle()
  expect(await result).toMatchObject({ ok: false })
  expect(cancel).toHaveBeenCalledTimes(op === 'cancel' ? 1 : 0)
  expect(env.wire.frames.up.filter((frame) => frame.includes('"order.' + op + '"'))).toHaveLength(1)
  expect(orders().map((row) => row.state)).toEqual(op === 'cancel' ? ['working'] : [])
})

it('普通订单仍按原 cid 重连补发', async () => {
  const { account, orders } = await setup()
  const placed = env.client.place({ account, instrument: ref, type: 'limit', side: 'buy', qty: '0.01', price: '90' })
  env.wire.drop()
  env.wire.connect()
  expect(await placed).toMatchObject({ ok: true })
  await env.settle()
  expect(orders()).toHaveLength(1)
  const canceled = env.client.cancel(orders()[0].id)
  env.wire.drop()
  env.wire.connect()
  expect(await canceled).toMatchObject({ ok: true })
  await env.settle()
  expect(orders()[0].state).toBe('canceled')
  for (const op of ['order.place', 'order.cancel']) {
    const frames = env.wire.frames.up.map((frame) => JSON.parse(frame)).filter((frame) => frame.op === op)
    expect(frames).toHaveLength(2)
    expect(frames[0].params.cid).toBeTruthy()
    expect(frames[1].params.cid).toBe(frames[0].params.cid)
  }
})
