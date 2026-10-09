import type { Datafeed } from '@katanaview/chart'
import { createSimFeed, loadSimDirectory, parseSymbolRef, subscribeSimQuotes, type Instrument, type Quote24h } from '@katanaview/market'

// 应用里的数据源清单：连接窗里能开关的只读行情（决策记录 0009）。不碰 React 与 DOM，主线程与画图 Worker 共用：
// Worker 按数据源 id 自己建一份数据源，直接收行情（图表包决策记录 0006）。
// - 正式行情走我们自己的后端，还没接；正式构建里一个数据源都没有，面板显示空态。
// - 模拟市场只给开发与测试：开发服务器里有；打包后的浏览器验证用 VITE_SIM_MARKET=on 构建打开。
//   正式构建里这个常量是 false，模拟市场的代码整块被摇掉。

const SIM_MARKET = import.meta.env.DEV || import.meta.env.VITE_SIM_MARKET === 'on'

export type DataSource = {
  id: string
  venue: string
  name: string
  scope: string
  note: string
  feed: () => Datafeed
  /** 数据的时钟（毫秒 epoch）：面板按它算「现在」（今天从几点起、最近 24 小时、多久以前）。实时数据源是墙上时间。 */
  now: () => number
  directory: () => Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }>
  /** 这些品种的实时 24 小时行情（照 TradingView 数据源的 subscribeQuotes）：订阅时先推一次现在的，之后有变化就推；返回取消订阅函数。 */
  subscribeQuotes: (refs: readonly string[], onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void) => () => void
}

let simFeed: Datafeed | null = null

export const DATA_SOURCES: readonly DataSource[] = SIM_MARKET
  ? [{
      id: 'sim', venue: 'sim', name: '模拟行情', scope: '开发与测试',
      note: '确定性的模拟市场，不是真实行情；正式构建里没有',
      feed: () => simFeed ??= createSimFeed(),
      now: () => Date.now(),
      directory: async () => loadSimDirectory(),
      subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes),
    }]
  : []

export const DATA_SOURCE_IDS: readonly string[] = DATA_SOURCES.map((source) => source.id)

export const connectedSources = (connections: readonly string[]) => DATA_SOURCES.filter((source) => connections.includes(source.id))

/** 品种对应的、已连接的数据源；没连接返回 null。 */
export function sourceFor(ref: string, connections: readonly string[]): DataSource | null {
  const venue = parseSymbolRef(ref).venue?.id
  return connectedSources(connections).find((source) => source.venue === venue) ?? null
}

/** 按 id 取数据源（画图 Worker 用：主线程告诉它用哪个数据源，它在自己的线程里建一份）。 */
export const sourceById = (id: string): DataSource | null => DATA_SOURCES.find((source) => source.id === id) ?? null
