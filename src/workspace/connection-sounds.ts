// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'
import { openSourceIds } from '../connections/connection'
import { describeSourceCard } from '../connections/connection-view'
import { localService, type LocalServiceMonitor } from '../connections/local-service'
import type { ServiceLinkState } from '../connections/service-link'
import { serviceLink, serviceSources } from '../connections/service-sources'
import type { DataSource } from '../connections/source-types'
import { playEvent, type SoundEventId } from '../panels/kit/sound-events'
import type { ConsoleController } from './store'

// 连接与断线的提示音（#744）：照 ATAS Sound Settings 的连上 / 断开服务器。
// 状态怎么算不另起一套：数据源照连接窗卡片的说法（describeSourceCard，灯是绿的「已连接」算连上，黄的、红的算断开或出错，
// 「正在连接…」这种中间态不算变化）；本机服务照顶栏的 LocalServiceMonitor（connected / disconnected）。
// 只在「已连接 → 断开或出错」时响断开音、恢复时响连接音：打开页面时的第一次连上、用户自己在连接窗里关掉，都不响。
// 去抖（FlapGate）：同一个连接 10 秒内来回抖，只报第一次变化；10 秒到了状态和报过的不一样，再补报一次（抖完停在断开就不再响，停在连上补一声连接音）。
<<<<<<< HEAD
// 顶栏下的断线横幅（shell/IncidentBar，#1803）用同一份判断：报过断开、还没报恢复的连接就是「断了的」，跟断开音、连接音同起同落，
// 横幅不会比声音多抖一次。清单在 connectionIncidents 里。
=======
// 数据源清单里没有了的连接（服务重启时清单暂时是空的）从去抖里忘掉（#1307）：再出现时当新的，跟打开页面时一样，第一次连上不响。
>>>>>>> origin/main

/** 同一个连接这么久之内的抖动只响一次。 */
export const FLAP_WINDOW_MS = 10_000

/** 一次观察：连上、断开或出错、中间态（正在连接，不算变化）、不看了（用户关掉了这个数据源）。 */
export type Phase = 'up' | 'down' | 'between' | 'gone'
export type Announce = { key: string; phase: 'up' | 'down' }

type Entry = {
  /** 最近一次报过的状态；null 是还没连上过（一开始就是断的不报）。 */
  announced: 'up' | 'down' | null
  current: 'up' | 'down'
  /** 最近一次报的时刻。 */
  at: number
}

/** 报过断开、还没报恢复的一个连接；since 是报断开的时刻。 */
export type LostConnection = { key: string; since: number }

export type FlapGate = {
  /** 看到一个连接的状态：要报的话返回它（最多一条）。 */
  observe(key: string, phase: Phase, now: number): Announce[]
  /** 去抖窗口到期、状态和报过的不一样的，现在补报。 */
  due(now: number): Announce[]
  /** 下一次要补报检查的时刻；没有待补报的是 null。 */
  nextAt(): number | null
<<<<<<< HEAD
  /** 报过断开、还没报恢复的连接，按断开先后。 */
  lost(): LostConnection[]
=======
  /** 只留这些连接，别的忘掉（不报，也不再补报）。 */
  retain(keys: ReadonlySet<string>): void
>>>>>>> origin/main
}

/** 纯逻辑：不碰时钟、计时器和声音，时刻由调用方给。 */
export function createFlapGate(windowMs: number = FLAP_WINDOW_MS): FlapGate {
  const entries = new Map<string, Entry>()
  const settle = (key: string, entry: Entry, now: number): Announce[] => {
    if (entry.announced === null) {
      // 第一次连上：记下，不响。
      if (entry.current === 'up') entry.announced = 'up'
      return []
    }
    if (entry.current === entry.announced || now - entry.at < windowMs) return []
    entry.announced = entry.current
    entry.at = now
    return [{ key, phase: entry.current }]
  }
  return {
    observe(key, phase, now) {
      if (phase === 'gone') {
        entries.delete(key)
        return []
      }
      if (phase === 'between') return []
      const entry = entries.get(key)
      if (!entry) {
        entries.set(key, { announced: phase === 'up' ? 'up' : null, current: phase, at: -Infinity })
        return []
      }
      entry.current = phase
      return settle(key, entry, now)
    },
    due(now) {
      return [...entries].flatMap(([key, entry]) => settle(key, entry, now))
    },
<<<<<<< HEAD
    lost() {
      return [...entries]
        .filter(([, entry]) => entry.announced === 'down')
        .map(([key, entry]) => ({ key, since: entry.at }))
        .sort((a, b) => a.since - b.since)
=======
    retain(keys) {
      for (const key of entries.keys()) if (!keys.has(key)) entries.delete(key)
>>>>>>> origin/main
    },
    nextAt() {
      let next: number | null = null
      for (const entry of entries.values()) {
        if (entry.announced === null || entry.current === entry.announced) continue
        const at = entry.at + windowMs
        if (next === null || at < next) next = at
      }
      return next
    },
  }
}

<<<<<<< HEAD
/** 本机服务在断线清单里的键（数据源用自己的 id）。 */
export const SERVICE_KEY = 'local-service'

/**
 * 断线横幅读的状态：lost 是现在断着的连接；recoveries 每报一次恢复加一，横幅据此分清「都恢复了」和「断着的那个被用户关掉了」
 * （后者 lost 也会变空，但不是恢复，不该说「已恢复」）。
 */
export type ConnectionIncidents = { lost: readonly LostConnection[]; recoveries: number }
export type IncidentStore = ReturnType<typeof createIncidentStore>
export const createIncidentStore = () => createStore<ConnectionIncidents>({ lost: [], recoveries: 0 })
/** 应用里共用的那一份（main.tsx 启动的 followConnectionSounds 写，IncidentBar 读）。 */
export const connectionIncidents = createIncidentStore()

const sameLost = (a: readonly LostConnection[], b: readonly LostConnection[]) =>
  a.length === b.length && a.every((item, index) => item.key === b[index].key && item.since === b[index].since)
=======
/** 本机服务在去抖里的键（数据源的键是数据源 id）。 */
export const SERVICE_KEY = 'local-service'
>>>>>>> origin/main

/** 一个数据源的卡片灯换成连接的状态：绿灯是连上，黄、红是断开或出错，其余是中间态。 */
function sourcePhase(source: DataSource, on: boolean, monitor: LocalServiceMonitor, link: ServiceLinkState): Phase {
  if (!on) return 'gone'
  const { tone } = describeSourceCard(source, true, monitor.get(), link)
  if (tone === 'ok') return 'up'
  if (tone === 'warn' || tone === 'danger') return 'down'
  return 'between'
}

export type ConnectionSoundDeps = {
  monitor?: LocalServiceMonitor
  link?: { state(): ServiceLinkState; subscribe(listener: () => void): () => void }
  sources?: { list(): readonly DataSource[]; subscribe(listener: () => void): () => void }
  play?: (event: SoundEventId) => void
  /** 去抖以后要报的每一条也交给它（页签上的断线灯，#2291）：同一份结果，不另算一遍。 */
  onAnnounce?: (items: readonly Announce[]) => void
  now?: () => number
  windowMs?: number
  incidents?: IncidentStore
}

/**
 * 主线程启动：看着本机服务、行情通道、数据源清单与用户开着的数据源，状态一变就过一遍去抖，要报的按事件响（开关、选音、静音在 playEvent 里判）。
 * 同一次变化里几个数据源一起断（服务断了），断开音只响一声。返回停止的函数。
 */
export function followConnectionSounds(controller: ConsoleController, deps: ConnectionSoundDeps = {}): () => void {
  const monitor = deps.monitor ?? localService
  const link = deps.link ?? serviceLink
  const sources = deps.sources ?? serviceSources
  const play = deps.play ?? playEvent
  const now = deps.now ?? Date.now
  const incidents = deps.incidents ?? connectionIncidents
  const gate = createFlapGate(deps.windowMs)
  let timer: ReturnType<typeof setTimeout> | undefined

  const announce = (items: Announce[]) => {
    if (items.length) deps.onAnnounce?.(items)
    const events = new Set<SoundEventId>()
    for (const { key, phase } of items) {
      if (key === SERVICE_KEY) events.add(phase === 'up' ? 'serviceUp' : 'serviceDown')
      else events.add(phase === 'up' ? 'sourceUp' : 'sourceDown')
    }
    for (const event of events) play(event)
    // 第一次连上不报，所以报出来的「连上」都是恢复。
    const recovered = items.filter((item) => item.phase === 'up').length
    const lost = gate.lost()
    const before = incidents.state
    if (recovered === 0 && sameLost(lost, before.lost)) return
    incidents.setState(() => ({ lost, recoveries: before.recoveries + recovered }))
  }
  const schedule = () => {
    clearTimeout(timer)
    const at = gate.nextAt()
    if (at === null) return
    timer = setTimeout(
      () => {
        announce(gate.due(now()))
        schedule()
      },
      Math.max(0, at - now()),
    )
  }
  const check = () => {
    const at = now()
    const state = monitor.get()
    const servicePhase: Phase =
      state.status === 'connected' ? 'up' : state.status === 'disconnected' ? 'down' : 'between'
    const items = gate.observe(SERVICE_KEY, servicePhase, at)
    const opened = openSourceIds(controller.store.state.prefs.connections)
    const linkState = link.state()
    const listed = sources.list()
    for (const source of listed)
      items.push(...gate.observe(source.id, sourcePhase(source, opened.includes(source.id), monitor, linkState), at))
    // 清单里没有了的数据源（服务重启、清单暂时是空的）不再留着旧状态（#1307）。
    gate.retain(new Set([SERVICE_KEY, ...listed.map((source) => source.id)]))
    announce(items)
    schedule()
  }

  // 偏好里只看开着的数据源变了没有（别的偏好、工作区变了不用重算）。
  let connections = openSourceIds(controller.store.state.prefs.connections)
  const prefs = controller.store.subscribe(() => {
    if (openSourceIds(controller.store.state.prefs.connections) === connections) return
    connections = openSourceIds(controller.store.state.prefs.connections)
    check()
  })
  const stops = [monitor.subscribe(check), link.subscribe(check), sources.subscribe(check), () => prefs.unsubscribe()]
  check()
  return () => {
    clearTimeout(timer)
    for (const stop of stops) stop()
    // 不看了就不再说谁断着（不算恢复，recoveries 不变）。
    if (incidents.state.lost.length > 0) incidents.setState((state) => ({ ...state, lost: [] }))
  }
}
