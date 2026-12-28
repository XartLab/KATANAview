// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createGateway, type OrderRequest } from '@katanaview/execution'
import { createLedger, createMemoryPort, type Account, type Order, type Trade as Fill } from '@katanaview/ledger'
import { createReplayRegistry, replayTime, type ServiceClock } from '@katanaview/market/wire/clock'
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
  let params = { step: 1000, speed: 1, playing: false, time: 0, wall: 0 }
  /** 页面自己播到的那一刻。 */
  const shown = () => Math.floor(replayTime(params, now))
  /** 页面发给服务的消息：lag 毫秒后到，先发先到。 */
  const wire = { lag: () => 0 }
  const mail: { at: number; go: () => void }[] = []
  const send = (go: () => void) => {
    const due = Math.max(now + wire.lag(), mail.at(-1)?.at ?? 0)
    if (due <= now && mail.length === 0) go()
    else mail.push({ at: due, go })
  }
  const seen = () => {
    const time = shown()
    const mine = session
    send(() => replays.seen(mine, time))
  }
  let nextSeen = 0
  const fills = () => ledger.query({ kind: 'trades' }) as Fill[]
  const look = () => {
    for (const fill of fills()) if (!seenAt.has(fill.id)) seenAt.set(fill.id, shown())
  }
  const set = (patch: Partial<typeof params> & { wall?: number }) => {
    const { wall = now, ...rest } = patch
    params = { ...params, ...rest, wall }
    rev += 1
    const message = { session, rev, ...params }
    send(() => replays.set(message))
  }
  /** 墙钟走 ms 毫秒（100 毫秒一拍）；到点的取数在这一拍之前回来。 */
  const run = async (ms: number) => {
    const until = now + ms
    while (now < until) {
      now = Math.min(until, now + 50)
      if (params.playing && now >= nextSeen) {
        nextSeen = now + 150
        seen()
      }
      while (mail.length > 0 && mail[0].at <= now) mail.shift()!.go()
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
    end() {
      const mine = session
      const time = shown()
      send(() => replays.end(mine, time))
    },
    time: shown,
    wire,
    /** 从页面发一个命令：先报播到哪了，再发命令（同一条链路）。撮合没跟上（caughtUp 为假）时不执行，回 null。 */
    command<T>(run: () => T): Promise<T | null> {
      if (params.playing) seen()
      return new Promise((resolve) => {
        send(() => void replays.matching.turn((caughtUp) => resolve(caughtUp ? run() : null)))
      })
    },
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
    orders: () => ledger.query({ kind: 'orders' }) as Order[],
    states: () => (ledger.query({ kind: 'orders' }) as Order[]).map((order) => order.state),
    feedState: () => gateway.store.state && gatewayFeed(),
    meta: () => (ledger.query({ kind: 'accounts' }) as Account[])[0].replay!,
  }
  const gatewayFeed = () => gateway.replayFeed()
  return h
}

type Env = Awaited<ReturnType<typeof setup>>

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

describe('服务只撮合到页面确认已经播到的那一刻', () => {
  const playing = async (kind: 'tick' | 'bar', qty: string) => {
    const env = await setup(kind, crossing(), () => 20)
    await env.open(at('12:00:15'))
    const placed = env.place({ price: '90', qty })
    expect(placed).toMatchObject({ ok: true })
    env.set({ playing: true, step: MIN, speed: 10 })
    return { env, id: (placed as { id: string }).id }
  }
  for (const kind of modes) {
    it(`${kind}：×10 播到 199 毫秒暂停在 12:01:15，消息 300 毫秒才到：12:01:40 不成交`, async () => {
      const { env } = await playing(kind, '1')
      await env.run(199)
      expect(env.time()).toBe(at('12:01:15'))
      env.wire.lag = () => 101
      env.set({ playing: false, time: at('12:01:15') })
      await env.run(3000)
      expect(env.text()).toEqual([])
      await env.goto(at('12:04'))
      expect(env.text()).toHaveLength(1)
    })

    it(`${kind}：页面不再报「已播到」就停在原处，服务的墙钟照走也不撮合`, async () => {
      const { env } = await playing(kind, '1')
      env.wire.lag = () => 60_000
      await env.run(5000)
      expect(env.time()).toBeGreaterThan(at('12:10'))
      expect(env.text()).toEqual([])
    })

    for (const [what, act] of [
      ['改量为 2', (env: Env, id: string) => env.gateway.amend(id, { qty: '2' }, 'ui')],
      ['撤单', (env: Env, id: string) => env.gateway.cancel(id, 'ui')],
    ] as const)
      it(`${kind}：回放已到 12:02:15 才${what}：12:01:40 先按原单成交 1`, async () => {
        const { env, id } = await playing(kind, '1')
        await env.run(249)
        env.set({ playing: true, step: MIN, speed: 10, time: at('12:02:15') })
        env.wire.lag = () => 80
        const done = env.command(() => act(env, id))
        await env.run(3000)
        expect(await done).toMatchObject({ ok: false })
        expect(env.fills().map((fill) => fill.qty)).toEqual(['1'])
      })
  }
})

describe('会影响后面撮合的状态跟进度一起存', () => {
  for (const kind of modes)
    it(`${kind}：止损限价 12:02:05 触发，12:03:15 服务重启：继续以后从 12:04:05 成交，不提前到触发以前`, async () => {
      const points = [at('12:01:05'), at('12:02:05'), at('12:04:05')]
      const prices = [100, 80, 95]
      const env = await setup(kind, {
        trades: [tick(at('12:00:05'), 88), ...points.map((time, i) => tick(time, prices[i]))],
        bars: ['12:00', '12:01', '12:02', '12:03', '12:04', '12:05'].map((time, i) =>
          flat(at(time), [88, 100, 80, 80, 95, 95][i]),
        ),
      })
      await env.open(at('12:00:15'))
      expect(env.place({ side: 'sell', type: 'stop_limit', stopPrice: '82', price: '94' })).toMatchObject({ ok: true })
      await env.goto(at('12:03:15'))
      expect(env.text()).toEqual([])
      await env.restart()
      env.end()
      env.begin(at('12:03:15'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.goto(at('12:06'))
      expect(env.fills()).toHaveLength(1)
      expect(env.fills()[0].time).toBeGreaterThanOrEqual(at('12:04'))
    })
})

describe('同价先后按台账里存的排队号', () => {
  for (const kind of modes)
    for (const restarted of [false, true])
      it(`${kind}：暂停着挂 A 70、B 90，A 改到 90 排在 B 后面；退出再继续${restarted ? '（服务重启过）' : ''}还是 B 先成交`, async () => {
        const env = await setup(kind, {
          trades: [tick(at('12:00:05'), 100), tick(at('12:02:05'), 80, 1)],
          bars: [
            flat(at('12:00')),
            flat(at('12:01')),
            { ...flat(at('12:02'), 80), volume: 1 },
            { ...flat(at('12:03')), volume: 0 },
          ],
        })
        await env.open(at('12:00:15'))
        const a = env.place({ price: '70' }) as { id: string }
        const b = env.place({ price: '90' }) as { id: string }
        expect(env.gateway.amend(a.id, { price: '90' }, 'ui')).toMatchObject({ ok: true })
        if (restarted) await env.restart()
        env.end()
        env.begin(at('12:00:15'))
        expect(env.resume()).toMatchObject({ ok: true })
        await env.goto(at('12:03:30'))
        expect(env.fills().map((fill) => fill.orderId)[0]).toBe(b.id)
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

describe('提交那一刻没有价的限价单是挂单：遇到的第一笔价再好，也按限价成交、按挂单收费', () => {
  const cases = {
    回放刚打开: async (env: Env) => env.goto(at('12:03')),
    跳转时间: async (env: Env) => env.goto(at('12:08')),
    退出再继续: async (env: Env) => {
      env.end()
      env.begin(at('12:00:15'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.goto(at('12:03'))
    },
    服务重启: async (env: Env) => {
      await env.restart()
      env.end()
      env.begin(at('12:00:15'))
      expect(env.resume()).toMatchObject({ ok: true })
      await env.goto(at('12:03'))
    },
  }
  for (const kind of modes)
    for (const [name, go] of Object.entries(cases))
      it(`${kind}：${name}`, async () => {
        const env = await setup(kind, {
          trades: Array.from({ length: 60 }, (_, i) => tick(at('12:01:05') + i * 10_000, 80)),
          bars: Array.from({ length: 20 }, (_, i) => flat(at('11:51') + i * MIN, i < 10 ? 100 : 80)).filter(
            // 有逐笔的：下单前一根 K 线都没有，那一刻手上没有任何价
            (bar) => kind === 'bar' || bar.time >= at('12:01'),
          ),
        })
        await env.open(at('12:00:15'))
        expect(env.place({ price: '90' })).toMatchObject({ ok: true })
        // 身份跟着单子落盘
        expect(env.orders()[0]).toMatchObject({ state: 'working', crossing: false })
        await go(env)
        expect(env.fills()).toMatchObject([{ price: '90', liquidity: 'maker' }])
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
    // 中间放过另一段：服务不记得这一段放到哪了
    env.begin(at('12:10'))
    env.end()
    env.replays.set({
      session: 1,
      rev: 99,
      wall: env.now(),
      step: 1000,
      speed: 1,
      playing: false,
      time: at('12:00:15'),
    })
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

  it('逐笔、K 线都要 200 毫秒才返回、都是空的：开户马上下单被拒，200 毫秒后也不收', async () => {
    const env = await setup('tick', { bars: [], trades: [] }, () => 200)
    await env.open(at('12:00:15'), 0)
    expect(env.place({ price: '90' })).toMatchObject({ ok: false })
    await env.run(200)
    expect(env.place({ price: '90' })).toMatchObject({ ok: false })
    await env.run(3000)
    expect(env.feedState()).toEqual({ state: 'none' })
    expect(env.place({ price: '90' })).toMatchObject({ ok: false, message: { id: 'execution.venue.noReplayData' } })
    expect(env.states()).not.toContain('working')
  })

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

describe('一次放过几笔行情', () => {
  it('只减仓的单按每一笔时的仓位压数量，跟一笔一笔放过去一样', async () => {
    const play = async (stops: string[]) => {
      const env = await setup('tick', {
        bars: [flat(at('12:00'))],
        trades: [
          ['12:00:05', 100],
          ['12:00:20', 100],
          ['12:01:00', 105.5],
          ['12:02:00', 94],
          ['12:03:00', 107],
        ].map(([clock, price]) => tick(at(clock as string), price as number)),
      })
      await env.open(at('12:00:15'))
      env.place({ type: 'market', price: null, qty: '3' })
      await env.goto(at('12:00:30'))
      expect(env.place({ side: 'sell', price: '106', qty: '3', reduceOnly: true })).toMatchObject({ ok: true })
      expect(env.place({ side: 'sell', price: '105', qty: '2' })).toMatchObject({ ok: true })
      expect(env.place({ price: '95', qty: '2' })).toMatchObject({ ok: true })
      for (const stop of stops) await env.goto(at(stop))
      return env.text()
    }
    const steps = await play(['12:01:10', '12:02:10', '12:04'])
    expect(steps).toEqual(['12:00:20 buy 3@100', '12:01:00 sell 2@105', '12:02:00 buy 2@95', '12:03:00 sell 1@106'])
    expect(await play(['12:04'])).toEqual(steps)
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
  type Step = { time: number; ok: boolean; act: (env: Env, ids: string[]) => unknown }
  /** 随机的一个命令：下单、改量、改价、撤单。 */
  const pick = (next: () => number, count: number): Step['act'] => {
    const roll = next()
    const index = Math.floor(next() * count)
    const qty = String(1 + Math.floor(next() * 6))
    const price = 90 + Math.floor(next() * 21)
    const side = next() < 0.5 ? 'buy' : 'sell'
    if (count === 0 || roll < 0.4) {
      const kind = next()
      const order =
        kind < 0.6
          ? { side, qty, price: String(price) }
          : kind < 0.8
            ? { side, qty, type: 'stop', price: null, stopPrice: String(price) }
            : {
                side,
                qty,
                type: 'stop_limit',
                stopPrice: String(price),
                price: String(price + (side === 'buy' ? 1 : -1)),
              }
      return (env, ids) => {
        const placed = env.place(order as never)
        if (placed.ok) ids.push(placed.id!)
        return placed
      }
    }
    if (roll < 0.6) return (env, ids) => env.gateway.amend(ids[index], { qty }, 'ui')
    if (roll < 0.8) return (env, ids) => env.gateway.amend(ids[index], { price: String(price) }, 'ui')
    return (env, ids) => env.gateway.cancel(ids[index], 'ui')
  }
  /** 墙钟往前走到这个命令有了结果。 */
  const settled = async <T>(env: Env, asked: Promise<T>): Promise<T> => {
    let done = false
    void asked.then(() => (done = true))
    for (let i = 0; i < 60 && !done; i += 1) await env.run(500)
    return asked
  }
  const okOf = (value: unknown) => (value as { ok: boolean }).ok

  for (const kind of modes)
    it(`${kind}：播放中随机下单、改单、撤单，消息晚到 0–500 毫秒、暂停、换周期、退出、重启、取数失败，和一口气放下来成交逐笔相同`, async () => {
      let total = 0
      let changed = 0
      for (let seed = 1; seed <= 5; seed += 1) {
        const next = random(seed * 77)
        const shaken = await setup(kind, walk(seed), () => Math.floor(next() * 400))
        await shaken.open(at('12:00:15'))
        shaken.wire.lag = () => Math.floor(next() * 500)
        const script: Step[] = []
        const ids: string[] = []
        const until = at('12:33')
        while (shaken.time() < until) {
          const roll = next()
          if (roll < 0.45) {
            shaken.set({
              time: shaken.time(),
              playing: true,
              step: [1000, 10_000, MIN][Math.floor(next() * 3)],
              speed: 2,
            })
            await shaken.run(100 + Math.floor(next() * 900))
          } else if (roll < 0.55) {
            shaken.set({ time: shaken.time(), playing: false })
            await shaken.run(Math.floor(next() * 300))
          } else if (roll < 0.65) {
            shaken.net.fail = () => next() < 0.25
            shaken.set({ time: shaken.time() + Math.floor(next() * 60_000), playing: false })
          } else if (roll < 0.72) {
            const time = shaken.time()
            shaken.end()
            if (next() < 0.5) {
              await shaken.run(6000)
              await shaken.restart()
            }
            shaken.begin(time)
            const resumed = shaken.command(() => shaken.resume())
            shaken.net.fail = () => false
            expect(await settled(shaken, resumed)).toMatchObject({ ok: true })
          } else {
            const time = shaken.time()
            const act = pick(next, ids.length)
            const asked = shaken.command(() => act(shaken, ids))
            await shaken.run(Math.floor(next() * 400))
            shaken.set({ time: shaken.time(), playing: false })
            shaken.net.fail = () => false
            const result = await settled(shaken, asked)
            if (result !== null) script.push({ time, ok: okOf(result), act })
          }
        }
        shaken.net.fail = () => false
        await shaken.goto(at('12:35'), 30_000)

        const straight = await setup(kind, walk(seed))
        await straight.open(at('12:00:15'))
        const mine: string[] = []
        for (const { time, ok, act } of script) {
          await straight.goto(time, 500)
          expect(okOf(act(straight, mine)), `种子 ${seed} ${clockOf(time)}`).toBe(ok)
        }
        await straight.goto(at('12:35'), 30_000)
        expect(shaken.text(), `种子 ${seed}`).toEqual(straight.text())
        total += straight.text().length
        changed += script.length
        for (const env of [straight, shaken])
          for (const fill of env.fills()) expect(fill.time).toBeLessThanOrEqual(env.seenAt.get(fill.id)!)
      }
      expect(total).toBeGreaterThan(40)
      expect(changed).toBeGreaterThan(60)
    }, 120_000)
})
