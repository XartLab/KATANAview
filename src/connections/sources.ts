import type { Datafeed } from '@katanaview/chart'
import { parseSymbolRef, withResample } from '@katanaview/market'
import { createSimFeed, loadSimDirectory, SIM_EPOCH, subscribeSimQuotes, type SimClock } from '@katanaview/market/sim'
import { currentReplay, replayFollows, replayTime } from './replay'
import { isServiceId, serviceSources, SERVICE_PREFIX } from './service-sources'
import type { DataSource } from './source-types'

// 应用里的数据源清单：连接窗里能开关的只读行情（决策记录 0009）。不碰 React 与 DOM，主线程与画图 Worker 共用：
// Worker 按数据源 id 自己建一份数据源，直接收行情（图表包决策记录 0006）。
// - 正式行情走我们自己的后端，还没接；正式构建里一个数据源都没有，面板显示空态。
// - 模拟市场只给开发与测试：开发服务器里有；打包后的浏览器验证用 VITE_SIM_MARKET=on 构建打开。
//   正式构建里这个常量是 false，模拟市场的代码整块被摇掉。
// - 行情回放（replay.ts）是单独的数据源，不在连接窗里开关：回放开着时，它接管回放的交易所（不管实时的连没连），
//   跟着回放走的面板认品种、取数据都走它；关了回到实时。全部图表时所有面板都跟，单图时只有发起的那张图（传面板 id 才跟）。
//   先只回放模拟市场：它是时间的纯函数，给一个虚拟时钟就是回放。
// - 经本机服务的数据源（service-sources.ts，#324）：服务连上后，它报的数据源也在连接窗里列出来（id 是 service:<服务里的 id>），默认不开。
//   和进程内的同一个交易所同时开着时经服务的优先；回放也一样，经服务的数据源有回放能力时，回放数据源换成经服务的那一份。

/** 开发与测试构建：有模拟市场、模拟 Agent；正式构建里是 false，模拟的代码整块被摇掉。 */
export const SIM_MARKET = import.meta.env.DEV || import.meta.env.VITE_SIM_MARKET === 'on'

/**
 * 数据源的 feed() 都套周期合成（#225）：数据源声明自己原生有哪些周期，别的周期从更小的原生周期合（市场包的 withResample）。
 * 模拟市场本来就能算任意周期的桶，所以声明全都原生，包装透传、行为不变；以后接正式后端时在这里声明它的原生清单。
 */
const withSimResample = (feed: Datafeed): Datafeed => withResample(feed, { native: () => 'all' })

export type { DataSource }

let simFeed: Datafeed | null = null

export const DATA_SOURCES: readonly DataSource[] = SIM_MARKET
  ? [
      {
        id: 'sim',
        venue: 'sim',
        name: '模拟行情',
        scope: '开发与测试',
        note: '确定性的模拟市场，不是真实行情；正式构建里没有',
        feed: () => (simFeed ??= withSimResample(createSimFeed())),
        now: () => Date.now(),
        replay: false,
        firstTime: SIM_EPOCH,
        directory: async () => loadSimDirectory(),
        subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes),
      },
    ]
  : []

export const DATA_SOURCE_IDS: readonly string[] = DATA_SOURCES.map((source) => source.id)

/** 认不认这个 id：进程内的数据源，或经本机服务的（服务还没连上时也认，存下来的连接要留着，服务回来就接上）。 */
export const isDataSourceId = (id: string): boolean =>
  DATA_SOURCE_IDS.includes(id) || (isServiceId(id) && id.length > SERVICE_PREFIX.length && id.length <= 80)

/** 连接窗里列的全部数据源：进程内的加服务报的。 */
export const listDataSources = (): readonly DataSource[] => [...DATA_SOURCES, ...serviceSources.list()]

/** 已连接的数据源。同一个交易所有经服务的那份就用它，进程内的不再出数（两边开着也只有一份行情）。 */
export const connectedSources = (connections: readonly string[]): DataSource[] => {
  const picked = listDataSources().filter((source) => connections.includes(source.id))
  const viaService = new Set(picked.filter((source) => isServiceId(source.id)).map((source) => source.venue))
  return picked.filter((source) => isServiceId(source.id) || !viaService.has(source.venue))
}

const dataSourceById = (id: string): DataSource | null =>
  DATA_SOURCES.find((source) => source.id === id) ?? serviceSources.get(id)

/** 能不能回放：先只回放模拟市场，正式构建里没有。 */
export const REPLAY_AVAILABLE = SIM_MARKET

const REPLAY_PREFIX = 'replay-'
/** 回放的交易所：先只回放模拟市场。 */
const REPLAY_VENUE = 'sim'
/** 回放时最勤的定时：一步一步走时 K 线要及时跟上（实时行情的 250ms 太慢，每秒 10 步时会一次跳好几步）。 */
const REPLAY_TICK_MS = 100
/** 回放的时钟：现在是回放的哪一刻（这个线程里的回放；没在回放时是现在）；定时照墙上时间走，速度快时每一下走得多。 */
const replayClock: SimClock = {
  now: () => {
    const replay = currentReplay()
    return replay ? replayTime(replay, Date.now()) : Date.now()
  },
  every: (ms, tick) => {
    const id = setInterval(tick, Math.min(ms, REPLAY_TICK_MS))
    return () => clearInterval(id)
  },
}
const replaySources = new Map<number, DataSource>()

/**
 * 第 session 段回放的数据源：模拟市场接上回放的时钟。id 带编号，换一段面板就重接。同一段总是同一个对象。
 * viaService 是经本机服务做这段回放的数据源 id（见 serviceReplayBacking）：回放时钟同步给服务，数据由服务出，id 里带着它（replay-3@service:sim）。
 */
export function replaySource(session: number, viaService?: string): DataSource {
  if (viaService) {
    const remote = serviceSources.replaySource(viaService, session, replayClock)
    if (remote) return remote
  }
  let source = replaySources.get(session)
  if (!source) {
    let feed: Datafeed | null = null
    source = {
      id: `${REPLAY_PREFIX}${session}`,
      venue: 'sim',
      name: '回放',
      scope: '行情回放',
      note: '按回放时刻重放的模拟市场，不是实时行情',
      feed: () => (feed ??= withSimResample(createSimFeed(replayClock))),
      now: replayClock.now,
      replay: true,
      firstTime: SIM_EPOCH,
      directory: async () => loadSimDirectory(replayClock),
      subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes, replayClock),
    }
    replaySources.set(session, source)
  }
  return source
}

/**
 * 现在供数的数据源：已连接的实时数据源；回放开着且这个面板跟着走时，回放的交易所换成回放数据源（实时的没连也算）。
 * panelId 是看数据的面板（图表）；不给的只在全部图表的回放里跟。
 */
export function activeSources(connections: readonly string[], panelId?: string): DataSource[] {
  const live = connectedSources(connections)
  const replay = REPLAY_AVAILABLE ? currentReplay() : null
  if (!replayFollows(replay, panelId)) return live
  const source = replaySource(replay.session, serviceReplayBacking(live))
  return [...live.filter((item) => item.venue !== source.venue), source]
}

/** 回放的交易所（模拟市场）有没有经服务的、带回放能力的已连接数据源：有就用它做这段回放。 */
const serviceReplayBacking = (live: readonly DataSource[]): string | undefined =>
  live.find((item) => isServiceId(item.id) && item.venue === REPLAY_VENUE && serviceSources.canReplay(item.id))?.id

const venueOf = (ref: string) => parseSymbolRef(ref).venue?.id

/** 品种现在由哪个数据源供数（回放开着且这个面板跟着走时是回放）；没连接返回 null。面板认品种、取数据用它。 */
export function sourceFor(ref: string, connections: readonly string[], panelId?: string): DataSource | null {
  const venue = venueOf(ref)
  return activeSources(connections, panelId).find((source) => source.venue === venue) ?? null
}

/** 品种的实时数据源，回放开着也是实时的：价格告警只按实时行情判断，回放的价格不该触发真告警。 */
export function liveSourceFor(ref: string, connections: readonly string[]): DataSource | null {
  const venue = venueOf(ref)
  return connectedSources(connections).find((source) => source.venue === venue) ?? null
}

/** 按 id 取数据源（画图 Worker 用：主线程告诉它用哪个数据源，它在自己的线程里建一份）。 */
export function sourceById(id: string): DataSource | null {
  if (REPLAY_AVAILABLE && id.startsWith(REPLAY_PREFIX)) {
    // replay-3 是进程内的，replay-3@service:sim 是经本机服务的（服务的清单还没到这个线程时认不得，返回 null）。
    const [, session, via] = /^replay-(\d+)(?:@(.+))?$/.exec(id) ?? []
    if (!session) return null
    if (via) return serviceSources.replaySource(via, Number(session), replayClock)
    return replaySource(Number(session))
  }
  return dataSourceById(id)
}
