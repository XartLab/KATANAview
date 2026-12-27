// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway } from '@katanaview/execution'
import { createLedger, createMemoryPort, type Account, type Order, type Trade } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import { createPaper } from './paper.ts'
import type { ReplayScope } from './venues.ts'

// 真的行情接线接真的网关：本机时钟和交易所差多少、价乱着来、只来旧价时，强平该不该动（#3260）。

const BTC = 'BTCUSDT-PERP.OKX'
const ETH = 'ETHUSDT-PERP.OKX'
const START = Date.UTC(2026, 11, 27)
type Status = (up: boolean) => void
type Print = { id: string; time: number; price: number; amount: number; side: 'buy' }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** skew：本机时钟比交易所快多少毫秒。serverTime 不给就是照实答；答 null 是连不上。 */
async function setup(
  options: {
    skew?: number
    cash?: string
    kept?: ReturnType<typeof createMemoryPort>
    at?: number
    serverTime?: (now: number) => number | null
    /** 校时这一趟来回多久、服务器在第几毫秒采样；不给就是马上答。 */
    trip?: () => { ms: number; sample: number }
  } = {},
) {
  let now = options.at ?? START
  let skew = options.skew ?? 0
  let ids = options.kept ? 100_000 : 0
  let answer = options.serverTime ?? ((at: number): number | null => at)
  const local = () => now + skew
  let nextTick = now + 3000
  const trades = new Map<string, { push: (batch: Print[]) => void; status: Status }>()
  const quotes = new Map<string, { push: (batch: Map<string, Quote24h>) => void; status: Status }>()
  const ticks = new Set<() => void>()
  const later: { at: number; run: () => void }[] = []
  /** 校成的每一次：什么时候校完，起点该是哪一刻（校完那一刻加往返的一半，等于采样值加整个往返）。 */
  const synced: { done: number; start: number }[] = []
  const scope = {
    clock: { now: local, every: (_: number, tick: () => void) => (ticks.add(tick), () => ticks.delete(tick)) },
    sources: { list: () => [{ id: 'okx', venues: ['OKX'] }] },
    resolve: () => ({
      serverTime: () => {
        const at = answer(now)
        if (options.trip && at !== null) {
          const { ms, sample } = options.trip()
          const sent = now
          return new Promise<number>((resolve) => {
            const run = () => {
              if (ms <= 2000) synced.push({ done: sent + ms, start: at + sample + ms })
              resolve(at + sample)
            }
            later.push({ at: sent + ms, run })
          })
        }
        return at === null ? Promise.reject(new Error('连不上')) : Promise.resolve(at)
      },
      subscribeQuotes: ([ref]: string[], push: (batch: Map<string, Quote24h>) => void, status: Status) => {
        quotes.set(ref!, { push, status })
        return () => {}
      },
      feed: {
        subscribeTrades: ({ symbol }: { symbol: string }, push: (batch: Print[]) => void, status: Status) => {
          trades.set(symbol, { push, status })
          return () => {}
        },
      },
    }),
  } as unknown as ReplayScope
  const paper = createPaper(scope, ['okx'], () => true)
  const port = options.kept ?? createMemoryPort()
  const ledger = createLedger({ open: () => Promise.resolve(port), now: local, newId: () => `l${++ids}` })
  await ledger.ready
  const gateway = createGateway({
    ledger,
    storage: { getItem: () => null, setItem: () => {} },
    replay: {
      current: () => null,
      subscribe: () => () => {},
      fidelity: () => 'tick',
      tape: () => () => {},
      bars: () => () => {},
    },
    paper: { feed: paper.feed, rules: paper.rules },
    specFor: (ref) => ({
      ref,
      kind: 'linear',
      base: ref.slice(0, 3),
      quote: 'USDT',
      tickSize: '0.1',
      contractSize: '1',
      qtyStep: '0.001',
    }),
    newId: () => `g${++ids}`,
    wallNow: local,
    riskPollMs: 0,
  })
  const old = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.source === 'paper')
  const opened = old
    ? { ok: true as const, id: old.id }
    : gateway.openPaperAccount({
        name: '模拟',
        market: 'crypto',
        initialCash: options.cash ?? '1000',
        slippageBps: '0',
      })
  if (!opened.ok) throw new Error(JSON.stringify(opened))
  const account = opened.id!
  const env = {
    gateway,
    ledger,
    port,
    account,
    now: () => now,
    /** 过这么久，把定时的事也做了。 */
    wait: async (ms: number) => {
      now += ms
      for (const tick of ticks) tick()
      await settle()
    },
    synced,
    /** 时间走这么久，校时的回话到点才到；每 3 秒做一次定时的事。 */
    pass: async (ms: number) => {
      const end = now + ms
      while (now < end) {
        const next = Math.min(end, nextTick, ...later.map((item) => Math.max(item.at, now)))
        now = next
        for (const item of later.filter((one) => one.at <= now)) {
          later.splice(later.indexOf(item), 1)
          item.run()
          await settle()
        }
        if (now >= nextTick) {
          nextTick += 3000
          for (const tick of ticks) tick()
          await settle()
        }
      }
    },
    /** 送到一个价，时间照给的，不动现在。 */
    send: (kind: 'trade' | 'mark', price: number, at: number, ref = BTC) =>
      kind === 'trade'
        ? trades.get(ref)!.push([{ id: `t${++ids}`, time: at, price, amount: 1e9, side: 'buy' }])
        : quotes
            .get(ref)!
            .push(new Map([[ref, { last: 1000, markPrice: price, markTime: at } as unknown as Quote24h]])),
    answer: (next: typeof answer) => (answer = next),
    setSkew: (next: number) => (skew = next),
    links: (ref: string, up: boolean, which: 'both' | 'trade' | 'mark' = 'both') => {
      if (which !== 'mark') trades.get(ref)!.status(up)
      if (which !== 'trade') quotes.get(ref)!.status(up)
    },
    /** 账户面板上这个品种的现价。 */
    shown: (ref = BTC) => {
      const row = gateway.margin.account(account)!.positions.find((item) => item.ref === ref)
      return row?.mark == null ? null : Number(row.mark)
    },
    paused: () => gateway.margin.account(account)!.clockOff,
    /** 一笔成交；ago 是几毫秒以前的（交易所的时间）。 */
    trade: (ref: string, price: number, ago = 0) => {
      now += 10
      trades.get(ref)!.push([{ id: `t${++ids}`, time: now - ago, price, amount: 1e9, side: 'buy' }])
    },
    mark: (ref: string, markPrice: number, ago = 0) => {
      now += 10
      quotes.get(ref)!.push(new Map([[ref, { last: 1000, markPrice, markTime: now - ago } as unknown as Quote24h]]))
    },
    place: (ref: string, side: 'buy' | 'sell', qty: string, price?: string) =>
      gateway.place(
        { account, instrument: ref, side, type: price ? 'limit' : 'market', qty, ...(price ? { price } : {}) },
        'ui',
      ),
    held: (ref: string) =>
      ledger
        .derive()
        .positions(account)
        .find((row) => row.instrument === ref)?.qty,
    forced: () => (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => order.liquidation),
    balance: () => Number(ledger.derive().summary(account)!.balance),
    trades: () => ledger.queryAll({ kind: 'trades' }) as Trade[],
  }
  /** 1000 买这么多。 */
  const long = async (ref: string, qty: string) => {
    expect(env.place(ref, 'buy', qty)).toMatchObject({ ok: true })
    await settle()
    env.trade(ref, 1000)
    expect(env.held(ref)).toBe(qty)
  }
  return { ...env, long }
}

describe('本机时钟不准：按交易所服务器时间校准', () => {
  it.each([6000, -6000, 3_600_000])('本机差 %s 毫秒，成交价、标记价越线都照常强平', async (skew) => {
    for (const kind of ['trade', 'mark'] as const) {
      const env = await setup({ skew })
      await env.long(BTC, '19')
      await env.wait(3000)
      env[kind](BTC, 940)
      expect([env.held(BTC), env.forced().length]).toEqual(['0', 1])
    }
  })

  it('本机慢 6 秒，重连后补发 3 秒前的 940：不强平', async () => {
    const env = await setup({ skew: -6000 })
    await env.long(BTC, '19')
    env.links(BTC, false)
    await env.wait(60_000)
    env.links(BTC, true)
    await settle()
    env.trade(BTC, 940, 3000)
    env.trade(BTC, 1000)
    expect([env.held(BTC), env.forced()]).toEqual(['19', []])
  })

  it('校不上：不强平，账户快照写明；校上以后马上按手上的新价判', async () => {
    const env = await setup({ serverTime: () => null })
    await env.long(BTC, '19')
    env.trade(BTC, 940)
    expect(env.held(BTC)).toBe('19')
    expect(env.gateway.margin.account(env.account)).toMatchObject({ clockOff: true })
    env.answer((at) => at)
    await env.wait(3000)
    expect(env.gateway.margin.account(env.account)).toMatchObject({ clockOff: false })
    env.trade(BTC, 940)
    expect(env.held(BTC)).toBe('0')
  })

  it('开着的时候本机时钟被往回拨 6 秒：重新校准，补发的旧价不强平，新价照常', async () => {
    const env = await setup()
    await env.long(BTC, '19')
    await env.wait(5000)
    env.setSkew(-6000)
    await env.wait(5000)
    env.trade(BTC, 940, 7000)
    expect(env.held(BTC)).toBe('19')
    env.trade(BTC, 940)
    expect(env.held(BTC)).toBe('0')
  })
})

describe('乱序、迟到的价', () => {
  it('ETH 补来一笔早 500 毫秒的，不拖住整个全仓', async () => {
    const env = await setup()
    await env.long(BTC, '10')
    await env.long(ETH, '9')
    env.trade(ETH, 999, 500)
    expect(env.gateway.margin.account(env.account)!.positions.find((row) => row.ref === ETH)).toMatchObject({
      mark: '1000',
    })
    await env.wait(3_600_000)
    env.trade(BTC, 890)
    expect([env.held(BTC), env.held(ETH)]).toEqual(['0', '0'])
  })

  it('一小时后 ETH 只来了一条 10 秒前的旧价：用它最后一个新价', async () => {
    const env = await setup()
    await env.long(BTC, '10')
    await env.long(ETH, '9')
    await env.wait(3_600_000)
    env.trade(ETH, 1400, 10_000)
    env.trade(BTC, 890)
    expect([env.held(BTC), env.held(ETH)]).toEqual(['0', '0'])
  })

  it('重启后 ETH 只来过旧价：照常显示，不强平；来了新价再判', async () => {
    const before = await setup()
    await before.long(BTC, '10')
    await before.long(ETH, '9')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const env = await setup({ kept: before.port, at: before.now() + 60_000 })
    env.gateway.margin.account(env.account)
    await settle()
    env.trade(ETH, 1000, 45_000)
    env.trade(BTC, 890)
    expect([env.held(BTC), env.forced()]).toEqual(['10', []])
    const view = env.gateway.margin.account(env.account)!
    expect(view.positions.find((row) => row.ref === ETH)).toMatchObject({ mark: '1000' })
    env.trade(ETH, 1000)
    expect([env.held(BTC), env.held(ETH)]).toEqual(['0', '0'])
  })

  it('随机：同一串行情里打乱、插进几条旧价，成交、余额、强平都不变；本机时钟快慢都一样', async () => {
    let seed = 7
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    let forced = 0
    let filled = 0
    for (let round = 0; round < 60; round += 1) {
      const steps = Array.from({ length: 50 }, () => ({
        ref: random(2) ? BTC : ETH,
        action: random(12),
        side: random(2) ? ('buy' as const) : ('sell' as const),
        qty: String(1 + random(14)),
        price: 900 + random(200),
        move: random(61) - 30,
        old: random(3) === 0 ? { price: 600 + random(900), ago: 11 + random(4000) } : null,
        late: random(3) === 0,
      }))
      const run = async (dirty: boolean) => {
        const env = await setup({ cash: '2000', skew: dirty ? random(20_000) - 10_000 : 0 })
        const price: Record<string, number> = { [BTC]: 1000, [ETH]: 1000 }
        await env.long(BTC, '12')
        await env.long(ETH, '8')
        for (const step of steps) {
          if (step.action === 0) env.place(step.ref, step.side, step.qty)
          else if (step.action === 1) env.place(step.ref, step.side, step.qty, String(step.price))
          else {
            price[step.ref]! += step.action === 2 ? step.move * 4 : step.move
            env.trade(step.ref, price[step.ref]!)
            if (dirty && step.old) env.trade(step.ref, step.old.price, step.old.ago)
          }
        }
        return {
          balance: env.balance(),
          forced: env.forced().length,
          held: [env.held(BTC), env.held(ETH)],
          trades: env.trades().map((trade) => [trade.instrument, trade.side, trade.qty, trade.price]),
        }
      }
      const clean = await run(false)
      expect(await run(true)).toEqual(clean)
      forced += clean.forced
      filled += clean.trades.length
    }
    expect([forced > 10, filled > 200]).toEqual([true, true])
  }, 60_000)
})

describe('刚连上、校时还没完：校完那一刻以前的价对强平来说当没来过', () => {
  /** 拿着 19 份重启；校时一来一回 400 毫秒。 */
  const restarted = async (trip: () => { ms: number; sample: number }) => {
    const before = await setup()
    await before.long(BTC, '19')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const env = await setup({ kept: before.port, at: before.now() + 60_000, trip })
    env.gateway.margin.account(env.account)
    await settle()
    return env
  }

  it('校时采样偏早、偏差估小了：重连前 100 毫秒的 940 补发过来不强平', async () => {
    const env = await setup({ trip: () => ({ ms: 400, sample: 40 }) })
    env.place(BTC, 'buy', '19')
    await env.pass(1000)
    env.send('trade', 1000, env.now())
    expect(env.held(BTC)).toBe('19')
    env.links(BTC, false)
    await env.pass(60_000)
    env.links(BTC, true)
    const up = env.now()
    await env.pass(100)
    env.send('trade', 940, up - 100)
    env.send('trade', 1000, env.now())
    await env.pass(5000)
    env.send('trade', 1000, env.now())
    expect([env.held(BTC), env.forced()]).toEqual(['19', []])
  })

  it.each([
    ['再来一条 940 就平一次', 940, '0', 1],
    ['只闪一下就回 1000，不平', 1000, '19', 0],
  ])('重启后校时完成前收到标记价 940：%s', async (_, next, held, times) => {
    const env = await restarted(() => ({ ms: 400, sample: 200 }))
    await env.pass(100)
    env.send('mark', 940, env.now())
    await env.pass(300)
    expect(env.forced()).toEqual([])
    await env.pass(600)
    env.send('mark', next, env.now())
    env.send('mark', next, env.now() + 1)
    expect([env.held(BTC), env.forced().length]).toEqual([held, times])
  })

  it('校时完成前收到的缓存标记价不挡后来的成交价', async () => {
    const env = await restarted(() => ({ ms: 400, sample: 200 }))
    const start = env.now()
    await env.pass(100)
    env.send('mark', 1000, start - 200)
    await env.pass(500)
    // 起点 = 第 400 毫秒校完 + 往返的一半 = 第 600 毫秒：正好在起点上的不算
    env.send('trade', 940, env.now())
    expect(env.held(BTC)).toBe('19')
    await env.pass(1)
    env.send('trade', 940, env.now())
    expect([env.held(BTC), env.forced().length]).toEqual(['0', 1])
  })

  it.each([
    ['mark', 'trade'],
    ['trade', 'mark'],
  ] as const)(
    '只有 %s 那一路重连、校时失败：写着暂停强平，%s 越线也不平；校上以后下一条新价才平',
    async (cut, other) => {
      const env = await setup()
      await env.long(BTC, '19')
      env.links(BTC, false, cut)
      await env.wait(1000)
      env.answer(() => null)
      env.links(BTC, true, cut)
      await settle()
      env[other](BTC, 940)
      expect([env.paused(), env.held(BTC), env.shown()]).toEqual([true, '19', 940])
      env.answer((at) => at)
      await env.wait(3000)
      expect([env.paused(), env.held(BTC)]).toEqual([false, '19'])
      env[other](BTC, 940)
      expect(env.held(BTC)).toBe('0')
    },
  )

  it('起点以前的价照常显示、照常撮合挂单，只是不强平', async () => {
    const env = await setup({ trip: () => ({ ms: 400, sample: 200 }) })
    expect(env.place(BTC, 'buy', '1', '1000')).toMatchObject({ ok: true })
    // 第 400 毫秒校完，起点是第 600 毫秒
    await env.pass(450)
    env.send('trade', 990, env.now())
    expect([env.shown(), env.held(BTC)]).toEqual([990, '1'])
    env.send('mark', 1000, env.now())
    expect(env.shown()).toBe(1000)
    env.links(BTC, false)
    await env.pass(60_000)
    env.links(BTC, true)
    await env.pass(450)
    env.send('mark', 985, env.now())
    expect(env.shown()).toBe(985)
  })

  it('校时失败：上一次校成的还没过期，重连后也不强平，账户快照写明；校上以后按新价平', async () => {
    const env = await setup()
    await env.long(BTC, '19')
    env.links(BTC, false)
    env.answer(() => null)
    env.links(BTC, true)
    await settle()
    env.trade(BTC, 940)
    expect(env.held(BTC)).toBe('19')
    expect(env.gateway.margin.account(env.account)).toMatchObject({ clockOff: true })
    env.answer((at) => at)
    await env.wait(3000)
    expect([env.held(BTC), env.gateway.margin.account(env.account)!.clockOff]).toEqual(['19', false])
    env.trade(BTC, 940)
    expect(env.held(BTC)).toBe('0')
  })

  it('随机：校时往返 0–2500 毫秒、采样点随机、价随时到：起点以前的价永不触发，之后一直越线的触发一次', async () => {
    let seed = 23
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const trip = () => {
      const ms = random(2501)
      return { ms, sample: random(ms + 1) }
    }
    const count = { restart: 0, link: 0, early: 0, slow: 0, paused: 0 }
    for (let round = 0; round < 150; round += 1) {
      const again = round % 2 === 1
      const env = again ? await restarted(trip) : await setup({ trip, skew: random(12_000) - 6000 })
      let from = env.now()
      if (!again) {
        env.place(BTC, 'buy', '19')
        while (env.synced.length === 0) await env.pass(500)
        await env.pass(2100)
        env.send('trade', 1000, env.now())
        expect(env.held(BTC)).toBe('19')
        const cut = (['both', 'trade', 'mark'] as const)[random(3)]
        env.links(BTC, false, cut)
        await env.pass(random(60_000))
        env.links(BTC, true, cut)
        from = env.now()
      }
      count[again ? 'restart' : 'link'] += 1
      /** 重启、重连以后第一次校完定的起点。 */
      const start = () => env.synced.find((item) => item.done >= from)?.start ?? Infinity
      const wanted = random(2) ? ('trade' as const) : ('mark' as const)
      /** 两路各自最近收到的不乱序的价：有标记价就显示标记价。 */
      const heard = { trade: { at: -1, price: 0 }, mark: { at: -1, price: 0 } }
      const send = (kind: 'trade' | 'mark', price: number, at: number) => {
        const [paused, before] = [env.paused(), env.forced().length]
        env.send(kind, price, at)
        if (at >= heard[kind].at) heard[kind] = { at, price }
        if (paused) expect(env.forced()).toHaveLength(before)
        if (paused) count.paused += 1
        if (env.held(BTC) !== '0') expect(env.shown()).toBe(heard[heard.mark.price ? 'mark' : 'trade'].price)
      }
      // 起点以前：两路行情随时来，越线的、没越线的都有，晚到的也有；起点以后只来没越线的
      for (let step = 0; step < 30; step += 1) {
        await env.pass(random(300))
        const at = env.now() - random(random(2) ? 1500 : 30)
        const early = at <= start()
        if (early) send(random(2) ? 'trade' : 'mark', random(3) ? 940 : 1000, at)
        else if (at > start()) send(wanted, 1000, at)
        if (early) count.early += 1
        expect([env.held(BTC), env.forced()]).toEqual(['19', []])
      }
      while (start() === Infinity) {
        await env.pass(500)
        count.slow += 1
      }
      await env.pass(1 + random(4000))
      for (let step = 0; step < 4; step += 1) {
        await env.pass(1 + random(1500))
        send(wanted, 940, env.now())
      }
      expect([env.held(BTC), env.forced().length]).toEqual(['0', 1])
    }
    expect(Object.entries(count).filter(([, value]) => value <= 5)).toEqual([])
  }, 60_000)
})
