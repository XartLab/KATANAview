// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { LocalServiceMonitor, LocalServiceState, ServiceEndpoint } from '../service/local-service'
import { applyServiceMessage, startServiceFeeds, type ServiceFeeds, type ServiceMessage } from './service-feeds'
import { serviceLink, serviceSources } from './service-sources'

// 主线程把服务的地址和清单交给 Worker（{type:'service'}）：谁在什么时候发、Worker 收到后怎么用。
// 这里不开任何通道（链路是惰性的，没人要用就不连），只看地址与清单怎么流动。

const A: ServiceEndpoint = { url: 'http://127.0.0.1:5351', token: 'token-a' }
const B: ServiceEndpoint = { url: 'http://127.0.0.1:5352', token: 'token-b' }

function info(id = 'sim'): SourceInfo {
  return {
    id,
    venues: [id],
    name: id,
    scope: '开发与测试',
    note: '说明',
    firstTime: 0,
    state: 'ready',
    capabilities: Object.fromEntries(CAPABILITY_IDS.map((capability) => [capability, { ok: true }])),
  }
}

function fakeMonitor() {
  let state: LocalServiceState = { status: 'checking' }
  let healthy: ServiceEndpoint | null = null
  const listeners = new Set<() => void>()
  const monitor: LocalServiceMonitor = {
    get: () => state,
    endpoint: () => healthy,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh: () => {},
  } as LocalServiceMonitor
  return {
    monitor,
    become(next: LocalServiceState, endpoint: ServiceEndpoint | null = null) {
      state = next
      healthy = endpoint
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

function target() {
  const received: ServiceMessage[] = []
  return { received, postMessage: (message: ServiceMessage) => void received.push(message) }
}

let feeds: ServiceFeeds | null = null
afterEach(() => {
  feeds?.stop()
  feeds = null
  serviceSources.set([])
  serviceLink.setEndpoint(null)
})

describe('主线程把地址和清单交给 Worker', () => {
  it('新建的 Worker 马上拿到现在的状态；服务连上后地址发给所有 Worker，链路也用这个地址', () => {
    const world = fakeMonitor()
    feeds = startServiceFeeds(world.monitor)
    const worker = target()
    feeds.attach(worker)
    expect(worker.received).toEqual([{ type: 'service', endpoint: null, sources: [] }])

    world.become({ status: 'connected', version: '1', latencyMs: 5 }, A)
    expect(serviceLink.endpoint()).toEqual(A)
    expect(worker.received.at(-1)).toEqual({ type: 'service', endpoint: A, sources: [] })

    // 后来的 Worker 一上来就是现在的地址。
    const later = target()
    feeds.attach(later)
    expect(later.received).toEqual([{ type: 'service', endpoint: A, sources: [] }])
  })

  it('服务的清单变了也发；服务重启（地址与 token 都变）重新发，Worker 的链路据此重建', () => {
    const world = fakeMonitor()
    feeds = startServiceFeeds(world.monitor)
    const worker = target()
    feeds.attach(worker)
    world.become({ status: 'connected', version: '1', latencyMs: 5 }, A)
    serviceSources.set([info()])
    expect(worker.received.at(-1)).toMatchObject({ endpoint: A, sources: [{ id: 'sim' }] })

    world.become({ status: 'disconnected', message: '连不上本机服务', wasConnected: true })
    // 暂时连不上：地址留着，链路自己按退避重连，不清地址。
    expect(serviceLink.endpoint()).toEqual(A)
    world.become({ status: 'connected', version: '1', latencyMs: 5 }, B)
    expect(serviceLink.endpoint()).toEqual(B)
    expect(worker.received.at(-1)).toMatchObject({ endpoint: B, sources: [{ id: 'sim' }] })
  })

  it('服务没了（没有办法找到）才清地址', () => {
    const world = fakeMonitor()
    feeds = startServiceFeeds(world.monitor)
    const worker = target()
    feeds.attach(worker)
    world.become({ status: 'connected', version: '1', latencyMs: 5 }, A)
    world.become({ status: 'absent' })
    expect(serviceLink.endpoint()).toBeNull()
    expect(worker.received.at(-1)).toMatchObject({ endpoint: null })
  })

  it('停了以后不再发，也不再听 monitor', () => {
    const world = fakeMonitor()
    feeds = startServiceFeeds(world.monitor)
    const worker = target()
    feeds.attach(worker)
    feeds.stop()
    feeds = null
    const count = worker.received.length
    world.become({ status: 'connected', version: '1', latencyMs: 5 }, A)
    serviceSources.set([info()])
    expect(worker.received).toHaveLength(count)
    expect(world.listeners.size).toBe(0)
  })
})

describe('Worker 收到 {type:service}', () => {
  it('先放清单再换地址：清单一到 sourceById 就认得，地址设上时清单已经在了', () => {
    const seen: Array<ServiceEndpoint | null> = []
    const stop = serviceSources.subscribe(() => seen.push(serviceLink.endpoint()))
    applyServiceMessage({ type: 'service', endpoint: A, sources: [info()] })
    stop()
    expect(seen).toEqual([null])
    expect(serviceSources.get('service:sim')).not.toBeNull()
    expect(serviceLink.endpoint()).toEqual(A)
    expect(serviceLink.state().status).toBe('waiting')
    applyServiceMessage({ type: 'service', endpoint: null, sources: [] })
    expect(serviceSources.get('service:sim')).toBeNull()
    expect(serviceLink.state().status).toBe('idle')
  })

  it('清单在路上：服务在查或连上了而清单没到才算；到了、服务不在、停了都不算', async () => {
    vi.resetModules()
    const fresh = await import('./service-feeds')
    const { serviceSources: sources } = await import('./service-sources')
    expect(fresh.sourcesArriving()).toBe(false)
    const world = fakeMonitor()
    const running = fresh.startServiceFeeds(world.monitor)
    world.become({ status: 'checking' })
    expect(fresh.sourcesArriving()).toBe(true)
    world.become({ status: 'absent' })
    expect(fresh.sourcesArriving()).toBe(false)
    world.become({ status: 'connected', version: '1', latencyMs: 5 }, A)
    expect(fresh.sourcesArriving()).toBe(true)
    const heard = vi.fn()
    const stop = fresh.subscribeSourcesArriving(heard)
    sources.set([])
    expect(heard).toHaveBeenCalled()
    expect(fresh.sourcesArriving()).toBe(false)
    stop()
    running.stop()
  })
})
