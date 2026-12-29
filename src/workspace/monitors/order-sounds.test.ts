// SPDX-License-Identifier: AGPL-3.0-only
import type { Order } from '@katanaview/ledger'
import { rawPrint } from '@katanaview/execution/testing'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { PERP, START, tradingEnv, type TradingEnv } from '../../execution/test-env'
import type { SoundEventId } from '../../panels/kit/alerts/sound-events'
import { decodeSoundEvents, DEFAULT_SOUND_EVENTS, setSoundEvents } from '../../panels/kit/alerts/sound-events'
import { followOrderSounds, followRefusedSounds, REFUSAL_GRACE_MS } from './order-sounds'
import { runInSoundWindow } from './sound-window'

// 订单提示音走真的网关、真的台账镜像和执行客户端；断言调用了哪个事件，不靠耳朵。

let env: TradingEnv
const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  env?.dispose()
})

const WINDOW = 5
const quiet = () => new Promise((resolve) => setTimeout(resolve, WINDOW * 4))

function listen(deps: { now?: () => number } = {}) {
  const played: SoundEventId[] = []
  const controller = { ledger: env.ledger, execution: env.client }
  stops.push(followOrderSounds(controller, { ...deps, play: (event) => void played.push(event), windowMs: WINDOW }))
  return played
}

async function setup() {
  env = await tradingEnv()
  const account = await env.openReplay({ initialCash: '1000' })
  const step = async (action: () => Promise<unknown> | void) => {
    await action()
    await env.settle()
    await quiet()
  }
  let at = START
  const print = (price: number) => step(() => env.fake.feed(PERP, [rawPrint((at += 10), price, 1e6)]))
  const order = (patch: Record<string, unknown>) =>
    env.client.place({
      account,
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      qty: '1',
      price: '90',
      ...patch,
    } as never)
  const orders = () => env.ledger.queryAll({ kind: 'orders' }) as Order[]
  await print(100)
  return { account, step, print, order, orders }
}

describe('订单提示音', () => {
  it('下单、成交、改单、撤单、拒单各响一次', async () => {
    const { step, print, order, orders } = await setup()
    const played = listen()
    await quiet()

    await step(() => order({}))
    expect(played.splice(0)).toEqual(['orderPlaced'])
    await print(80)
    expect(played.splice(0)).toEqual(['orderFilled'])

    await step(() => order({ price: '50' }))
    const resting = orders().find((item) => item.state === 'working')!.id
    expect(played.splice(0)).toEqual(['orderPlaced'])
    await step(() => env.client.amend(resting, { price: '51' }))
    expect(played.splice(0)).toEqual(['orderModified'])
    await step(() => env.client.cancel(resting))
    expect(played.splice(0)).toEqual(['orderCancelled'])

    // 场所拒单：回放撮合造不出来，直接用网关那把写台账的钥匙在服务一侧记一笔（和网关记「场所拒绝」同一个改法）。
    await step(() => order({ price: '50' }))
    expect(played.splice(0)).toEqual(['orderPlaced'])
    const id = orders().find((item) => item.state === 'working')!.id
    await step(() => {
      const write = env.service.ledger.claimAdapter('venue-test')
      write({ type: 'order.update', updates: [{ id, patch: { state: 'rejected', endedAt: START } }] })
    })
    expect(played).toEqual(['orderRejected'])
  })

  it('打开页面时已经有的单不响；之后别的事照响', async () => {
    const { step, print, order } = await setup()
    await step(() => order({}))
    await print(80)
    await step(() => order({ price: '50' }))
    const played = listen()
    await quiet()
    expect(played).toEqual([])
    await print(40)
    expect(played).toEqual(['orderFilled'])
  })

  it('同时到的几件事只响最要紧的一声', async () => {
    const { step, print, order } = await setup()
    const played = listen()
    await step(async () => {
      await order({ price: '90' })
      await order({ price: '89' })
      await order({ price: '88' })
    })
    expect(played.splice(0)).toEqual(['orderPlaced'])
    await print(70)
    expect(played).toEqual(['orderFilled'])
  })

  it('服务换了一份库、镜像重新同步：补进来的旧单不响', async () => {
    const { step, order } = await setup()
    await step(() => order({ price: '50' }))
    const played = listen()
    await env.restartService()
    await quiet()
    expect(played).toEqual([])
  })
})

describe('订单提示音：模拟盘', () => {
  async function paper() {
    const tapes = new Set<(prints: ReturnType<typeof rawPrint>[]) => void>()
    let now = START
    env = await tradingEnv({
      now: () => now,
      paper: {
        feed: {
          now: () => now,
          tape: (_, listener) => {
            tapes.add(listener)
            return () => void tapes.delete(listener)
          },
        },
        rules: {
          market: () => 'crypto',
          ashare: () => {
            throw new Error('没有 A 股')
          },
          settled: () => null,
          sealed: () => null,
        },
      },
    })
    const opened = await env.client.openPaperAccount({
      name: '模拟',
      market: 'crypto',
      initialCash: '100000',
      slippageBps: '0',
    })
    if (!opened.ok) throw new Error(opened.message)
    await env.settle()
    const step = async (action: () => unknown) => {
      await action()
      await env.settle()
      await quiet()
    }
    const print = (price: number) =>
      step(() => {
        now += 1000
        for (const listener of tapes) listener([{ ...rawPrint(now, price, 1e6), bid: price, ask: price }])
      })
    const limit = (price: string) =>
      env.client.place({ account: opened.id!, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price })
    return { step, print, limit, now: () => now }
  }

  it('被风控挡回、没进台账的单：在发起的窗口响「拒单」；下成了的不响', async () => {
    const { step, print, limit } = await paper()
    const played: SoundEventId[] = []
    stops.push(followRefusedSounds({ ledger: env.ledger, execution: env.client }, { play: (e) => void played.push(e) }))
    await print(100)
    await step(() => limit('90'))
    let result: unknown
    await step(async () => {
      result = await limit('100000000')
    })
    await new Promise((resolve) => setTimeout(resolve, REFUSAL_GRACE_MS * 2))
    expect(result).toMatchObject({ ok: false })
    expect((env.ledger.queryAll({ kind: 'orders' }) as Order[]).some((item) => item.state === 'rejected')).toBe(false)
    expect(played).toEqual(['orderRejected'])
  })

  it('下单、成交、撤单各响一次', async () => {
    const { step, print, limit, now } = await paper()
    const played = listen({ now })
    await print(100)
    await step(() => limit('90'))
    expect(played.splice(0)).toEqual(['orderPlaced'])
    await print(80)
    expect(played.splice(0)).toEqual(['orderFilled'])
    await step(() => limit('50'))
    const resting = (env.ledger.queryAll({ kind: 'orders' }) as Order[]).find((item) => item.state === 'working')!
    await step(() => env.client.cancel(resting.id))
    expect(played).toEqual(['orderPlaced', 'orderCancelled'])
  })

  it('开始盯之后才补进来的旧单不响', async () => {
    const { step, print, limit, now } = await paper()
    // 页面的钟比这些单晚一小时：它们是历史。
    const played = listen({ now: () => now() + 3600_000 })
    await print(100)
    await step(() => limit('90'))
    expect(played).toEqual([])
  })
})

/** 手摆的台账与执行客户端：网关造不出来的几种情形用它。 */
function fake() {
  let orders: Partial<Order>[] = []
  const listeners = new Set<() => void>()
  const sent = new Set<(item: { account: string; instrument: string; result: Promise<unknown> }) => void>()
  const state = { version: 0 }
  const controller = {
    ledger: {
      ready: Promise.resolve(),
      store: {
        state,
        subscribe: (listener: () => void) => {
          listeners.add(listener)
          return { unsubscribe: () => void listeners.delete(listener) }
        },
      },
      queryAll: ({ kind }: { kind: string }) => (kind === 'orders' ? orders : []),
      isMirroredAccount: () => false,
    },
    execution: {
      store: { state: { ledgerSynced: true }, subscribe: () => ({ unsubscribe() {} }) },
      onOrderSent: (listener: (item: never) => void) => {
        sent.add(listener as never)
        return () => void sent.delete(listener as never)
      },
    },
  } as unknown as Parameters<typeof followOrderSounds>[0]
  const put = (...next: Partial<Order>[]) => {
    for (const order of next) {
      const full = { accountId: 'a', instrument: PERP, origin: 'adapter:qmt', type: 'limit', filledQty: '0', ...order }
      orders = [...orders.filter((item) => item.id !== full.id), full as Order]
    }
    state.version += 1
    for (const listener of listeners) listener()
  }
  const send = (result: unknown) => {
    for (const listener of sent) listener({ account: 'a', instrument: PERP, result: Promise.resolve(result) })
  }
  return { controller, put, send }
}

describe('订单提示音：开关、迟到的旧单、挡回的单', () => {
  const NOW = 10_000_000
  afterEach(() => setSoundEvents(DEFAULT_SOUND_EVENTS))

  async function follow() {
    const env = fake()
    const played: SoundEventId[] = []
    const play = (event: SoundEventId) => void played.push(event)
    stops.push(followOrderSounds(env.controller, { play, now: () => NOW, windowMs: WINDOW }))
    stops.push(followRefusedSounds(env.controller, { play, graceMs: WINDOW }))
    await quiet()
    return { ...env, played }
  }

  it('关掉的事件不吞掉同一批里开着的', async () => {
    setSoundEvents(decodeSoundEvents({ orderRejected: { on: false }, orderFilled: { on: false } }))
    const { put, played } = await follow()
    put({ id: '1', state: 'rejected', createdAt: NOW }, { id: '2', state: 'filled', type: 'stop', createdAt: NOW })
    await quiet()
    expect(played.splice(0)).toEqual(['orderStopFilled'])
    put({ id: '3', state: 'filled', createdAt: NOW }, { id: '4', state: 'working', createdAt: NOW })
    await quiet()
    expect(played).toEqual(['orderPlaced'])
  })

  it('没见过的单只看下单时间：QMT 给早先结束的单盖当前时间，也不响', async () => {
    const { put, played } = await follow()
    const early = NOW - 3600_000
    put(
      { id: '1', state: 'filled', createdAt: early, endedAt: NOW },
      { id: '2', state: 'canceled', createdAt: early, endedAt: NOW },
      { id: '3', state: 'rejected', createdAt: early, endedAt: NOW },
    )
    await quiet()
    expect(played).toEqual([])
  })

  it('挡回的响一次；结果未知、下成了的不响；台账里记了「拒单」的只响台账那一声', async () => {
    const { put, send, played } = await follow()
    send({ ok: true, id: 'x' })
    send({ ok: false, code: 'unknown', message: '' })
    await quiet()
    expect(played).toEqual([])
    send({ ok: false, code: 'risk', message: '' })
    await quiet()
    expect(played.splice(0)).toEqual(['orderRejected'])
    send({ ok: false, code: 'venue', message: '' })
    put({ id: '1', state: 'rejected', createdAt: NOW })
    await quiet()
    expect(played).toEqual(['orderRejected'])
  })
})

describe('订单提示音：强平', () => {
  const NOW = 10_000_000
  const liquidation = { mark: '90', source: 'mark' } as const
  const forced = (id: string, patch: Partial<Order> = {}): Partial<Order> => ({
    id,
    state: 'filled',
    origin: 'adapter:paper',
    createdAt: NOW,
    liquidation,
    ...patch,
  })
  afterEach(() => setSoundEvents(DEFAULT_SOUND_EVENTS))

  async function window(env: ReturnType<typeof fake>) {
    const played: SoundEventId[] = []
    const play = (event: SoundEventId) => void played.push(event)
    stops.push(followOrderSounds(env.controller, { play, now: () => NOW, windowMs: WINDOW }))
    await quiet()
    return played
  }

  it('强平只响一声「强平」，同一批的撤单、止损成交都让给它', async () => {
    const env = fake()
    const played = await window(env)
    env.put({ id: 's', state: 'working', createdAt: NOW })
    await quiet()
    played.splice(0)
    env.put(forced('1'), forced('2', { type: 'stop' }), { id: 's', state: 'canceled', createdAt: NOW })
    await quiet()
    expect(played).toEqual(['liquidation'])
  })

  it('关掉「强平」后按这张单原来的响', async () => {
    setSoundEvents(decodeSoundEvents({ liquidation: { on: false } }))
    const env = fake()
    const played = await window(env)
    env.put(forced('1'))
    await quiet()
    expect(played).toEqual(['orderFilled'])
  })

  it('几个窗口只响一处', async () => {
    const env = fake()
    const played: SoundEventId[] = []
    let tail = Promise.resolve<unknown>(undefined)
    const locks = {
      request: (_: string, __: unknown, run: () => Promise<void>) => (tail = tail.then(run)),
    } as unknown as LockManager
    const open = () =>
      runInSoundWindow(
        () =>
          followOrderSounds(env.controller, {
            play: (event) => void played.push(event),
            now: () => NOW,
            windowMs: WINDOW,
          }),
        locks,
      )
    stops.push(open(), open())
    await quiet()
    env.put(forced('1'))
    await quiet()
    expect(played).toEqual(['liquidation'])
  })
})
