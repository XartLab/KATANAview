// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market'
import { currentReplay, replayFollows, replayTime } from './replay'
import { isServiceId, serviceSources, SERVICE_PREFIX } from './service-sources'
import type { DataSource } from './source-types'

// 应用里的数据源清单：连接窗里能开关的只读行情（决策记录 0009、0020）。不碰 React 与 DOM，主线程与画图 Worker 共用：
// Worker 按数据源 id 自己建一份数据源，直接收行情（图表包决策记录 0006）。
// - 前端没有自带的数据源：行情都经本机服务（service-sources.ts，#324），服务连上后它报的数据源在连接窗里列出来（id 是 service:<服务里的 id>），默认不开。
//   服务没连上或没报数据源时一个都没有，面板显示空态。开发与测试用的模拟行情是服务的开发 / 测试入口装配的（pnpm dev:all），前端里没有。
// - 行情回放（replay.ts）是单独的数据源，不在连接窗里开关：回放开着时，它接管回放的交易所（不管实时的连没连），
//   跟着回放走的面板认品种、取数据都走它；关了回到实时。全部图表时所有面板都跟，单图时只有发起的那张图（传面板 id 才跟）。
//   回放由服务做：已连接的、有回放能力的经服务数据源，回放数据源就是它的另一份（id 是 replay-<段>@service:<id>）。先只回放模拟市场（交易所 sim）：
//   它是时间的纯函数，给一个虚拟时钟就是回放。

export type { DataSource }

/** 认不认这个 id：经本机服务的数据源（服务还没连上时也认，存下来的连接要留着，服务回来就接上）。 */
export const isDataSourceId = (id: string): boolean =>
  isServiceId(id) && id.length > SERVICE_PREFIX.length && id.length <= 80

/** 连接窗里列的全部数据源：服务报的。 */
export const listDataSources = (): readonly DataSource[] => serviceSources.list()

/** 已连接的数据源。 */
export const connectedSources = (connections: readonly string[]): DataSource[] =>
  listDataSources().filter((source) => connections.includes(source.id))

const REPLAY_PREFIX = 'replay-'
/** 回放的交易所：先只回放模拟市场。 */
const REPLAY_VENUE = 'sim'
/** 回放的时钟：现在是回放的哪一刻（这个线程里的回放；没在回放时是现在）。 */
const replayClock = {
  now: () => {
    const replay = currentReplay()
    return replay ? replayTime(replay, Date.now()) : Date.now()
  },
}
/** 每段回放是由哪个服务数据源做的（activeSources 选定、sourceById 认出来时记下，回放场所取逐笔用）。 */
const backings = new Map<number, string>()

/** 这个数据源能不能做回放：经服务的、交易所是回放的那个、服务声明了回放能力。 */
export const canReplaySource = (source: DataSource): boolean =>
  isServiceId(source.id) && source.venue === REPLAY_VENUE && serviceSources.canReplay(source.id)

/** 回放的交易所有经服务的、带回放能力的已连接数据源：有就用它做这段回放。 */
const serviceReplayBacking = (live: readonly DataSource[]): string | undefined => live.find(canReplaySource)?.id

/**
 * 第 session 段回放的数据源：由它的服务数据源（viaService，不给就用这段登记过的，再没有就用任一个能回放的）做，回放时钟同步给服务，
 * 数据由服务出，id 里带着它（replay-3@service:sim）。同一段总是同一个对象；服务没有能回放的数据源时是 null。
 */
export function replaySource(session: number, viaService?: string): DataSource | null {
  const via = viaService ?? backings.get(session) ?? serviceReplayBacking(listDataSources())
  const source = via ? serviceSources.replaySource(via, session, replayClock) : null
  if (source && via) backings.set(session, via)
  return source
}

/**
 * 现在供数的数据源：已连接的实时数据源；回放开着且这个面板跟着走时，回放的交易所换成回放数据源（实时的没连也算）。
 * panelId 是看数据的面板（图表）；不给的只在全部图表的回放里跟。没有能做回放的数据源时回放接管不了，照旧是实时的。
 */
export function activeSources(connections: readonly string[], panelId?: string): DataSource[] {
  const live = connectedSources(connections)
  const replay = currentReplay()
  if (!replayFollows(replay, panelId)) return live
  const backing = serviceReplayBacking(live)
  const source = backing ? replaySource(replay.session, backing) : null
  return source ? [...live.filter((item) => item.venue !== source.venue), source] : live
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
  if (id.startsWith(REPLAY_PREFIX)) {
    // replay-3@service:sim：经本机服务做的第 3 段回放（服务的清单还没到这个线程时认不得，返回 null）。
    const [, session, via] = /^replay-(\d+)@(.+)$/.exec(id) ?? []
    return session && via ? replaySource(Number(session), via) : null
  }
  return serviceSources.get(id)
}
