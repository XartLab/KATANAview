// SPDX-License-Identifier: AGPL-3.0-only
import type { Order } from '@katanaview/ledger'
import { rawPrint } from '@katanaview/execution/testing'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { PERP, START, tradingEnv, type TradingEnv } from '../../execution/test-env'
import type { SoundEventId } from '../../panels/kit/alerts/sound-events'
import { followOrderSounds } from './order-sounds'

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
