// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createGateway, type OrderRequest } from '@katanaview/execution'
import { createLedger, createMemoryPort, type Account, type Order, type Trade as Fill } from '@katanaview/ledger'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import type { Bar, Trade } from '@katanaview/market/wire/datafeed'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { createReplayPort } from './venues.ts'

// 每个回放账户记一个「已撮合到哪一刻」（决策记录 0032）：真的回放登记、行情来源、网关、台账连在一起，只有数据源和墙钟是假的。
// 取数要花墙钟时间（latency），可以失败；墙钟由测试一拍一拍推（100 毫秒）。

const PERP = 'BTC-PERP.X'
const DAY = Date.UTC(2026, 9, 20)
const at = (clock: string) => {
  const [h, m, s = 0] = clock.split(':').map(Number)
  return DAY + ((h * 60 + m) * 60 + s) * 1000
}
const clockOf = (time: number) => new Date(time).toISOString().slice(11, 19)
const MIN = 60_000
const SPEC = {
  ref: PERP,
  kind: 'linear' as const,
  base: 'BTC',
  quote: 'USDT',
  tickSize: '1',
  contractSize: '1',
  qtyStep: '0',
}
const flush = async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve()
}

type Market = { bars: Bar[]; trades: Trade[] }

async function setup(kind: 'tick' | 'bar', market: Market, latency: () => number = () => 0) {
  let now = DAY + 86_400_000
  const timers = new Set<{ ms: number; next: number; tick: () => void }>()
  const base: ServiceClock = {
    now: () => now,
    every: (ms, tick) => {
      const timer = { ms, next: now + ms, tick }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
  }
  const waiting = new Set<{ at: number; go: () => void }>()
  const net = { fail: () => false }
  const answer = <T>(give: () => T): Promise<T> => {
    const failed = net.fail()
    const ms = latency()
    return new Promise((resolve, reject) => {
      const go = () => (failed ? reject(new Error('超时')) : resolve(give()))
      if (ms === 0) go()
      else waiting.add({ at: now + ms, go })
    })
  }
  const within = <T extends { time: number }>(items: T[], start = -Infinity, end = Infinity, limit = 1000) =>
    items.filter((item) => item.time >= start && item.time <= end).slice(-limit)
  let earliest = Infinity
  const feed = {
    getBars: ({ start = 0, end, limit }) => {
      earliest = Math.min(earliest, start)
      return answer(() => within(market.bars, start, end, limit))
    },
    getTrades: ({ start, end, limit }) => answer(() => within(market.trades, start, end, limit)),
    subscribeBars: () => () => {},
  } as ServedFeed
  const info = {
    id: 'x',
    venues: ['X'],
    replayHistory: [{ product: 'perp', finest: 'M1', tradesWindowMs: kind === 'tick' ? null : 1000, text: '没有逐笔' }],
  } as unknown as SourceInfo
  const replays = createReplayRegistry(base)
  const port = createReplayPort(
    { clock: base, replays, resolve: () => ({ feed, history: feed }), sources: { list: () => [info] } },
    ['x'],
    () => ({ kind: 'linear' }),
  )
  let ids = 0
  const disk = createMemoryPort()
  const open = () =>
    createLedger({
      open: () => Promise.resolve(disk),
      now: () => now,
      newId: () => `l${String(++ids).padStart(12, '0')}`,
    })
  let ledger = open()
  await ledger.ready
  const boot = () =>
    createGateway({
      ledger,
      storage: { getItem: () => null, setItem: () => {} },
      replay: port,
      specFor: () => SPEC,
      newId: () => `g${String(++ids).padStart(12, '0')}`,
    })
  let gateway = boot()
  /** 每一笔成交写进台账时回放走到哪一刻。 */
  const seenAt = new Map<string, number>()
  let session = 0
  let rev = 0
  let params = { step: 1000, speed: 1, playing: false, time: 0 }
  const fills = () => ledger.query({ kind: 'trades' }) as Fill[]
  const look = () => {
    const time = replays.current()?.time
    for (const fill of fills()) if (!seenAt.has(fill.id)) seenAt.set(fill.id, time ?? Infinity)
  }
  const set = (patch: Partial<typeof params> & { wall?: number }) => {
    const { wall = now, ...rest } = patch
    params = { ...params, ...rest }
    rev += 1
    replays.set({ session, rev, wall, ...params })
  }
  /** 墙钟走 ms 毫秒（100 毫秒一拍）；到点的取数在这一拍之前回来。 */
  const run = async (ms: number) => {
    const until = now + ms
    while (now < until) {
      now = Math.min(until, now + 50)
      for (const item of waiting)
        if (item.at <= now) {
          waiting.delete(item)
          item.go()
        }
      await flush()
      look()
      for (const timer of timers)
        if (timers.has(timer) && timer.next <= now) {
          timer.next += timer.ms
          timer.tick()
        }
      await flush()
      look()
    }
  }
  const h = {
    get gateway() {
      return gateway
    },
    /** 服务重启：场所里的挂单、记着的进度都没了，只剩台账。 */
    async restart() {
      gateway.dispose()
      await ledger.flush()
      ledger = open()
      await ledger.ready
      gateway = boot()
    },
    replays,
    net,
    seenAt,
    fills,
    set,
    run,
    now: () => now,
    account: '',
    begin(time: number) {
      session += 1
      set({ time, playing: false })
    },
    end: () => replays.end(session),
    time: () => replays.current()!.time,
    /** 停在 time 这一刻，等撮合跟上。 */
    async goto(time: number, wait = 3000) {
      set({ time, playing: false })
      await run(wait)
    },
    async open(time: number, wait = 3000) {
      h.begin(time)
      const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
      if (!opened.ok || !opened.id) throw new Error(JSON.stringify(opened))
      h.account = opened.id
      await run(wait)
    },
    /** 从现在起要过的 K 线最早到哪一刻。 */
    oldest: () => {
      earliest = Infinity
      return () => earliest
    },
    resume: () => gateway.resumeReplayAccount(h.account),
    place: (order: Partial<OrderRequest>) =>
      gateway.place(
        { account: h.account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: null, ...order } as never,
        'ui',
      ),
    text: () => fills().map((fill) => `${clockOf(fill.time)} ${fill.side} ${fill.qty}@${fill.price}`),
    states: () => (ledger.query({ kind: 'orders' }) as Order[]).map((order) => order.state),
    feedState: () => gateway.store.state && gatewayFeed(),
    meta: () => (ledger.query({ kind: 'accounts' }) as Account[])[0].replay!,
  }
  const gatewayFeed = () => gateway.replayFeed()
  return h
}

const flat = (time: number, price = 100): Bar => ({
  time,
  open: price,
  high: price,
  low: price,
  close: price,
  volume: 10,
})
const tick = (time: number, price: number, amount = 10): Trade =>
  ({ id: `t${time}`, time, price, amount, side: 'sell' }) as Trade

/** 复审用的那段行情：12:01 那根开 100、高 110、低 80、收 100，别的都平在 100；逐笔在 12:01:40 打到 80。 */
const crossing = (): Market => ({
  bars: Array.from({ length: 40 }, (_, i) => at('11:50') + i * MIN).map((time) =>
    time === at('12:01') ? { time, open: 100, high: 110, low: 80, close: 100, volume: 10 } : flat(time),
  ),
  trades: Array.from({ length: 240 }, (_, i) => at('11:50') + i * 10_000).map((time) =>
    tick(time, time === at('12:01:40') ? 80 : 100),
  ),
})

const modes = ['tick', 'bar'] as const

describe('成交不晚于停住的那一刻', () => {
  for (const kind of modes)
    it(`${kind}：12:00:15 起播，199 毫秒点暂停停在 12:01:15，消息晚到：12:01:40 的行情不成交`, async () => {
      let ms = 0
      const env = await setup(kind, crossing(), () => ms)
      await env.open(at('12:00:15'))
      ms = 150
      expect(env.place({ price: '90' })).toMatchObject({ ok: true })
      const started = env.now()
      env.set({ playing: true, step: MIN, speed: 10 })
      await env.run(200)
      // 界面在 199 毫秒暂停，服务这时已经推算到下一步
      expect(env.time()).toBeGreaterThan(at('12:01:40'))
      env.set({ playing: false, time: at('12:01:15'), wall: started + 199 })
      await env.run(3000)
      expect(env.text()).toEqual([])
      // 接着放：同一笔照样成交
      await env.goto(at('12:04'))
      expect(env.text()).toHaveLength(1)
    })
})

describe('退出、刷新再继续：从已撮合到的那一刻补上', () => {
  for (const kind of modes) {
    it(`${kind}：12:00:15 挂买 90，12:01:30 退出再继续，结果和一直播放一样`, async () => {
      const straight = await setup(kind, crossing())
      await straight.open(at('12:00:15'))
      straight.place({ price: '90' })
      await straight.goto(at('12:04'))
      expect(straight.text()).toHaveLength(1)

      const env = await setup(kind, crossing())
      await env.open(at('12:00:15'))
      env.place({ price: '90' })
      await env.goto(at('12:01:30'))
      expect(env.text()).toEqual([])
      env.end()
      env.begin(at('12:01:30'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.goto(at('12:04'))
      expect(env.text()).toEqual(straight.text())
    })

    it(`${kind}：快进后取数没回来就退出，继续以后中间那段补上`, async () => {
      let ms = 0
      const env = await setup(kind, crossing(), () => ms)
      await env.open(at('12:00:15'))
      env.place({ price: '90' })
      ms = 5000
      env.set({ time: at('12:04') })
      env.end()
      await env.run(200)
      env.begin(at('12:04'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.run(20_000)
      expect(env.text()).toHaveLength(1)
      expect(env.meta().matchedTo?.[PERP]).toBeGreaterThanOrEqual(at('12:01:40'))
    })
  }

  for (const kind of modes)
    it(`${kind}：服务中途没了（没来得及记暂停）再起来，从台账里存着的那一刻补上，成交过的不重复`, async () => {
      const market = crossing()
      const env = await setup(kind, market)
      await env.open(at('12:00:15'))
      env.place({ type: 'market', price: null, qty: '3' })
      env.place({ price: '90' })
      await env.goto(at('12:01:05'))
      expect(env.text()).toHaveLength(kind === 'tick' ? 1 : 0)
      await env.restart()
      env.end()
      env.begin(at('12:01:05'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.goto(at('12:04'))
      const straight = await setup(kind, market)
      await straight.open(at('12:00:15'))
      straight.place({ type: 'market', price: null, qty: '3' })
      straight.place({ price: '90' })
      await straight.goto(at('12:04'))
      expect(env.text()).toEqual(straight.text())
      expect(env.text().some((fill) => fill.endsWith('@90'))).toBe(true)
    })

  it('没有挂单的账户隔了很久再继续：不去补中间那一大段，马上能下单', async () => {
    const env = await setup('bar', crossing())
    await env.open(at('11:52'))
    env.end()
    env.begin(at('12:20'))
    const asked = env.oldest()
    expect(env.resume()).toMatchObject({ ok: true })
    await env.run(500)
    expect(env.feedState()).toBeNull()
    expect(asked()).toBeGreaterThanOrEqual(at('12:15'))
  })

  it('退出时正走到一半的那根，只对它开始前就挂着的单整根撮合：12:01:20 才挂的不吃它', async () => {
    const env = await setup('bar', crossing())
    await env.open(at('12:00:15'))
    await env.goto(at('12:01:20'))
    env.place({ price: '90' })
    env.end()
    env.begin(at('12:01:30'))
    env.resume()
    await env.goto(at('12:04'))
    expect(env.states()).toEqual(['working'])
  })

  it('止损限价触发了还没成交就退出：继续以后不用再等触发价', async () => {
    const market = crossing()
    // 12:01:40 打到 80 触发，那一笔量是 0 之外的全被前面吃掉：限价 85 要等回到 85 以上
    market.trades = [tick(at('12:01:40'), 80), tick(at('12:02:30'), 95), tick(at('12:03'), 95)]
    const env = await setup('tick', market)
    await env.open(at('12:00:15'))
    expect(env.place({ side: 'sell', type: 'stop_limit', stopPrice: '82', price: '94' })).toMatchObject({ ok: true })
    await env.goto(at('12:02'))
    expect(env.text()).toEqual([])
    env.end()
    env.begin(at('12:02'))
    env.resume()
    await env.goto(at('12:04'))
    expect(env.text()).toHaveLength(1)
  })
})

describe('页面从前进后退缓存里恢复', () => {
  for (const kind of modes)
    it(`${kind}：离开时服务没了这段回放，同一段回来后账户自动接上，价格打到限价照样成交`, async () => {
      const env = await setup(kind, crossing())
      await env.open(at('12:00:15'))
      env.place({ price: '90' })
      env.end()
      await env.run(1000)
      env.set({ time: at('12:00:15') })
      expect(env.gateway.replayAccount()?.id).toBe(env.account)
      expect(env.gateway.store.state.ended).toBeNull()
      await env.goto(at('12:04'))
      expect(env.text()).toHaveLength(1)
    })

  it('接不回来（回放时刻比记到的早）：账户显示成暂停、可以继续，不显示正常却不撮合', async () => {
    const env = await setup('tick', crossing())
    await env.open(at('12:00:15'))
    env.place({ price: '90' })
    await env.goto(at('12:01:30'))
    env.end()
    env.set({ time: at('12:00:15') })
    expect(env.gateway.replayAccount()).toBeUndefined()
    expect(env.gateway.pausedReplayAccounts().map((account) => account.id)).toEqual([env.account])
  })
})

describe('第一次取数还没回来、没有数据、取失败', () => {
  for (const kind of modes) {
    it(`${kind}：取数没回来前下单说「正在取」，回来了才收`, async () => {
      const env = await setup(kind, crossing(), () => 500)
      await env.open(at('12:00:15'), 0)
      expect(env.feedState()).toEqual({ state: 'loading' })
      const early = env.place({ price: '90' })
      expect(early).toMatchObject({ ok: false, message: { id: 'execution.venue.replayDataLoading' } })
      await env.run(2000)
      expect(env.feedState()).toBeNull()
      expect(env.place({ price: '90' })).toMatchObject({ ok: true })
    })

    it(`${kind}：第一次取数超时，恢复后快进到 12:04，中间打到 90 的那一笔补上`, async () => {
      const env = await setup(kind, crossing())
      await env.open(at('12:00:15'))
      env.place({ price: '90' })
      env.net.fail = () => true
      env.end()
      env.begin(at('12:00:15'))
      env.resume()
      await env.run(1000)
      expect(env.feedState()).toMatchObject({ state: 'failed' })
      env.set({ time: at('12:04') })
      env.net.fail = () => false
      await env.run(20_000)
      expect(env.text()).toHaveLength(1)
    })
  }

  it('这里没有 K 线：开头不收，过一会儿也不收，说的是同一句', async () => {
    const env = await setup('bar', { bars: [], trades: [] }, () => 100)
    await env.open(at('12:00:15'), 0)
    expect(env.place({ price: '90' })).toMatchObject({ ok: false })
    await env.run(3000)
    expect(env.feedState()).toEqual({ state: 'none' })
    expect(env.place({ price: '90' })).toMatchObject({ ok: false, message: { id: 'execution.venue.noReplayData' } })
    expect(env.states().filter((state) => state === 'working')).toEqual([])
  })
})

describe('性质：怎么放都一样', () => {
  const random = (seed: number) => {
    let s = seed
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return s / 4294967296
    }
  }
  const walk = (seed: number): Market => {
    const next = random(seed)
    let price = 100
    const trades: Trade[] = []
    for (let time = at('11:55'); time < at('12:40'); time += 1000 + Math.floor(next() * 4000)) {
      price = Math.max(80, Math.min(120, price + Math.round((next() - 0.5) * 6)))
      trades.push(tick(time, price, 1 + Math.floor(next() * 3)))
    }
    const bars: Bar[] = []
    for (const { time, price: p, amount } of trades) {
      const open = Math.floor(time / MIN) * MIN
      const last = bars.at(-1)
      if (last?.time === open) {
        last.high = Math.max(last.high, p)
        last.low = Math.min(last.low, p)
        last.close = p
        last.volume += amount
      } else bars.push({ time: open, open: p, high: p, low: p, close: p, volume: amount })
    }
    return { bars, trades }
  }
  /** 在这几个回放时刻下这几张单：两种放法都停在这里、撮合跟上了才下。 */
  const plan = [
    { time: at('12:00:15'), order: { price: '95', qty: '5' } },
    { time: at('12:07:40'), order: { side: 'sell', price: '106', qty: '4' } },
    { time: at('12:13:05'), order: { side: 'sell', type: 'stop_limit', stopPrice: '92', price: '93', qty: '3' } },
    { time: at('12:20:30'), order: { type: 'stop', stopPrice: '110', price: null, qty: '6' } },
  ] as const

  for (const kind of modes)
    it(`${kind}：连续播放，和随机暂停、换周期、退出继续、取数失败，成交逐笔相同，都不晚于当时的回放时刻`, async () => {
      let total = 0
      for (let seed = 1; seed <= 8; seed += 1) {
        const straight = await setup(kind, walk(seed))
        const shaken = await setup(kind, walk(seed), () => Math.floor(next() * 400))
        const next = random(seed * 77)
        for (const [index, { time, order }] of plan.entries()) {
          for (const env of [straight, shaken]) {
            if (index === 0) await env.open(time)
            else await env.goto(time, 15_000)
            expect(env.place(order as never)).toMatchObject({ ok: true })
          }
          const until = plan[index + 1]?.time ?? at('12:35')
          shaken.net.fail = () => next() < 0.25
          while (shaken.time() < until - 2 * MIN) {
            const roll = next()
            if (roll < 0.5) {
              const step = [1000, MIN, 5 * MIN][Math.floor(next() * 3)]
              shaken.set({ time: shaken.time(), playing: true, step, speed: 1 })
              await shaken.run(100 + Math.floor(next() * 900))
              shaken.set({ time: Math.min(shaken.time(), until), playing: false })
            } else if (roll < 0.75) {
              shaken.set({ time: Math.min(until, shaken.time() + Math.floor(next() * 90_000)) })
              await shaken.run(Math.floor(next() * 300))
            } else {
              const time = shaken.time()
              if (next() < 0.3) await shaken.restart()
              shaken.end()
              if (next() < 0.3) await shaken.restart()
              await shaken.run(Math.floor(next() * 300))
              shaken.begin(time)
              expect(shaken.resume()).toMatchObject({ ok: true })
            }
          }
          shaken.net.fail = () => false
        }
        for (const env of [straight, shaken]) await env.goto(at('12:35'), 20_000)
        expect(shaken.text(), `种子 ${seed}`).toEqual(straight.text())
        total += straight.text().length
        for (const env of [straight, shaken])
          for (const fill of env.fills()) expect(fill.time).toBeLessThanOrEqual(env.seenAt.get(fill.id)!)
      }
      expect(total).toBeGreaterThan(20)
    })
})
