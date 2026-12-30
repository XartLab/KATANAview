// SPDX-License-Identifier: AGPL-3.0-only
// 本机日线当备用来源，以及离线数据在组合层里的规矩（#2499）：公开数据全断时给历史，不接订阅、不顶掉开着的图、不冒充实时。
import type { Bar } from '@katanaview/market/datafeed'
import { closeLake } from '@katanaview/data-engine'
import { textOf, type Text } from '@katanaview/market/wire/message'
import { WireError } from '@katanaview/market/wire/protocol'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vite-plus/test'
import { createDayBarsStore, lakeDirOf, type DayBarsStore } from './day-bars.ts'
import { ashareAdapter, ashareInfo } from './index.ts'
import { createLocalDays } from './local-days.ts'
import { createBarStream } from '../../monitor/bar-stream.ts'
import { loaderFor } from '../../research/universe.ts'
import { createAshareRouter } from './router.ts'
import { ashareProviderSet, autoOrder, createRoutingStore, type AshareProvider } from './routing.ts'

const REF = '600519.XSHG'
const signal = new AbortController().signal
const day = (date: string) => Date.parse(`${date}T00:00:00Z`)

async function lake(...dates: string[]): Promise<DayBarsStore> {
  const store = createDayBarsStore({})
  for (const [at, date] of dates.entries())
    await store.write({ date, rows: [[REF, '贵州茅台', 10, 12 + at, 9, 11, 10, 100, 1000]] })
  return store
}

const days = async (provider: AshareProvider, request: Record<string, unknown> = {}) =>
  (
    await provider
      .open({ now: () => 0, every: () => () => {} })
      .feed!.getBars({ symbol: REF, interval: 'D', limit: 500, signal, ...request })
  ).map((bar) => new Date(bar.time).toISOString().slice(5, 10))

const WEEKS = ['2024-10-08', '2024-10-09', '2024-10-10', '2024-10-11', '2024-10-14', '2024-10-15']

describe('本机日线', () => {
  it('一天都没有时不可用，有了就可用', async () => {
    let now = 0
    const store = await lake()
    const provider = createLocalDays({ store, now: () => now })
    expect(provider.unavailable!('bars.daily')!.code).toBe('not_configured')
    await store.write({ date: '2024-10-15', rows: [[REF, '茅台', 1, 1, 1, 1, 1, 1, 1]] })
    now = 60_000
    await vi.waitFor(() => expect(provider.unavailable!('bars.daily')).toBeNull())
  })

  it('给的是存下的那些天；要的比存下的早、或整段没有，说给不了而不是回空', async () => {
    const provider = createLocalDays({ store: await lake(...WEEKS) })
    expect(await days(provider)).toEqual(['10-08', '10-09', '10-10', '10-11', '10-14', '10-15'])
    expect(await days(provider, { start: day('2024-10-08') })).toHaveLength(6)
    await expect(days(provider, { start: day('2024-09-02') })).rejects.toThrow('给不了')
    await expect(days(provider, { end: day('2024-10-07') })).rejects.toThrow('给不了')
    await expect(days(provider, { symbol: '000001.XSHG' })).rejects.toThrow('给不了')
    expect(provider.offline!.through(REF, 'D')).toBe('2024-10-15')
  })

  // 2014 不在交易日历里：休市只能靠存档记着的。
  it('中间缺一个交易日：缺口以前的算没有；记着休市的不算缺', async () => {
    const store = await lake('2014-10-07', '2014-10-09', '2014-10-10')
    const provider = createLocalDays({ store })
    expect(await days(provider)).toEqual(['10-09', '10-10'])
    await store.markMissing('2014-10-08', '休市')
    expect(await days(provider)).toEqual(['10-07', '10-09', '10-10'])
  })

  it('周线从日线合；存档开头截掉一半的那一周不给', async () => {
    const whole = createLocalDays({ store: await lake(...WEEKS) })
    expect(await days(whole, { interval: 'W' })).toEqual(['10-07', '10-14'])
    const cut = createLocalDays({ store: await lake(...WEEKS.slice(1)) })
    expect(await days(cut, { interval: 'W' })).toEqual(['10-14'])
  })
})

const bar = (date: string, close = 1): Bar => ({ time: day(date), open: 1, high: 1, low: 1, close, volume: 1 })
/** 联网的只给最近两天，本机的往前多三天；两边对得上。 */
const HISTORY = ['2024-10-14', '2024-10-15'].map((date) => bar(date))
const LOCAL = ['2024-10-09', '2024-10-10', '2024-10-11', '2024-10-14', '2024-10-15'].map((date) => bar(date))

/** 联网的公开数据和一个离线源；离线源的订阅故意报「在更新」，组合层要是拿它接订阅就露出来。 */
function setup() {
  let now = day('2024-10-16')
  const ticks = new Set<() => void>()
  const clock = {
    now: () => now,
    every: (_ms: number, tick: () => void) => {
      ticks.add(tick)
      return () => void ticks.delete(tick)
    },
  }
  const advance = async (ms = 20_000) => {
    now += ms
    for (const tick of ticks) tick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const online = {
    down: false,
    bars: HISTORY,
    asked: 0,
    push: (_bar: Bar) => {},
    status: (_live: boolean, _message?: string) => {},
  }
  const builtin: AshareProvider = {
    id: 'ashare',
    name: '公开数据',
    provides: ['bars.daily', 'bars.minute', 'adjustFactors'],
    open: () => ({
      factors: async () => [],
      feed: {
        getBars: async () => {
          online.asked++
          if (online.down) throw new WireError('source_error', '公开数据断了')
          return online.bars
        },
        subscribeBars: (_request, onBar, onStatus) => {
          online.push = onBar
          online.status = (live, message) => onStatus?.(live, message)
          return () => {}
        },
      },
    }),
  }
  const local = { fails: 0, bars: LOCAL, subscribed: vi.fn() }
  const offline: AshareProvider = {
    id: 'offline',
    name: '离线源',
    provides: ['bars.daily'],
    auto: true,
    offline: { through: () => '2024-10-15' },
    open: () => ({
      feed: {
        getBars: async ({ end = Infinity }) => {
          if (local.fails-- > 0) throw new WireError('source_error', '没有这只')
          return local.bars.filter((item) => item.time <= end)
        },
        subscribeBars: (_request, _onBar, onStatus) => {
          local.subscribed()
          onStatus?.(true)
          return () => {}
        },
      },
    }),
  }
  const log = vi.fn()
  const routing = createRoutingStore({})
  const router = createAshareRouter({
    base: ashareInfo(),
    builtin,
    query: async () => {
      throw new WireError('not_found', 'none')
    },
    providers: ashareProviderSet([offline]),
    store: routing,
    clock,
    log,
  })
  const feed = router.open(clock).feed!
  const request = { symbol: REF, interval: 'D' }
  /** 提醒、扫描那样的取数：不带离线许可。 */
  const get = (extra: { end?: number; offline?: () => void } = {}) =>
    feed.getBars({ ...request, limit: 500, signal, ...extra })
  const seen = vi.fn()
  /** 看图的取数。 */
  const view = (extra: { end?: number } = {}) => get({ ...extra, offline: seen })
  const watch = () => {
    const states: [boolean, string][] = []
    const bars: Bar[] = []
    const reset = vi.fn()
    const stop = feed.subscribeBars(
      { ...request, offline: true },
      (item) => bars.push(item),
      (live, message?: Text) => states.push([live, message === undefined ? '' : textOf(message)]),
      reset,
    )
    return { states, bars, reset, stop }
  }
  return { online, local, offline, builtin, router, routing, feed, clock, advance, log, get, view, seen, watch }
}

describe('接线', () => {
  it('读盘上的湖按代码过滤，拿到的是这只票的', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'local-days-'))
    try {
      const store = createDayBarsStore({ dataDir })
      await store.write({
        date: '2024-10-15',
        rows: [
          [REF, '贵州茅台', 10, 12, 9, 11, 10, 100, 1000],
          ['600036.XSHG', '招商银行', 20, 22, 19, 21, 20, 200, 2000],
        ],
      })
      expect(await store.readSymbol(REF)).toEqual([
        { date: '2024-10-15', open: 10, high: 12, low: 9, close: 11, volume: 100, amount: 1000 },
      ])
    } finally {
      closeLake(lakeDirOf(dataDir))
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('A 股数据源装配里有「本机日线」，没数据时置灰', () => {
    const row = ashareAdapter()
      .routing.matrix()
      .find((item) => item.id === 'bars.daily')!
    expect(row.pending.map((item) => item.id)).toContain('local-days')
  })
})

describe('离线数据在组合层', () => {
  it('排在联网的源后面，清单里写在前面也一样', () => {
    const { builtin, offline } = setup()
    const other: AshareProvider = { ...builtin, id: 'other', auto: true }
    expect(autoOrder([offline, other, builtin], {}, 'bars.daily').map((item) => item.id)).toEqual([
      'ashare',
      'other',
      'offline',
    ])
  })

  it('公开数据断了：看图的给离线历史并说明停在哪天；提醒、扫描这类不带许可的照旧报错', async () => {
    const { online, get, view, seen } = setup()
    online.down = true
    await expect(get()).rejects.toThrow('公开数据断了')
    expect(await view()).toEqual(LOCAL)
    expect(seen).toHaveBeenLastCalledWith({ source: '离线源', through: '2024-10-15' })
  })

  it('日线提醒在联网全断时是过期，不是「轮询中」', async () => {
    const { online, feed, clock } = setup()
    online.down = true
    const stream = createBarStream({
      symbol: REF,
      interval: 'D',
      adjust: undefined,
      step: 86_400_000,
      feed,
      now: clock.now,
      from: () => null,
      track: () => {},
      onSure: () => {},
      onPush: () => {},
    })!
    stream.start()
    await new Promise((resolve) => setTimeout(resolve, 0))
    online.status(false, '连不上')
    expect(stream.stale(false)?.code).toBe('stale')
    stream.close()
  })

  it('扫描在联网全断时报错，不拿离线的旧数出信号', async () => {
    const { online, feed } = setup()
    online.down = true
    const load = loaderFor({ feed } as Parameters<typeof loaderFor>[0], { interval: 'D', asOf: null, limit: 500 })
    await expect(load({ symbol: REF } as Parameters<typeof load>[0], signal)).rejects.toThrow('公开数据断了')
  })

  it('联网的在冷却里也仍然先问它：离线的永远排最后，它顶上也不算联网取到了', async () => {
    const { online, view, get, router } = setup()
    online.down = true
    for (let at = 0; at < 3; at++) await view()
    const state = router.routing.matrix().find((item) => item.id === 'bars.daily')!
    expect(state.auto!.lastOkAt ?? null).toBeNull()
    expect(state.lastFetch).toMatchObject({ source: 'ashare', ok: false })
    online.down = false
    const before = online.asked
    expect(await get()).toEqual(HISTORY)
    expect(online.asked).toBe(before + 1)
  })

  it('图上是联网数据：往左只补对得上的更早历史，最新一段不被旧的换掉，账本不记离线的', async () => {
    const { online, local, view, watch } = setup()
    const chart = watch()
    await view()
    online.down = true
    await expect(view()).rejects.toThrow('各家来源都没取到')
    await expect(view({ end: day('2024-10-15') })).rejects.toThrow('各家来源都没取到')
    expect(await view({ end: day('2024-10-14') - 1 })).toEqual(LOCAL.slice(0, 3))
    // 复权基准对不上的不接。
    local.bars = LOCAL.map((item) => ({ ...item, close: 2, open: 2, high: 2, low: 2 }))
    await expect(view({ end: day('2024-10-14') - 1 })).rejects.toThrow('各家来源都没取到')
    online.down = false
    expect(await view()).toEqual(HISTORY)
    chart.stop()
  })

  it('先看到离线历史的图：联网的口径不同也照样接得回来', async () => {
    const { online, local, view, watch } = setup()
    local.bars = LOCAL.map((item) => ({ ...item, close: 2, open: 2, high: 2, low: 2 }))
    const chart = watch()
    online.down = true
    await view()
    online.down = false
    expect(await view()).toEqual(HISTORY)
    chart.stop()
  })

  it('订阅没报过断开：联网一恢复也让图整段重取，重取前不接实时', async () => {
    const { online, view, watch, advance } = setup()
    const chart = watch()
    online.down = true
    await view()
    await advance()
    online.push(bar('2024-10-23'))
    expect(chart.reset).not.toHaveBeenCalled()
    online.down = false
    expect(chart.bars).toHaveLength(0)
    await advance()
    expect(chart.reset).toHaveBeenCalledTimes(1)
    await view()
    online.push(bar('2024-10-23'))
    expect(chart.bars).toHaveLength(1)
    await advance()
    expect(chart.reset).toHaveBeenCalledTimes(1)
    chart.stop()
  })

  it('同一张图开两个（两个面板、复权周线和日线）：联网回来时各自都重取', async () => {
    const { online, view, watch, advance } = setup()
    const [first, second] = [watch(), watch()]
    online.down = true
    await view()
    online.down = false
    await advance()
    expect([first.reset.mock.calls.length, second.reset.mock.calls.length]).toEqual([1, 1])
    first.stop()
    second.stop()
  })

  it('恢复后新开一张同品种的图先取到联网的：旧图照样重取', async () => {
    const { online, view, watch } = setup()
    const old = watch()
    online.down = true
    await view()
    online.down = false
    const fresh = watch()
    await view()
    expect(old.reset).toHaveBeenCalledTimes(1)
    old.stop()
    fresh.stop()
  })

  it('联网的图只是往左翻时落到离线页：实时照推', async () => {
    const { online, view, watch } = setup()
    const chart = watch()
    await view()
    online.down = true
    await view({ end: day('2024-10-14') - 1 })
    online.push(bar('2024-10-16'))
    expect(chart.bars).toHaveLength(1)
    chart.stop()
  })

  it('复权周线离线翻到本机尽头：合好的照给，只有更早那次请求报错', async () => {
    const { online, feed } = setup()
    const weekly = (extra: { end?: number } = {}) =>
      feed.getBars({
        symbol: REF,
        interval: 'W',
        adjust: 'forward',
        limit: 500,
        signal,
        offline: () => {},
        ...extra,
      })
    // 复权因子还取得到，K 线的联网源断了。
    online.down = true
    const got = await weekly()
    expect(got.map((item) => item.time)).toEqual([day('2024-10-14')])
    await expect(weekly({ end: got[0]!.time - 1 })).rejects.toThrow('各家来源都没取到')
  })

  it('周末断线：停在最后一根柱的时间，不是最后一次收到推送的时间；日线写日期，分钟线写到几点几分', async () => {
    // 2024-10-18 是周五，周日上午还在轮询，推来的仍是周五那根。
    const friday = Date.parse('2024-10-18T14:55:00+08:00')
    for (const [interval, last, text] of [
      ['D', bar('2024-10-18'), '10-18'],
      ['M5', { ...bar('2024-10-18'), time: friday }, '10-18 14:55'],
    ] as const) {
      const { online, feed, advance } = setup()
      online.bars = [{ ...last, time: last.time - 86_400_000 }, last]
      const states: string[] = []
      const watching = { symbol: REF, interval, offline: true as const }
      const stop = feed.subscribeBars(
        watching,
        () => {},
        (_live, message?: Text) => states.push(textOf(message ?? '')),
      )
      await feed.getBars({ symbol: REF, interval, limit: 500, signal, offline: () => {} })
      await advance(Date.parse('2024-10-20T10:00:00+08:00') - day('2024-10-16'))
      // 只有历史、还没推过，和周日又推了一遍周五那根，写的都是周五。
      for (const again of [false, true]) {
        if (again) online.push(last)
        online.status(false, '连不上')
        expect(states.at(-1)).toBe(`行情断了，数据停在 ${text}，会自动重试`)
      }
      stop()
    }
  })

  it('断线前推来了新柱：停在新推的那根', async () => {
    const { online, view, watch } = setup()
    const chart = watch()
    await view()
    online.push(bar('2024-10-16'))
    online.status(false, '连不上')
    expect(chart.states.at(-1)).toEqual([false, '行情断了，数据停在 10-16，会自动重试'])
    chart.stop()
  })

  it('订阅不接离线源：报断开', async () => {
    const { online, local, view, watch } = setup()
    online.down = true
    const chart = watch()
    await view()
    online.status(false, '连不上')
    // 图上只有一句，不写哪家为什么不行；原因在「最近一次取数」里。
    expect(chart.states.at(-1)).toEqual([false, '行情断了，会自动重试'])
    expect(local.subscribed).not.toHaveBeenCalled()
    chart.stop()
  })

  it('看图的各家都没取到：只说一句、指去数据源页，完整原因留在最近一次取数里；别的请求照旧拿到原因', async () => {
    const { online, local, view, get, router } = setup()
    online.down = true
    local.fails = Infinity
    await expect(view()).rejects.toThrow(/^各家来源都没取到，原因见「设置 › 数据源」$/)
    expect(router.routing.matrix().find((row) => row.id === 'bars.daily')!.lastFetch).toMatchObject({
      ok: false,
      error: '公开数据断了',
    })
    await expect(get()).rejects.toThrow('公开数据断了')
  })

  it('手动选定的那一家没取到：看图的拿到它的原话，不说成各家都没取到', async () => {
    const { local, view, routing } = setup()
    await routing.set('bars.daily', 'offline')
    local.fails = Infinity
    await expect(view()).rejects.toThrow('没有这只')
  })

  it('离线数据翻到头说够不着，不当成没有更早的；用户自己选定它时照原样回空', async () => {
    const { online, view, get, routing, router } = setup()
    online.down = true
    await expect(view({ end: day('2024-10-01') })).rejects.toThrow()
    await routing.set('bars.daily', 'offline')
    // 看图的这一次照常记到「最近一次」。
    expect(await view()).toEqual(LOCAL)
    const row = router.routing.matrix().find((item) => item.id === 'bars.daily')!
    expect(row.lastFetch).toMatchObject({ source: 'offline', ok: true })
    // 自己选定的来源对提醒、扫描也给。
    expect(await get()).toEqual(LOCAL)
    expect(await get({ end: day('2024-10-01') })).toEqual([])
  })

  it('离线源这只给不出，不把它整个停用', async () => {
    const { online, local, view, log } = setup()
    online.down = true
    local.fails = 3
    for (let at = 0; at < 3; at++) await expect(view()).rejects.toThrow('各家来源都没取到')
    expect(log.mock.calls.flat().join()).not.toContain('@offline')
    expect(await view()).toEqual(LOCAL)
  })
})
