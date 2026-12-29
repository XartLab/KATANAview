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

const bar = (date: string): Bar => ({ time: day(date), open: 1, high: 1, low: 1, close: 1, volume: 1 })
const HISTORY = ['2024-10-14', '2024-10-15'].map(bar)

/** 联网的公开数据和一个离线源；离线源的订阅故意报「在更新」，组合层要是拿它接订阅就露出来。 */
function setup() {
  const online = { down: false, push: (_bar: Bar) => {}, status: (_live: boolean, _message?: string) => {} }
  const builtin: AshareProvider = {
    id: 'ashare',
    name: '公开数据',
    provides: ['bars.daily'],
    open: () => ({
      feed: {
        getBars: async () => {
          if (online.down) throw new WireError('source_error', '公开数据断了')
          return HISTORY
        },
        subscribeBars: (_request, onBar, onStatus) => {
          online.push = onBar
          online.status = (live, message) => onStatus?.(live, message)
          return () => {}
        },
      },
    }),
  }
  const local = { fails: 0, subscribed: vi.fn() }
  const offline: AshareProvider = {
    id: 'offline',
    name: '离线源',
    provides: ['bars.daily'],
    auto: true,
    offline: { through: () => '2024-10-15' },
    open: () => ({
      feed: {
        getBars: async () => {
          if (local.fails-- > 0) throw new WireError('not_found', '没有这只')
          return HISTORY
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
  const router = createAshareRouter({
    base: ashareInfo(),
    builtin,
    query: async () => {
      throw new WireError('not_found', 'none')
    },
    providers: ashareProviderSet([offline]),
    store: createRoutingStore({}),
    log,
  })
  const feed = router.open({ now: () => 0, every: () => () => {} }).feed!
  const request = { symbol: REF, interval: 'D' }
  const get = (extra: { end?: number } = {}) => feed.getBars({ ...request, limit: 500, signal, ...extra })
  const watch = () => {
    const states: [boolean, string][] = []
    const bars: Bar[] = []
    const reset = vi.fn()
    const stop = feed.subscribeBars(
      request,
      (item) => bars.push(item),
      (live, message?: Text) => states.push([live, message === undefined ? '' : textOf(message)]),
      reset,
    )
    return { states, bars, reset, stop }
  }
  return { online, local, offline, builtin, router, log, get, watch }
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

  it('公开数据断了，新打开的图用离线的历史', async () => {
    const { online, get } = setup()
    online.down = true
    expect(await get()).toEqual(HISTORY)
  })

  it('开着的图保留图上的，不换成离线的；关掉再打开才用离线的', async () => {
    const { online, get, watch } = setup()
    await get()
    const chart = watch()
    online.down = true
    await expect(get()).rejects.toThrow('公开数据断了')
    // 往回翻历史不受这条限制。
    expect(await get({ end: day('2024-10-15') })).toEqual(HISTORY)
    chart.stop()
    expect(await get()).toEqual(HISTORY)
  })

  it('订阅不接离线源：报断开并写明数据停在哪天', async () => {
    const { online, local, get, watch } = setup()
    online.down = true
    await get()
    const chart = watch()
    online.status(false, '连不上')
    expect(chart.states).toEqual([[false, expect.stringContaining('连不上')]])
    expect(chart.states[0]![1]).toContain('本机离线数据，停在 2024-10-15')
    expect(local.subscribed).not.toHaveBeenCalled()
  })

  it('接回实时时图上还是离线历史：让图重取一次', async () => {
    const { online, get, watch } = setup()
    online.down = true
    await get()
    const chart = watch()
    online.status(false, '连不上')
    online.status(true)
    online.push(bar('2024-10-23'))
    online.push(bar('2024-10-23'))
    expect(chart.reset).toHaveBeenCalledTimes(1)
    expect(chart.bars).toHaveLength(2)
  })

  it('离线源这只给不出，不把它整个停用', async () => {
    const { online, local, get, log } = setup()
    online.down = true
    local.fails = 3
    for (let at = 0; at < 3; at++) await expect(get()).rejects.toThrow('公开数据断了')
    expect(log.mock.calls.flat().join()).not.toContain('@offline')
    expect(await get()).toEqual(HISTORY)
  })
})
