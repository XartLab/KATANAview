import type { Datafeed } from '@katanaview/chart'
import { parseSymbolRef, withResample, type Instrument, type Quote24h } from '@katanaview/market'
import { createSimFeed, loadSimDirectory, SIM_EPOCH, subscribeSimQuotes, type SimClock } from '@katanaview/market/sim'
import { currentReplay, replayFollows, replayTime } from './replay'

// 应用里的数据源清单：连接窗里能开关的只读行情（决策记录 0009）。不碰 React 与 DOM，主线程与画图 Worker 共用：
// Worker 按数据源 id 自己建一份数据源，直接收行情（图表包决策记录 0006）。
// - 正式行情走我们自己的后端，还没接；正式构建里一个数据源都没有，面板显示空态。
// - 模拟市场只给开发与测试：开发服务器里有；打包后的浏览器验证用 VITE_SIM_MARKET=on 构建打开。
//   正式构建里这个常量是 false，模拟市场的代码整块被摇掉。
// - 行情回放（replay.ts）是单独的数据源，不在连接窗里开关：回放开着时，它接管回放的交易所（不管实时的连没连），
//   跟着回放走的面板认品种、取数据都走它；关了回到实时。全部图表时所有面板都跟，单图时只有发起的那张图（传面板 id 才跟）。
//   先只回放模拟市场：它是时间的纯函数，给一个虚拟时钟就是回放。

/** 开发与测试构建：有模拟市场、模拟 Agent；正式构建里是 false，模拟的代码整块被摇掉。 */
export const SIM_MARKET = import.meta.env.DEV || import.meta.env.VITE_SIM_MARKET === 'on'

/**
 * 数据源的 feed() 都套周期合成（#225）：数据源声明自己原生有哪些周期，别的周期从更小的原生周期合（市场包的 withResample）。
 * 模拟市场本来就能算任意周期的桶，所以声明全都原生，包装透传、行为不变；以后接正式后端时在这里声明它的原生清单。
 */
const withSimResample = (feed: Datafeed): Datafeed => withResample(feed, { native: () => 'all' })

export type DataSource = {
  id: string
  venue: string
  name: string
  scope: string
  note: string
  feed: () => Datafeed
  /** 数据的时钟（毫秒 epoch）：面板按它算「现在」（今天从几点起、最近 24 小时、多久以前）。实时数据源是墙上时间。 */
  now: () => number
  /** 是不是回放（不是实时行情）。 */
  replay: boolean
  /** 最早有数据的时刻（毫秒 epoch）：回放选的日期比它早时，从它开始。 */
  firstTime: number
  directory: () => Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }>
  /** 这些品种的实时 24 小时行情（照 TradingView 数据源的 subscribeQuotes）：订阅时先推一次现在的，之后有变化就推；返回取消订阅函数。 */
  subscribeQuotes: (refs: readonly string[], onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void) => () => void
}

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

export const connectedSources = (connections: readonly string[]) =>
  DATA_SOURCES.filter((source) => connections.includes(source.id))

/** 能不能回放：先只回放模拟市场，正式构建里没有。 */
export const REPLAY_AVAILABLE = SIM_MARKET

const REPLAY_PREFIX = 'replay-'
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

/** 第 session 段回放的数据源：模拟市场接上回放的时钟。id 带编号，换一段面板就重接。同一段总是同一个对象。 */
export function replaySource(session: number): DataSource {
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
  const source = replaySource(replay.session)
  return [...live.filter((item) => item.venue !== source.venue), source]
}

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
  if (REPLAY_AVAILABLE && id.startsWith(REPLAY_PREFIX)) return replaySource(Number(id.slice(REPLAY_PREFIX.length)))
  return DATA_SOURCES.find((source) => source.id === id) ?? null
}
