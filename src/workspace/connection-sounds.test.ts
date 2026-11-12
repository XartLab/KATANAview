// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { LocalServiceMonitor, LocalServiceState } from '../connections/local-service'
import type { ServiceLinkState } from '../connections/service-link'
import type { DataSource } from '../connections/source-types'
import type { StoragePort } from './model'
import { createFlapGate, FLAP_WINDOW_MS } from './connection-sounds'

// 连接、断线的提示音（#744）：去抖是纯逻辑（时刻由调用方给）；接线的测试用真的 playEvent 与提示音，换掉 AudioContext 数起了几个音，
// 时钟、计时器用假的。

describe('去抖：同一个连接 10 秒内的抖动只报一次', () => {
  it('已连接 → 断开 → 已连接 → 断开（都在 10 秒内）只报一次断开；之后到期也不补报', () => {
    const gate = createFlapGate()
    const seen = [
      gate.observe('a', 'up', 0),
      gate.observe('a', 'down', 1_000),
      gate.observe('a', 'up', 3_000),
      gate.observe('a', 'down', 5_000),
      gate.due(30_000),
    ].flat()
    expect(seen).toEqual([{ key: 'a', phase: 'down' }])
  })

  it('抖完停在连上：窗口到了补一次连上；第一次连上、一开始就断着、用户关掉都不报', () => {
    const gate = createFlapGate()
    expect(gate.observe('a', 'up', 0)).toEqual([])
    expect(gate.observe('a', 'down', 1_000)).toEqual([{ key: 'a', phase: 'down' }])
    expect(gate.observe('a', 'up', 2_000)).toEqual([])
    expect(gate.nextAt()).toBe(1_000 + FLAP_WINDOW_MS)
    expect(gate.due(1_000 + FLAP_WINDOW_MS - 1)).toEqual([])
    expect(gate.due(1_000 + FLAP_WINDOW_MS)).toEqual([{ key: 'a', phase: 'up' }])
    expect(gate.nextAt()).toBeNull()
    // 一开始就断着：没连上过，不报；连上了也不报（那是第一次连上）。
    expect([...gate.observe('b', 'down', 0), ...gate.observe('b', 'up', 20_000)]).toEqual([])
    // 正在连接（中间态）不算变化；用户关掉了忘掉它，再开、再连上不报。
    expect(gate.observe('b', 'between', 21_000)).toEqual([])
    expect([...gate.observe('b', 'gone', 40_000), ...gate.observe('b', 'up', 40_001)]).toEqual([])
  })

  it('断了的清单（断线横幅，#1803）：报过断开、还没报恢复的才算，跟声音同起同落', () => {
    const gate = createFlapGate()
    gate.observe('a', 'up', 0)
    gate.observe('b', 'up', 0)
    // 一开始就断着的不算（没连上过）。
    gate.observe('c', 'down', 0)
    gate.observe('b', 'down', 2_000)
    gate.observe('a', 'down', 1_000)
    expect(gate.lost()).toEqual([
      { key: 'a', since: 1_000 },
      { key: 'b', since: 2_000 },
    ])
    // 窗口内恢复：声音还没补报连上，清单里也还在；窗口到了一起落。
    gate.observe('a', 'up', 3_000)
    expect(gate.lost().map((item) => item.key)).toEqual(['a', 'b'])
    gate.due(1_000 + FLAP_WINDOW_MS)
    expect(gate.lost().map((item) => item.key)).toEqual(['b'])
    // 用户关掉了就忘掉。
    gate.observe('b', 'gone', 20_000)
    expect(gate.lost()).toEqual([])
  })
})

/** 换掉 AudioContext：数一数起了几个振荡器（紧急警告一声是 3 个音符 × 3 层泛音 = 9 个，确认是 3 个）。 */
function countTones() {
  const counter = { tones: 0 }
  const node = { connect: (next: unknown) => next }
  class FakeContext {
    state = 'running'
    currentTime = 0
    destination = {}
    resume() {
      return Promise.resolve()
    }
    createOscillator() {
      return {
        ...node,
        frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        start: () => {
          counter.tones += 1
        },
        stop() {},
      }
    }
    createGain() {
      return {
        ...node,
        gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
      }
    }
  }
  vi.stubGlobal('AudioContext', FakeContext)
  return counter
}

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

/** 一套假的本机服务、行情通道与数据源清单（币安一个数据源，偏好里默认开着），状态由测试改。 */
function fakeConnections() {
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
  const source: DataSource = {
    id: 'service:binance',
    venues: ['BINANCE'],
    name: '币安（本机服务）',
    scope: '',
    note: '',
    state: 'ready',
  } as Partial<DataSource> as DataSource
  let listed: readonly DataSource[] = [source]
  const monitor: LocalServiceMonitor = { get: () => service, endpoint: () => null, subscribe, refresh() {} }
  return {
    deps: {
      monitor,
      link: { state: () => link, subscribe },
      sources: { list: () => listed, subscribe },
      now: () => Date.now(),
    },
    /** 行情通道断了（数据源卡片变黄）或又连上。 */
    setLink(up: boolean) {
      link = up ? { status: 'up', version: '0.1.0' } : { status: 'retrying', message: '本机服务已断开' }
      notify()
    },
    /** 本机链路好好的，服务到交易所的行情断了（服务的能力声明报 disconnected）或又连上。 */
    setUpstream(up: boolean) {
      listed = [up ? source : { ...source, offline: '币安行情连接断开，正在重连' }]
      notify()
    },
    setService(next: LocalServiceState) {
      service = next
      notify()
    },
  }
}

// 每个测试重新载入 store 这一串模块，冷启动时第一次要几秒：放宽超时。
describe('连接、断线的提示音', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  // 每个测试重新载入模块：提示音与逐事件设置是模块里的状态。
  const load = async () => ({
    ...(await import('./connection-sounds')),
    ...(await import('../panels/kit/sound-events')),
    ...(await import('../panels/kit/alert-sound')),
    ...(await import('./store')),
    ...(await import('./test-connections')),
  })

  it('数据源 已连接 → 断开 → 已连接 → 断开（都在 10 秒内）只响一次断开音', async () => {
    const audio = countTones()
    const { followConnectionSounds, createConsoleController, withServiceConnections } = await load()
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    expect(audio.tones).toBe(0)
    vi.advanceTimersByTime(1_000)
    net.setLink(false)
    vi.advanceTimersByTime(2_000)
    net.setLink(true)
    vi.advanceTimersByTime(2_000)
    net.setLink(false)
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(9)
    stop()
  })

  it('断开后 10 秒内恢复并停在连上：先响断开音，窗口到了补一声连接音', async () => {
    const audio = countTones()
    const { followConnectionSounds, createConsoleController, withServiceConnections } = await load()
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    net.setLink(false)
    expect(audio.tones).toBe(9)
    vi.advanceTimersByTime(2_000)
    net.setLink(true)
    expect(audio.tones).toBe(9)
    vi.advanceTimersByTime(FLAP_WINDOW_MS)
    expect(audio.tones).toBe(12)
    stop()
  })

  it('本机链路好好的、交易所的行情断了：也响断开音，恢复后补一声连接音', async () => {
    const audio = countTones()
    const { followConnectionSounds, createConsoleController, withServiceConnections } = await load()
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    net.setUpstream(false)
    expect(audio.tones).toBe(9)
    vi.advanceTimersByTime(FLAP_WINDOW_MS)
    net.setUpstream(true)
    vi.advanceTimersByTime(FLAP_WINDOW_MS)
    expect(audio.tones).toBe(12)
    stop()
  })

  it('关掉「数据源断开」事件后不响', async () => {
    const audio = countTones()
    const {
      followConnectionSounds,
      createConsoleController,
      withServiceConnections,
      setSoundEvents,
      decodeSoundEvents,
    } = await load()
    setSoundEvents(decodeSoundEvents({ sourceDown: { on: false } }))
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    net.setLink(false)
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(0)
    stop()
  })

  it('顶栏静音时不响', async () => {
    const audio = countTones()
    const {
      followConnectionSounds,
      createConsoleController,
      withServiceConnections,
      setSoundSettings,
      toggledSound,
      DEFAULT_SOUND,
    } = await load()
    setSoundSettings(toggledSound(DEFAULT_SOUND))
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    net.setLink(false)
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(0)
    stop()
  })

  it('本机服务断开：服务与数据源一起断，紧急警告只响一声；关掉了「数据源断开」照样有「本机服务断开」', async () => {
    const audio = countTones()
    const {
      followConnectionSounds,
      createConsoleController,
      withServiceConnections,
      setSoundEvents,
      decodeSoundEvents,
    } = await load()
    setSoundEvents(decodeSoundEvents({ sourceDown: { on: false } }))
    const net = fakeConnections()
    const stop = followConnectionSounds(withServiceConnections(createConsoleController(memory())), net.deps)
    net.setService({ status: 'disconnected', message: '本机服务已退出', wasConnected: true })
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(9)
    stop()
  })

  it('断线横幅的状态：服务断了，服务与数据源都进清单；恢复后清空、恢复次数加一；用户关掉断着的数据源清空但不算恢复', async () => {
    const {
      followConnectionSounds,
      createConsoleController,
      withServiceConnections,
      createIncidentStore,
      SERVICE_KEY,
    } = await load()
    const incidents = createIncidentStore()
    const net = fakeConnections()
    const controller = withServiceConnections(createConsoleController(memory()))
    const stop = followConnectionSounds(controller, { ...net.deps, incidents })
    expect(incidents.state).toEqual({ lost: [], recoveries: 0 })
    vi.advanceTimersByTime(1_000)
    const at = Date.now()
    net.setService({ status: 'disconnected', message: '本机服务已退出', wasConnected: true })
    expect(incidents.state.lost.map((item) => item.key).sort()).toEqual(['service:binance', SERVICE_KEY].sort())
    expect(incidents.state.lost.every((item) => item.since === at)).toBe(true)
    vi.advanceTimersByTime(30_000)
    net.setService({ status: 'connected', version: '0.1.0', latencyMs: 5 })
    expect(incidents.state).toEqual({ lost: [], recoveries: 2 })
    // 行情通道断了只有数据源断；用户在连接窗里关掉它：清单空了，恢复次数不变。
    vi.advanceTimersByTime(30_000)
    net.setLink(false)
    expect(incidents.state.lost.map((item) => item.key)).toEqual(['service:binance'])
    controller.setConnection('service:binance', false)
    expect(incidents.state).toEqual({ lost: [], recoveries: 2 })
    stop()
  })

  it('用户在连接窗里关掉数据源不响；停了以后不再响', async () => {
    const audio = countTones()
    const { followConnectionSounds, createConsoleController, withServiceConnections } = await load()
    const net = fakeConnections()
    const controller = withServiceConnections(createConsoleController(memory()))
    const stop = followConnectionSounds(controller, net.deps)
    controller.setConnection('service:binance', false)
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(0)
    controller.setConnection('service:binance', true)
    stop()
    net.setLink(false)
    vi.advanceTimersByTime(30_000)
    expect(audio.tones).toBe(0)
  })
})
