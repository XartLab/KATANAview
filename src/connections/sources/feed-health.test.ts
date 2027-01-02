// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { ageLabel, feedEvents, feedRows, FEED_STALE_MS, feedStateLabel, holdRows, type FeedRow } from './feed-health'
import type { FeedTrafficEntry } from './feed-traffic'
import type { LocalServiceState } from '../service/local-service'
import { SILENCE_MS, type ServiceLinkState } from '../service/service-link'
import type { DataSource } from './source-types'

// 行情源的健康（#1666）：状态照连接窗卡片的说法，订阅数与最近数据来自流量表，「没在更新」的阈值与事件的文字。

const source = (id: string, patch: Partial<DataSource> = {}): DataSource =>
  ({
    id: `service:${id}`,
    venues: [id],
    name: `${id}（本机服务）`,
    scope: '',
    note: '',
    state: 'ready',
    ...patch,
  }) as DataSource

const UP: LocalServiceState = { status: 'connected', version: '0.1.0', latencyMs: 5 }
const LINK_UP: ServiceLinkState = { status: 'up', version: '0.1.0' }
const traffic = (...entries: FeedTrafficEntry[]) => new Map(entries.map((entry) => [entry.source, entry]))

const rowsOf = (
  patch: {
    sources?: DataSource[]
    service?: LocalServiceState
    link?: ServiceLinkState
    entries?: FeedTrafficEntry[]
    now?: number
    opened?: string[]
  } = {},
) =>
  feedRows({
    sources: patch.sources ?? [source('sim')],
    opened: patch.opened ?? ['service:sim'],
    service: patch.service ?? UP,
    link: patch.link ?? LINK_UP,
    traffic: traffic(...(patch.entries ?? [])),
    now: patch.now ?? 100_000,
  })

describe('行情源的状态', () => {
  it('只列开着的数据源；好好的是已连，名字去掉「（本机服务）」', () => {
    const rows = rowsOf({ sources: [source('sim'), source('binance')], opened: ['service:sim'] })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ rawId: 'sim', name: 'sim', state: 'connected', tone: 'ok', detail: '已连接' })
  })

  it('行情通道在退避重连、服务到交易所的行情断了：重连中', () => {
    expect(rowsOf({ link: { status: 'retrying', message: '断了' } })[0]).toMatchObject({ state: 'reconnecting' })
    expect(rowsOf({ sources: [source('sim', { offline: '币安行情连接断开，正在重连' })] })[0]).toMatchObject({
      state: 'reconnecting',
      detail: '已开启，币安行情连接断开，正在重连',
    })
  })

  it('正在连：连接中；服务没连上、请求出错：断开，出错是红灯', () => {
    expect(rowsOf({ link: { status: 'connecting' } })[0]).toMatchObject({ state: 'connecting', tone: 'on' })
    const down = { status: 'disconnected', message: '连不上', wasConnected: true } as unknown as LocalServiceState
    expect(rowsOf({ service: down })[0]).toMatchObject({ state: 'down', tone: 'warn' })
    const failure = { category: 'region' as const, text: 'HTTP 451' }
    expect(rowsOf({ sources: [source('sim', { failure })] })[0]).toMatchObject({
      state: 'down',
      tone: 'danger',
      detail: '出错：HTTP 451',
    })
  })

  it('状态的中文名', () => {
    expect((['connected', 'connecting', 'reconnecting', 'down'] as const).map(feedStateLabel)).toEqual([
      '已连',
      '连接中',
      '重连中',
      '断开',
    ])
  })
})

describe('订阅数与「没在更新」', () => {
  const entry = (patch: Partial<FeedTrafficEntry> = {}): FeedTrafficEntry => ({
    source: 'sim',
    subscriptions: 2,
    lastDataAt: 90_000,
    since: 50_000,
    ...patch,
  })

  it('订阅数与最近数据取自流量表；没订阅的行不带最近数据', () => {
    expect(rowsOf({ entries: [entry()] })[0]).toMatchObject({ subscriptions: 2, lastDataAt: 90_000, stale: false })
    expect(rowsOf({ entries: [entry({ subscriptions: 0, since: null })] })[0]).toMatchObject({
      subscriptions: 0,
      lastDataAt: null,
      stale: false,
    })
    expect(rowsOf()[0]).toMatchObject({ subscriptions: 0, lastDataAt: null, stale: false })
  })

  it('阈值借行情链路的静默上限（25 秒）：刚好到不算，超过才标', () => {
    expect(FEED_STALE_MS).toBe(SILENCE_MS)
    const at = 90_000 + FEED_STALE_MS
    expect(rowsOf({ entries: [entry()], now: at })[0].stale).toBe(false)
    expect(rowsOf({ entries: [entry()], now: at + 1 })[0].stale).toBe(true)
  })

  it('订阅以来一帧也没收到：从订阅开始算；订阅以前的数据不算', () => {
    const none = entry({ lastDataAt: null, since: 60_000 })
    expect(rowsOf({ entries: [none], now: 60_000 + FEED_STALE_MS })[0].stale).toBe(false)
    expect(rowsOf({ entries: [none], now: 60_000 + FEED_STALE_MS + 1 })[0].stale).toBe(true)
    const old = entry({ lastDataAt: 10_000, since: 60_000 })
    expect(rowsOf({ entries: [old], now: 60_000 + FEED_STALE_MS })[0].stale).toBe(false)
  })

  it('没连上的不标「没在更新」（那是断开，不是断流）', () => {
    const stale = entry({ lastDataAt: 1_000 })
    expect(rowsOf({ entries: [stale], link: { status: 'retrying', message: '断了' } })[0]).toMatchObject({
      state: 'reconnecting',
      stale: false,
    })
  })

  it('距今多久的写法', () => {
    expect([0, 3_400, 59_999, 60_000, 150_000, 7_200_000].map(ageLabel)).toEqual([
      '0 秒前',
      '3 秒前',
      '59 秒前',
      '1 分钟前',
      '2 分钟前',
      '2 小时前',
    ])
  })
})

describe('写进日志的事件', () => {
  const base = (patch: Partial<FeedRow> = {}): FeedRow => ({
    id: 'service:sim',
    rawId: 'sim',
    name: '模拟行情',
    state: 'connected',
    tone: 'ok',
    detail: '已连接',
    subscriptions: 1,
    lastDataAt: 99_000,
    freshness: 'live',
    stale: false,
    staleMs: FEED_STALE_MS,
    staleSymbol: null,
    ...patch,
  })
  const prev = (...rows: FeedRow[]) => new Map(rows.map((row) => [row.id, row]))
  const who = { rawId: 'sim', name: '模拟行情' }

  it('首次看到已连的：已连接；没变化：不写', () => {
    expect(feedEvents(prev(), [base()], 100_000)).toEqual([{ level: 'info', row: who, message: '已连接' }])
    expect(feedEvents(prev(base()), [base()], 100_000)).toEqual([])
  })

  it('已连 → 重连中 → 已连：警告一条，再一条「已恢复连接」', () => {
    const reconnecting = base({ state: 'reconnecting', tone: 'warn', detail: '已开启，行情通道断开了，正在重连' })
    expect(feedEvents(prev(base()), [reconnecting], 100_000)).toEqual([
      { level: 'warn', row: who, message: '重连中：已开启，行情通道断开了，正在重连' },
    ])
    expect(feedEvents(prev(reconnecting), [base()], 100_000)).toEqual([
      { level: 'info', row: who, message: '已恢复连接' },
    ])
  })

  it('断开：黄灯是警告「断开：…」；红灯是错误，原因里已有「出错：」不重复', () => {
    const warn = base({ state: 'down', tone: 'warn', detail: '已开启，本机服务没连上' })
    expect(feedEvents(prev(base()), [warn], 100_000)[0]).toMatchObject({
      level: 'warn',
      message: '断开：已开启，本机服务没连上',
    })
    const danger = base({ state: 'down', tone: 'danger', detail: '出错：HTTP 451' })
    expect(feedEvents(prev(base()), [danger], 100_000)[0]).toMatchObject({ level: 'error', message: '出错：HTTP 451' })
  })

  it('没在更新：写一次，带订阅数与多久没数据；数据回来写「数据恢复更新」', () => {
    const stale = base({ stale: true, lastDataAt: 60_000 })
    const [event] = feedEvents(prev(base()), [stale], 100_000)
    expect(event).toMatchObject({ level: 'warn' })
    expect(event.message).toBe('没在更新：1 个订阅，最近一条数据在 40 秒前（超过 25 秒没有新数据）')
    expect(feedEvents(prev(stale), [stale], 101_000)).toEqual([])
    expect(feedEvents(prev(stale), [base()], 101_000)).toEqual([{ level: 'info', row: who, message: '数据恢复更新' }])
  })

  it('行情源不在了：写一条不再监控', () => {
    expect(feedEvents(prev(base()), [], 100_000)).toEqual([expect.objectContaining({ level: 'info', row: who })])
  })
})

describe('服务没连上时保留已开启的行', () => {
  const row = rowsOf({ entries: [{ source: 'sim', subscriptions: 2, lastDataAt: 90_000, since: 50_000 }] })[0]

  it('服务连着：原样，消失的行不补', () => {
    expect(holdRows([row], [], true)).toEqual([])
  })

  it('服务没连上：上一次有、这一次没有的行补回来，标成断开，不再标「没在更新」', () => {
    const [held] = holdRows([{ ...row, stale: true }], [], false)
    expect(held).toMatchObject({ id: row.id, name: row.name, state: 'down', tone: 'warn', stale: false })
    expect(held.detail).toBe('已开启，本机服务没连上')
  })

  it('这一次还在的行不重复补', () => {
    expect(holdRows([row], [row], false)).toEqual([row])
  })
})

describe('品种自适应断流判定', () => {
  it('热门品种（阈值 5 秒）静默 6 秒立刻报「没在更新」并写明品种与 5 秒阈值', () => {
    const entry: FeedTrafficEntry = {
      source: 'sim',
      subscriptions: 1,
      lastDataAt: 90_000,
      since: 50_000,
      streams: [
        {
          key: 'trades.subscribe:BTCUSDT.BINANCE',
          symbol: 'BTCUSDT.BINANCE',
          lastDataAt: 90_000,
          since: 50_000,
          staleMs: 5_000,
          samples: 24,
          sparse: false,
        },
      ],
    }
    expect(rowsOf({ entries: [entry], now: 95_000 })[0].stale).toBe(false)
    const stalled = rowsOf({ entries: [entry], now: 96_000 })[0]
    expect(stalled).toMatchObject({ stale: true, staleMs: 5_000, staleSymbol: 'BTCUSDT.BINANCE' })
    const liveRow = rowsOf({ entries: [entry], now: 92_000 })[0]
    const [event] = feedEvents(new Map([[liveRow.id, liveRow]]), [stalled], 96_000)
    expect(event.message).toBe('没在更新：BTCUSDT.BINANCE（1 个订阅），最近一条数据在 6 秒前（超过 5 秒没有新数据）')
  })

  it('冷门品种（阈值 10 分钟）静默 5 分钟不误报，静默超 10 分钟才报', () => {
    const entry: FeedTrafficEntry = {
      source: 'sim',
      subscriptions: 1,
      lastDataAt: 100_000,
      since: 0,
      streams: [
        {
          key: 'trades.subscribe:KSMUSD.KRAKEN',
          symbol: 'KSMUSD.KRAKEN',
          lastDataAt: 100_000,
          since: 0,
          staleMs: 600_000,
          samples: 20,
          sparse: false,
        },
      ],
    }
    expect(rowsOf({ entries: [entry], now: 400_000 })[0]).toMatchObject({ stale: false, staleMs: 600_000 })
    const stalled = rowsOf({ entries: [entry], now: 701_000 })[0]
    expect(stalled).toMatchObject({ stale: true, staleMs: 600_000, staleSymbol: 'KSMUSD.KRAKEN' })
  })

  it('同源同时订热门与冷门品种：热门悄悄断了 6 秒即报，冷门正常静默不误报', () => {
    const entry: FeedTrafficEntry = {
      source: 'sim',
      subscriptions: 2,
      lastDataAt: 95_000,
      since: 0,
      streams: [
        {
          key: 'trades.subscribe:BTCUSDT',
          symbol: 'BTCUSDT',
          lastDataAt: 90_000,
          since: 0,
          staleMs: 5_000,
          samples: 30,
          sparse: false,
        },
        {
          key: 'trades.subscribe:KSMUSD',
          symbol: 'KSMUSD',
          lastDataAt: 95_000,
          since: 0,
          staleMs: 600_000,
          samples: 20,
          sparse: false,
        },
      ],
    }
    const row = rowsOf({ entries: [entry], now: 96_000 })[0]
    expect(row).toMatchObject({ stale: true, staleSymbol: 'BTCUSDT', lastDataAt: 90_000, staleMs: 5_000 })
  })

  it('强平等稀疏流未暖机时不拖累正常行情流误报', () => {
    const entry: FeedTrafficEntry = {
      source: 'sim',
      subscriptions: 2,
      lastDataAt: 99_000,
      since: 0,
      streams: [
        {
          key: 'bars.subscribe:BTCUSDT',
          symbol: 'BTCUSDT',
          lastDataAt: 99_000,
          since: 0,
          staleMs: 5_000,
          samples: 30,
          sparse: false,
        },
        {
          key: 'liquidations.subscribe:BTCUSDT',
          symbol: 'BTCUSDT',
          lastDataAt: null,
          since: 0,
          staleMs: 25_000,
          samples: 0,
          sparse: true,
        },
      ],
    }
    expect(rowsOf({ entries: [entry], now: 100_000 })[0]).toMatchObject({ stale: false, freshness: 'live' })
  })
})
