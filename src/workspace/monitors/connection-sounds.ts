// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { openSourceIds } from '../../connections/connect/connection'
import { describeSourceCard } from '../../connections/connect/connection-view'
import { localService, type LocalServiceMonitor } from '../../connections/service/local-service'
import type { ServiceLinkState } from '../../connections/service/service-link'
import { serviceLink, serviceSources } from '../../connections/sources/service-sources'
import type { DataSource } from '../../connections/sources/source-types'
import { playEvent, type SoundEventId } from '../../panels/kit/alerts/sound-events'
import type { ConsoleController } from '../store'

// 连接与断线的提示音（#744）：照 ATAS Sound Settings 的连上 / 断开服务器。
// 状态怎么算不另起一套：数据源照连接窗卡片的说法（describeSourceCard，灯是绿的「已连接」算连上，黄的、红的算断开或出错，
// 「正在连接…」这种中间态不算变化）；本机服务照顶栏的 LocalServiceMonitor（connected / disconnected）。
// 只在「已连接 → 断开或出错」时响断开音、恢复时响连接音：打开页面时的第一次连上、用户自己在连接窗里关掉，都不响。
// 去抖（FlapGate）：同一个连接 10 秒内来回抖，只报第一次变化；10 秒到了状态和报过的不一样，再补报一次（抖完停在断开就不再响，停在连上补一声连接音）。
// 数据源清单里没有了的连接（服务重启时清单暂时是空的）从去抖里忘掉（#1307）：再出现时当新的，跟打开页面时一样，第一次连上不响。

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

export type FlapGate = {
  /** 看到一个连接的状态：要报的话返回它（最多一条）。 */
  observe(key: string, phase: Phase, now: number): Announce[]
  /** 去抖窗口到期、状态和报过的不一样的，现在补报。 */
  due(now: number): Announce[]
  /** 下一次要补报检查的时刻；没有待补报的是 null。 */
  nextAt(): number | null
  /** 只留这些连接，别的忘掉（不报，也不再补报）。 */
  retain(keys: ReadonlySet<string>): void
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
    retain(keys) {
      for (const key of entries.keys()) if (!keys.has(key)) entries.delete(key)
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

/** 本机服务在去抖里的键（数据源的键是数据源 id）。 */
export const SERVICE_KEY = 'local-service'

/** 交易所账户在去抖里的键的前缀（后面是账户号）。 */
const ACCOUNT_KEY = 'account:'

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
  /** 这个窗口现在出不出声（几个窗口只有一个出声）；不给就出声。页签上的灯不受它管。 */
  audible?: () => boolean
  /** 去抖以后要报的每一条也交给它（页签上的断线灯，#2291）：同一份结果，不另算一遍。 */
  onAnnounce?: (items: readonly Announce[]) => void
  now?: () => number
  windowMs?: number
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
  const gate = createFlapGate(deps.windowMs)
  let timer: ReturnType<typeof setTimeout> | undefined

  const announce = (items: Announce[]) => {
    if (items.length) deps.onAnnounce?.(items)
    const events = new Set<SoundEventId>()
    for (const { key, phase } of items) {
      if (key === SERVICE_KEY) events.add(phase === 'up' ? 'serviceUp' : 'serviceDown')
      else if (key.startsWith(ACCOUNT_KEY)) events.add(phase === 'up' ? 'accountUp' : 'accountDown')
      else events.add(phase === 'up' ? 'sourceUp' : 'sourceDown')
    }
    if (deps.audible && !deps.audible()) return
    for (const event of events) play(event)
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
    // 账户通道的状态记在台账的账户上（venue.link）；归档的不看。
    const accounts = (controller.ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
      (item) => item.venue && !item.archivedAt,
    )
    for (const account of accounts)
      items.push(...gate.observe(ACCOUNT_KEY + account.id, account.venue!.link === 'connected' ? 'up' : 'down', at))
    // 清单里没有了的数据源（服务重启、清单暂时是空的）不再留着旧状态（#1307）。
    gate.retain(
      new Set([
        SERVICE_KEY,
        ...listed.map((source) => source.id),
        ...accounts.map((account) => ACCOUNT_KEY + account.id),
      ]),
    )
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
  // 台账常变（成交、盯市）：只在账户通道的状态变了时重看。
  const links = () =>
    (controller.ledger.queryAll({ kind: 'accounts' }) as Account[])
      .map((item) => `${item.id}:${item.venue?.link}:${item.archivedAt === null}`)
      .join()
  let accountLinks = links()
  const ledger = controller.ledger.store.subscribe(() => {
    const next = links()
    if (next === accountLinks) return
    accountLinks = next
    check()
  })
  const stops = [
    monitor.subscribe(check),
    link.subscribe(check),
    sources.subscribe(check),
    () => prefs.unsubscribe(),
    () => ledger.unsubscribe(),
  ]
  check()
  return () => {
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}
