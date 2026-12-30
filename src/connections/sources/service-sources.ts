// SPDX-License-Identifier: AGPL-3.0-only
// 经本机服务的数据源（#324，决策记录 0020）：服务用 sources.watch 报它有哪些数据源、各自能做什么（能力声明），
// 这里据此造前端的数据源：能力 ok 才在 Datafeed 上放对应的方法，缺的记下原因（面板的空态文案后面追加它）。
// 每个线程一份（主线程、画图 Worker、订单流 Worker），各用自己的链路：
// - 主线程：链路连上就开 sources.watch，清单有变就收；链路断了留着上次的清单（订阅靠链路按 since 自己续上，面板不用重接）；
// - Worker：不自己 watch，清单由主线程随地址一起发来（{type:'service'}），所以主线程一发出去，Worker 里 sourceById 就认得这个数据源。
// 数据源 id 是 service:<服务里的 id>。前端没有自带的数据源，行情都从这里来（sources.ts）。
// 只提供表格（数据集）、没有 K 线的数据源（servesBars 为假，#441）不算行情源：不进 list()，品种路由和「有没有连上」都不看它；
// 它在 infos() 里，表格经 query(id) 取。
// 数据的时钟 now 用本机系统时钟：服务和界面在同一台机器上，这是假设（写在 local-service.md）。
//
// 回放：服务不持有回放的状态，前端把时钟参数（Replay 的子集，rev 单调）同步给服务，每个线程各发各的（同一组参数，服务只收更大的 rev，
// 所以几个线程重发无害）；同步排在这个线程后面的请求前面，同一条连接先进先出，所以带 replay 的请求到服务时那一段回放一定登记过了。

import { i18n } from '@lingui/core'
import { translateMessage, translateText } from '../../i18n/translate-message'
import { now } from '../clock'
import { msg } from '@lingui/core/macro'
import { setRuntimeVenues } from '@katanaview/market/catalog'
import { createRemoteSource, endReplay, setReplay, type RemoteOptions } from '@katanaview/market/wire/remote'
import {
  hasCapability,
  replaysDatasets,
  servesAdjusted,
  servesBars,
  sourceInfoSchema,
  type CapabilityId,
  type SourceInfo,
} from '@katanaview/market/wire/protocol'
import { type Link } from '@katanaview/market/wire/link'
import { type RemoteSource } from '@katanaview/market/wire/source'
import { textOf as sourceTextOf } from '@katanaview/market/wire/message'
import type { Datafeed } from '@katanaview/chart'
import { currentReplay, replayTime, subscribeReplay, type Replay } from './replay'
import { confirmPlayed } from './replay-confirm'
import { feedTraffic, type FeedTraffic } from './feed-traffic'
import { createServiceLink, type ServiceLink } from '../service/service-link'
import { sourceHealth, type SourceFailure, type SourceHealth } from './source-health'
import type { DataSource } from './source-types'

export const SERVICE_PREFIX = 'service:'
export const isServiceId = (id: string) => id.startsWith(SERVICE_PREFIX)

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 放在 new Error 里，Error 的文字不翻（docs/contributing/i18n.md「日志、Error 不翻」）
const NO_DIRECTORY = '这个数据源没有品种目录'

function missingOf(info: SourceInfo): Partial<Record<CapabilityId, string>> {
  const missing: Partial<Record<CapabilityId, string>> = {}
  for (const id of Object.keys(info.capabilities) as CapabilityId[]) {
    const capability = info.capabilities[id]
    // 放在 Error 里的原因文字不翻（docs/contributing/i18n.md「日志、Error 不翻」）：线上来的描述符取源文。
    if (capability && !capability.ok)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      missing[id] = capability.reason ? sourceTextOf(capability.reason.text) : '服务没有说原因'
  }
  return missing
}

/** 服务声明的原生 K 线周期：列了清单的，清单里去掉合成的；「任何周期」（'all'）与没声明的没有这个字段。 */
function nativeBarsOf(info: SourceInfo): Pick<DataSource, 'nativeBars'> {
  const intervals = info.capabilities.bars?.intervals
  if (!intervals || intervals === 'all') return {}
  return { nativeBars: intervals.list.filter((id) => !intervals.synthesized.includes(id)) }
}

// 账户与交易有自己的通道与提示（#405），这里只看行情类能力。
const NOT_MARKET: readonly CapabilityId[] = ['account', 'trading']

/** 服务到交易所的行情连接断了没有：行情类能力里有一项报 disconnected 就是断了，返回服务给的原因。 */
function offlineOf(info: SourceInfo): string | undefined {
  for (const id of Object.keys(info.capabilities) as CapabilityId[]) {
    const capability = info.capabilities[id]
    if (!NOT_MARKET.includes(id) && capability?.reason?.code === 'disconnected')
      return translateText(capability.reason.text)
  }
  return undefined
}

/** 服务的回放时钟参数：前端的 Replay 里服务用得上的那几项（服务端的校验是严格的，多一个字段就拒）。 */
export const clockParams = (replay: Replay) => ({
  session: replay.session,
  rev: replay.rev,
  step: replay.step,
  speed: replay.speed,
  playing: replay.playing,
  wall: replay.wall,
  time: replay.time,
})

/** 播放时隔多久报一次「已播到」。 */
const CONFIRM_MS = 150

export type ServiceSources = {
  /** 服务报的数据源（连接窗里列的）。 */
  list(): readonly DataSource[]
  get(id: string): DataSource | null
  infos(): readonly SourceInfo[]
  /** 仅目录的公共数据源没有 K 线，不能混入行情与交易的来源选择。 */
  directory(id: string): RemoteSource['directory'] | null
  /** 这个数据源的账户通道（能力 account，只读，#405）；没有这个源、或账户现在不可用（没配置、被拒、断线）返回 null。 */
  account(id: string): RemoteSource['account'] | null
  /** 这个数据源按数据集取表的方法（能力 query，#441）；没有这个源或它没有数据集返回 null。只提供表格的数据源也在这里。 */
  query(id: string): RemoteSource['query'] | null
  /**
   * 第 session 段回放里这个数据源按数据集取表的方法：请求带回放编号，服务按这一段回放的时钟出表（serve.ts 的 query.get）。
   * 没有这个源、没有数据集、不能回放或回放里不出表（query 能力没声明 replay）返回 null。只提供表格、不出行情的数据源也算（它们不在 list() 里）。
   */
  replayQuery(id: string, session: number): RemoteSource['query'] | null
  /** 这个数据源有没有回放。 */
  canReplay(id: string): boolean
  /** 第 session 段回放的数据源：同一个服务数据源，每个请求带 replay 编号，并把这段回放的时钟同步给服务。服务没有这个源或没有回放能力返回 null。 */
  replaySource(id: string, session: number, clock: { now(): number }): DataSource | null
  subscribe(listener: () => void): () => void
  /** 主线程：开始 watch 服务的清单（链路每次连上重开）；返回停止函数。 */
  watch(): () => void
  /** Worker：主线程发来的清单。 */
  set(infos: readonly SourceInfo[]): void
  /**
   * 这个线程收到过服务的清单没有（空清单也算）。没收到之前，用户登记的场所（只在清单里）还认不得，
   * 刷新页面后存着的自定义场所品种据此显示「正在连接」，不是「无此品种」。
   */
  received(): boolean
  listFailed(): boolean
}

export function createServiceSources(
  service: Pick<ServiceLink, 'link'>,
  health: Pick<SourceHealth, 'get' | 'subscribe'> = sourceHealth,
  traffic: Pick<FeedTraffic, 'track'> = feedTraffic,
): ServiceSources {
  // 行情订阅的条数与最近一帧数据的时刻在这里数（feed-traffic.ts）：日志面板的「行情源」摘要读它。
  const link: Link = traffic.track(service.link)
  let infos: readonly SourceInfo[] = []
  // 清单变了才重造数组：界面用 useSyncExternalStore 读它，每次返回新数组会无限重渲染。
  let listed: readonly DataSource[] = []
  let built = new Map<string, { info: SourceInfo; source: DataSource; failure: SourceFailure | undefined }>()
  const replays = new Map<string, DataSource>()
  const remotes = new Map<string, RemoteSource>()
  const listeners = new Set<() => void>()
  let receivedList = false
  let listFailed = false

  const remoteFor = (info: SourceInfo, options: RemoteOptions = {}): RemoteSource => {
    const key = `${info.id}|${options.replay ?? ''}`
    let remote = remotes.get(key)
    if (!remote) {
      remote = createRemoteSource(link, info, { translate: translateMessage, ...options })
      remotes.set(key, remote)
    }
    return remote
  }

  const build = (info: SourceInfo, options: RemoteOptions = {}, extra: Partial<DataSource> = {}): DataSource => {
    const remote = remoteFor(info, options) as RemoteSource & { feed: Datafeed }
    const offline = offlineOf(info)
    const failure = health.get(info.id)
    return {
      id: `${SERVICE_PREFIX}${info.id}`,
      venues: info.venues,
      name: msg`${translateText(info.name)}（本机服务）`,
      scope: translateText(info.scope),
      state: info.state,
      note:
        info.state === 'ready'
          ? translateText(info.note)
          : info.state === 'needs_setup'
            ? msg`${translateText(info.note)}（还没配置）`
            : msg`${translateText(info.note)}（现在不可用）`,
      feed: () => remote.feed,
      now,
      replay: false,
      firstTime: info.firstTime,
      directory: remote.directory ?? (() => Promise.reject(new Error(missingOf(info).directory ?? NO_DIRECTORY))),
      subscribeQuotes: remote.subscribeQuotes ?? (() => () => {}),
      missing: missingOf(info),
      ...(offline === undefined ? {} : { offline }),
      ...(failure ? { failure } : {}),
      adjust: servesAdjusted(info),
      ...nativeBarsOf(info),
      ...(info.replayHistory ? { replayHistory: info.replayHistory } : {}),
      ...extra,
    }
  }

  const same = (a: SourceInfo, b: SourceInfo) => JSON.stringify(a) === JSON.stringify(b)

  const set = (next: readonly SourceInfo[]) => {
    const parsed = next.flatMap((item) => {
      const result = sourceInfoSchema.safeParse(item)
      return result.success ? [result.data] : []
    })
    const previous = built
    built = new Map()
    for (const info of parsed.filter(servesBars)) {
      const before = previous.get(info.id)
      // 没变的沿用同一个对象（订阅者拿着它的 feed）；变了的（能力变了）重建，旧的订阅留在旧对象上到它们自己结束。
      if (before && same(before.info, info) && before.failure === health.get(info.id)) built.set(info.id, before)
      else {
        for (const key of remotes.keys()) if (key.startsWith(`${info.id}|`)) remotes.delete(key)
        for (const key of replays.keys()) if (key.startsWith(`${info.id}|`)) replays.delete(key)
        built.set(info.id, { info, source: build(info), failure: health.get(info.id) })
      }
    }
    infos = parsed
    receivedList = true
    listFailed = false
    setRuntimeVenues(parsed.flatMap((info) => info.venues))
    const sources = [...built.values()].map((item) => item.source)
    if (sources.length !== listed.length || sources.some((source, index) => source !== listed[index])) listed = sources
    for (const listener of listeners) listener()
  }

  // 请求失败 / 恢复（source-health.ts）：只重造 failure 变了的那个数据源对象，请求通道（remotes）沿用，订阅者不受影响。
  health.subscribe(() => {
    let changed = false
    for (const [id, entry] of built) {
      const failure = health.get(id)
      if (failure === entry.failure) continue
      built.set(id, { info: entry.info, source: build(entry.info), failure })
      changed = true
    }
    if (!changed) return
    listed = [...built.values()].map((item) => item.source)
    for (const listener of listeners) listener()
  })

  // 界面语言换了：数据源的名字、范围、说明是构造时翻好的，整批重造（请求通道沿用，状态文字是到达时才翻的）。
  i18n.on('change', () => {
    if (!receivedList) return
    built = new Map()
    set(infos)
  })

  // 回放同步：页面上的每一段回放都同步给服务，不只是用服务取数的那几段——回放账户的撮合与风控的日界线都按服务里这一段的时钟走（决策记录 0029），
  // 没有图表取数的回放（只开着账户面板）也要有。服务只留最近几段，不会攒。
  let sent: { session: number; rev: number; replay: Replay } | null = null
  // 只有主线程（开着 watch 的那个）说播到哪了：Worker 晚一点才收到退出，按它的钟算会多走一截
  let main = false
  const playedTo = (replay: Replay) => (main ? replayTime(replay, now()) : undefined)
  const syncReplay = () => {
    const replay = currentReplay()
    const wanted = replay
    if (sent && sent.session !== wanted?.session) {
      const { session, replay: ended } = sent
      sent = null
      // 退出或换了一段：服务可以丢掉旧的那段。断着时发不出去也无所谓（服务重启后本来就没有了）。
      endReplay(link, session, playedTo(ended)).catch(() => {})
    }
    if (!wanted) return
    if (sent && sent.rev === wanted.rev) return
    sent = { session: wanted.session, rev: wanted.rev, replay: wanted }
    // 连不上（还没连上、断着）时请求会失败：连上时 onState 再同步一遍。
    setReplay(link, clockParams(wanted)).catch(() => {
      if (sent?.session === wanted.session && sent.rev === wanted.rev) sent = null
    })
  }
  subscribeReplay(syncReplay)
  // 刷新、关掉页面：这一段回放再也不会往前走，告诉服务结束它，回放账户就按「退出了回放」暂停着等继续；不说的话单子会挂在一个停住的时钟上。
  globalThis.addEventListener?.('pagehide', () => {
    if (!sent) return
    endReplay(link, sent.session, playedTo(sent.replay)).catch(() => {})
    sent = null
  })
  // 从浏览器的前进后退缓存里回来：回放还在，再同步一遍。
  globalThis.addEventListener?.('pageshow', syncReplay)
  link.onState((state) => {
    if (state === 'up') {
      sent = null
      syncReplay()
    }
  })

  return {
    list: () => listed,
    get: (id) => (isServiceId(id) ? (built.get(id.slice(SERVICE_PREFIX.length))?.source ?? null) : null),
    infos: () => infos,
    directory(id) {
      const info = infos.find((item) => item.id === id)
      return info && hasCapability(info, 'directory') ? (remoteFor(info).directory ?? null) : null
    },
    query(id) {
      const info = isServiceId(id) ? infos.find((item) => item.id === id.slice(SERVICE_PREFIX.length)) : undefined
      return info && hasCapability(info, 'query') ? (remoteFor(info).query ?? null) : null
    },
    account(id) {
      const item = isServiceId(id) ? built.get(id.slice(SERVICE_PREFIX.length)) : undefined
      return item && hasCapability(item.info, 'account') ? (remoteFor(item.info).account ?? null) : null
    },
    replayQuery(id, session) {
      const info = isServiceId(id) ? infos.find((item) => item.id === id.slice(SERVICE_PREFIX.length)) : undefined
      // 行情能回放不等于表能回放（币安、OKX 的回放里没有 query）：要数据源在 query 能力上声明回放里也出表。
      if (!info || !replaysDatasets(info)) return null
      // 这一段回放的时钟先同步给服务（排在这之后的请求前面），服务才认得这个回放编号。
      syncReplay()
      return remoteFor(info, { replay: session }).query ?? null
    },
    canReplay: (id) => {
      const item = isServiceId(id) ? built.get(id.slice(SERVICE_PREFIX.length)) : undefined
      return item !== undefined && hasCapability(item.info, 'replay')
    },
    replaySource(id, session, clock) {
      const item = isServiceId(id) ? built.get(id.slice(SERVICE_PREFIX.length)) : undefined
      if (!item || !hasCapability(item.info, 'replay')) return null
      const key = `${item.info.id}|${session}`
      let source = replays.get(key)
      if (!source) {
        source = build(
          item.info,
          { replay: session },
          {
            id: `replay-${session}@${SERVICE_PREFIX}${item.info.id}`,
            name: msg`回放`,
            scope: msg`行情回放`,
            note: msg`按回放时刻重放的行情（经本机服务），不是实时行情`,
            replay: true,
            now: clock.now,
          },
        )
        replays.set(key, source)
      }
      // 这一段回放用服务做，先把它的时钟同步过去（排在后面所有请求的前面）。
      syncReplay()
      return source
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set,
    received: () => receivedList,
    listFailed: () => listFailed,
    watch() {
      main = true
      const confirming = setInterval(() => confirmPlayed(link), CONFIRM_MS)
      let channel: { close(): void } | null = null
      const open = () => {
        if (channel || link.state() !== 'up') return
        const mine = link.open(
          'sources.watch',
          {},
          {
            data: (body) => {
              const list = (body as { sources?: unknown } | null)?.sources
              if (Array.isArray(list)) set(list as SourceInfo[])
            },
            status: () => {},
            done: () => {
              if (channel === mine) channel = null
            },
            error: () => {
              if (!receivedList) {
                listFailed = true
                for (const listener of listeners) listener()
              }
              if (channel === mine) channel = null
            },
          },
        )
        channel = mine
      }
      const stop = link.onState((state) => {
        if (state === 'up') open()
      })
      open()
      return () => {
        clearInterval(confirming)
        stop()
        channel?.close()
        channel = null
      }
    },
  }
}

// 这个线程里的那一条链路和它的数据源。主线程的链路有地址就连，Worker 的是惰性的（用到才连）。
// （没有 window 的就是 Worker：测试台把页面当两个角色用时，页面线程里是非惰性的。）
export const serviceLink = createServiceLink({ lazy: typeof window === 'undefined' })
export const serviceSources = createServiceSources(serviceLink)
