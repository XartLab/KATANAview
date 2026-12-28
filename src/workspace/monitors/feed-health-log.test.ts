// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { FEED_STALE_MS } from '../../connections/sources/feed-health'
import type { FeedTrafficEntry } from '../../connections/sources/feed-traffic'
import type { LocalServiceMonitor, LocalServiceState } from '../../connections/service/local-service'
import type { ServiceLinkState } from '../../connections/service/service-link'
import type { DataSource } from '../../connections/sources/source-types'
import { createLog } from '../../logging/log'
import { FLAP_WINDOW_MS } from './connection-sounds'
import { FEED_CHECK_MS, followFeedHealthLog } from './feed-health-log'
import type { StoragePort } from '../model'

// 行情源的连接事件写进日志（#1666）：连上、断开、重连、断流都按「数据源自己那一支」写，带来源与级别；服务没连上时不误报「不再监控」。
// 假的本机服务、行情通道、数据源清单、流量表，状态由测试改；计时器与时钟用假的。

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

function fakeNet() {
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  let service: LocalServiceState = { status: 'connected', version: '0.1.0', latencyMs: 5 }
  let link: ServiceLinkState = { status: 'up', version: '0.1.0' }
  const binance = {
    id: 'service:binance',
    venues: ['BINANCE'],
    name: '币安（本机服务）',
    scope: '',
    note: '',
    state: 'ready',
  } as Partial<DataSource> as DataSource
  let listed: readonly DataSource[] = [binance]
  let entries = new Map<string, FeedTrafficEntry>()
  const monitor: LocalServiceMonitor = { get: () => service, endpoint: () => null, subscribe, refresh() {} }
  return {
    deps: {
      monitor,
      link: { state: () => link, subscribe },
      sources: { list: () => listed, subscribe },
      traffic: { snapshot: () => entries, subscribe },
      now: () => Date.now(),
    },
    setLink(up: boolean) {
      link = up ? { status: 'up', version: '0.1.0' } : { status: 'retrying', message: '本机服务已断开' }
      notify()
    },
    setService(next: LocalServiceState) {
      service = next
      notify()
    },
    setListed(present: boolean) {
      listed = present ? [binance] : []
      notify()
    },
    setTraffic(next: FeedTrafficEntry[]) {
      entries = new Map(next.map((entry) => [entry.source, entry]))
      notify()
    },
  }
}

const lines = (log: ReturnType<typeof createLog>) =>
  log.entries().map((entry) => `${entry.level} ${entry.source} ${entry.message}`)

// 每个测试重新载入 store 这一串模块，冷启动时第一次要几秒：放宽超时。
describe('行情源事件写进日志', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
  })

  const start = async () => {
    const { createConsoleController } = await import('../store')
    const { withServiceConnections } = await import('./test-connections')
    const net = fakeNet()
    const sink = createLog()
    const stop = followFeedHealthLog(withServiceConnections(createConsoleController(memory())), { ...net.deps, sink })
    return { net, sink, stop }
  }

  it('开着的数据源：已连接；行情通道断了写警告，回来写「已恢复连接」，来源是这个数据源自己那一支', async () => {
    const { net, sink, stop } = await start()
    expect(lines(sink)).toEqual(['info connections.data.binance 已连接'])
    net.setLink(false)
    net.setLink(true)
    expect(lines(sink)).toEqual([
      'info connections.data.binance 已连接',
      'warn connections.data.binance 重连中：已开启，行情通道断开了，正在重连',
      'info connections.data.binance 已恢复连接',
    ])
    stop()
  })

  it('订阅在、却超过阈值没收到数据：写一条「没在更新」，数据回来写恢复；每秒检查一次', async () => {
    const { net, sink, stop } = await start()
    const at = Date.now()
    net.setTraffic([{ source: 'binance', subscriptions: 3, lastDataAt: at, since: at }])
    vi.advanceTimersByTime(FEED_STALE_MS)
    expect(lines(sink)).toEqual(['info connections.data.binance 已连接'])
    vi.advanceTimersByTime(FEED_CHECK_MS * 2)
    expect(lines(sink)[1]).toMatch(/^warn connections\.data\.binance 没在更新：3 个订阅，最近一条数据在 2\d 秒前/)
    vi.advanceTimersByTime(FEED_CHECK_MS * 5)
    expect(lines(sink)).toHaveLength(2)
    net.setTraffic([{ source: 'binance', subscriptions: 3, lastDataAt: Date.now(), since: at }])
    expect(lines(sink)[2]).toBe('info connections.data.binance 数据恢复更新')
    stop()
  })

  it('本机服务断了又回来、期间数据源清单暂时是空的：写断开与恢复，不写「不再监控」', async () => {
    const { net, sink, stop } = await start()
    net.setService({ status: 'disconnected', message: '连不上', wasConnected: true } as unknown as LocalServiceState)
    net.setListed(false)
    vi.advanceTimersByTime(FLAP_WINDOW_MS * 3)
    net.setService({ status: 'connected', version: '0.1.0', latencyMs: 5 })
    vi.advanceTimersByTime(FLAP_WINDOW_MS - 2_000)
    net.setListed(true)
    expect(lines(sink)).toEqual([
      'info connections.data.binance 已连接',
      'warn connections.data.binance 断开：已开启，本机服务没连上',
      'info connections.data.binance 已恢复连接',
    ])
    stop()
  })

  it('服务一断连接列表马上空了：照样写一条断开（上一次的行补回来），不写「不再监控」', async () => {
    const { net, sink, stop } = await start()
    net.setListed(false)
    net.setService({ status: 'disconnected', message: '连不上', wasConnected: true } as unknown as LocalServiceState)
    vi.advanceTimersByTime(FLAP_WINDOW_MS * 3)
    expect(lines(sink)).toEqual([
      'info connections.data.binance 已连接',
      'warn connections.data.binance 断开：已开启，本机服务没连上',
    ])
    stop()
  })

  it('服务连着、数据源清单里一直没有它（缺席满 10 秒）：写「不再监控」', async () => {
    const { net, sink, stop } = await start()
    net.setListed(false)
    vi.advanceTimersByTime(FLAP_WINDOW_MS - 2_000)
    expect(lines(sink)).toEqual(['info connections.data.binance 已连接'])
    vi.advanceTimersByTime(3_000)
    expect(lines(sink)).toEqual([
      'info connections.data.binance 已连接',
      'info connections.data.binance 不再监控：连接已关闭，或本机服务的数据源清单里没有它了',
    ])
    stop()
  })

  it('停止以后不再写', async () => {
    const { net, sink, stop } = await start()
    stop()
    net.setLink(false)
    vi.advanceTimersByTime(60_000)
    expect(lines(sink)).toEqual(['info connections.data.binance 已连接'])
  })
})
