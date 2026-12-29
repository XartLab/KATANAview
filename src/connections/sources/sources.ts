// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, FORMULA_VENUE } from '@katanaview/market/catalog'
import { formulaFeed, formulaLegs, parseFormulaRef } from '@katanaview/market/formula'
import {
  datasetCandidates as candidatesOf,
  pickDatasetCandidate,
  type AgentDatasetProvider,
  type DatasetCandidate,
  type DatasetChoices,
} from '@katanaview/market/agent-datasets'
import { type DatasetSpec } from '@katanaview/market/wire/dataset'
import { translateText } from '../../i18n/translate-message'
import { connectionGatedSources } from '../connect/connection-gate'
import { now } from '../clock'
import { recordDatasetFetch } from './dataset-fetches'
import { currentReplay, replayFollows, replayTime } from './replay'
import { isServiceId, serviceSources, SERVICE_PREFIX } from './service-sources'
import type { DataSource } from './source-types'

// 应用里的数据源清单：连接窗里能开关的只读行情（决策记录 0009、0020）。不碰 React 与 DOM，主线程与画图 Worker 共用：
// Worker 按数据源 id 自己建一份数据源，直接收行情（图表包决策记录 0006）。
// - 前端没有自带的数据源：行情都经本机服务（service-sources.ts，#324），服务连上后它报的数据源在连接窗里列出来（id 是 service:<服务里的 id>），默认不开。
//   服务没连上或没报数据源时一个都没有，面板显示空态。开发与测试用的模拟行情是服务的开发 / 测试入口装配的（pnpm dev:all），前端里没有。
// - 行情回放（replay.ts）是单独的数据源，不在连接窗里开关：回放开着时，它接管已连接的、能回放的交易所，
//   跟着回放走的面板认品种、取数据都走它；关了回到实时。全部图表时所有面板都跟，单图时只有发起的那张图（传面板 id 才跟）。
//   回放由服务做：已连接的、有回放能力的经服务数据源，回放数据源就是它的另一份（id 是 replay-<段>@service:<id>）。
//   每个能回放的交易所各接管各的（模拟市场、币安、OKX……，#394）：模拟市场给虚拟时钟就是回放，交易所由服务按回放时钟放真实历史。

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
const venueOf = (ref: string) => parseSymbolRef(ref).venue?.id
const serves = (source: DataSource, venue: string | undefined): boolean =>
  venue !== undefined && source.venues.includes(venue)
/** 回放的时钟：现在是回放的哪一刻（这个线程里的回放；没在回放时是现在）。 */
const replayClock = {
  now: () => {
    const replay = currentReplay()
    const wall = now()
    return replay ? replayTime(replay, wall) : wall
  },
}

/** 这个数据源能不能做回放：经服务的、服务声明了回放能力；公式品种的要每条腿都行。 */
export const canReplaySource = (source: DataSource): boolean =>
  sourceParts(source.id).every((id) => isServiceId(id) && serviceSources.canReplay(id))

/**
 * 第 session 段回放里经服务数据源 via 的那一份：回放时钟同步给服务，数据由服务出，id 里带着它（replay-3@service:binance）。
 * 同一段同一个源总是同一个对象；服务没有这个源或它不能回放时是 null。
 */
export const replaySource = (session: number, via: string): DataSource | null =>
  serviceSources.replaySource(via, session, replayClock)

/** 第 session 段回放里这个品种的数据源（回放场所取逐笔用）：品种所在交易所的、能回放的服务数据源的回放那一份。 */
export function replaySourceFor(session: number, ref: string): DataSource | null {
  const venue = venueOf(ref)
  const via = listDataSources().find((source) => serves(source, venue) && canReplaySource(source))
  return via ? replaySource(session, via.id) : null
}

/**
 * 现在供数的数据源：已连接的实时数据源；回放开着且这个面板跟着走时，每个能回放的换成它的回放那一份。
 * panelId 是看数据的面板（图表）；不给的只在全部图表的回放里跟。不能回放的数据源照旧是实时的。
 */
export function activeSources(connections: readonly string[], panelId?: string): DataSource[] {
  const live = connectedSources(connections)
  const replay = currentReplay()
  if (!replayFollows(replay, panelId)) return live
  return live.map((source) => (canReplaySource(source) ? replaySource(replay.session, source.id) : null) ?? source)
}

/**
 * 品种现在由哪个数据源供数（回放开着且这个面板跟着走时是回放）；没连接返回 null。面板认品种、取数据用它。
 * 找的是「品种的交易所在不在源声明的 venues 里」；同一个交易所被两个已连接的源同时声明时取先连的那个（按数据源列表的顺序，不另做选择）。
 */
export function sourceFor(ref: string, connections: readonly string[], panelId?: string): DataSource | null {
  const formula = parseFormulaRef(ref)
  if (formula) return formulaSource(formulaLegs(formula).map((leg) => sourceFor(leg, connections, panelId)))
  const venue = venueOf(ref)
  return activeSources(connections, panelId).find((source) => serves(source, venue)) ?? null
}

/** 品种的实时数据源，回放开着也是实时的：价格告警只按实时行情判断，回放的价格不该触发真告警。 */
export function liveSourceFor(ref: string, connections: readonly string[]): DataSource | null {
  const venue = venueOf(ref)
  return connectedSources(connections).find((source) => serves(source, venue)) ?? null
}

// 公式品种（@katanaview/market/formula）的数据源：各条腿的数据源拼成一个，id 里带着它们（spread:service:a|service:b），
// 主线程与画图 Worker 按同一个 id 各拼各的。只有 K 线；不进连接窗，品种目录里也没有它（品种由各条腿现拼，见 data-sources.ts）。
const FORMULA_PREFIX = 'formula:'

/** 一个数据源 id 底下实际取数的那几个（公式品种的数据源是拼起来的）。 */
export const sourceParts = (id: string): string[] =>
  id.startsWith(FORMULA_PREFIX) ? id.slice(FORMULA_PREFIX.length).split('|') : [id]
const formulas = new Map<string, { parts: DataSource[]; source: DataSource }>()

function formulaSource(found: (DataSource | null)[]): DataSource | null {
  const parts = [...new Set(found.filter((part) => part !== null))]
  if (parts.length === 0 || found.includes(null)) return null
  // 回放里一些腿能回放、一些不能：实时的腿会把回放时刻之后的价混进来，不拼。
  if (new Set(parts.map((part) => part.replay === true)).size > 1) return null
  const id = FORMULA_PREFIX + parts.map((part) => part.id).join('|')
  const cached = formulas.get(id)
  if (cached && cached.parts.every((part, index) => part === parts[index])) return cached.source
  const feed = formulaFeed((leg) => {
    const venue = parseSymbolRef(leg).venue?.id
    const part = parts.find((candidate) => serves(candidate, venue))
    if (!part) throw new Error(`no source for formula leg: ${leg}`)
    return part.feed()
  })
  const [first] = parts
  const source: DataSource = {
    ...first,
    id,
    venues: [FORMULA_VENUE],
    feed: () => feed,
    state: parts.every((part) => part.state === 'ready') ? 'ready' : 'unavailable',
    directory: async () => ({ instruments: [], quotes: new Map() }),
    subscribeQuotes: () => () => {},
    adjust: false,
    nativeBars: undefined,
    replayHistory: undefined,
    missing: undefined,
    offline: parts.find((part) => part.offline)?.offline,
    failure: parts.find((part) => part.failure)?.failure,
  }
  formulas.set(id, { parts, source })
  return source
}

/** 按 id 取数据源（画图 Worker 用：主线程告诉它用哪个数据源，它在自己的线程里建一份）。 */
export function sourceById(id: string): DataSource | null {
  if (id.startsWith(FORMULA_PREFIX)) return formulaSource(id.slice(FORMULA_PREFIX.length).split('|').map(sourceById))
  if (id.startsWith(REPLAY_PREFIX)) {
    // replay-3@service:sim：经本机服务做的第 3 段回放（服务的清单还没到这个线程时认不得，返回 null）。
    const [, session, via] = /^replay-(\d+)@(.+)$/.exec(id) ?? []
    return session && via ? replaySource(Number(session), via) : null
  }
  return serviceSources.get(id)
}

/** 提供一个数据集的连接（#442）：数据集的说明与按它取表的方法（形状在市场包，页面与本机服务共用）。 */
export type DatasetProvider = AgentDatasetProvider & {
  /**
   * 这份表按哪个时刻取（产品盘点「时间光标」）：live 是没在回放、取实时的；replay 是全部图表的回放开着、按回放时刻取的；
   * liveDuringReplay 是回放开着但这个来源不能回放，query 取到的仍是实时的表，界面要照实说，不拿它当回放时刻的。
   */
  clock: 'live' | 'replay' | 'liveDuringReplay'
}

/** 每个数据集选定的来源（#450 第 5 步，存在偏好里）：数据集 id → 数据源 id（service:<id>）；没选的是「自动」。 */
export type { DatasetChoices }

/** 偏好里存的选择：键是数据集 id、值是认得的数据源 id，别的丢掉（不迁移）。 */
export function decodeDatasetChoices(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const entries = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, string] =>
      /^[a-z]+\.[A-Za-z0-9]+$/.test(entry[0]) && typeof entry[1] === 'string' && isDataSourceId(entry[1]),
  )
  return Object.fromEntries(entries.slice(0, 200))
}

/** 一个数据集的候选来源：服务报的数据源里声明了它的，按服务的顺序；usable 是现在能不能取（有行情的数据源要在连接窗里开着）。
 * 判据在市场包的 agent-datasets.ts（本机服务在无人值守运行里按同一份判据选来源，决策记录 0064）。 */
export function datasetCandidates(dataset: string, connections: readonly string[]): DatasetCandidate[] {
  return candidatesOf(serviceSources.infos(), dataset, {
    open: connections,
    gated: connectionGatedSources(),
    queryable: (source) => serviceSources.query(source) !== null,
    nameOf: (info) => translateText(info.name),
  })
}

/**
 * 现在由哪个连接提供这个数据集。选定了来源的只用那一个：它不在、没连上就是 null，不悄悄换成别的来源；
 * 没选（自动）用服务顺序里第一个能取的。有行情的数据源、有连接行的自定义数据源要在连接窗里开着才算；别的只提供表格的数据源（servesBars 为假）服务报了就算。
 */
export function datasetProvider(
  dataset: string,
  connections: readonly string[],
  choices: DatasetChoices = {},
): DatasetProvider | null {
  const found = pickDatasetCandidate(datasetCandidates(dataset, connections), choices[dataset])
  if (!found) return null
  const query = serviceSources.query(found.source)
  if (!query) return null
  const source = found.source
  // 每次取表记一笔（设置 › 数据源每行写「最近一次」，#3021）。回放取的是存档，不算数据源眼下通不通，不记。
  const tracked: typeof query = async (id, params, signal) => {
    const at = now()
    try {
      const table = await query(id, params, signal)
      recordDatasetFetch(id, source, at, { provider: table.source.provider })
      return table
    } catch (error) {
      recordDatasetFetch(id, source, at, { error })
      throw error
    }
  }
  const provider = { source, name: found.name, spec: found.spec }
  // 全部图表的回放开着：整个工作区共用回放时刻，表也按回放时刻取（服务用这一段回放的时钟出表）。单图回放只管那张图，表照旧取实时的。
  const replay = currentReplay()
  if (!replayFollows(replay)) return { ...provider, query: tracked, clock: 'live' }
  const replayed = serviceSources.replayQuery(source, replay.session)
  return replayed
    ? { ...provider, query: replayed, clock: 'replay' }
    : { ...provider, query: tracked, clock: 'liveDuringReplay' }
}

/** 服务报过的这个数据集的说明（不管连没连上）：空态里写缺的是哪个数据集、哪个连接提供它。 */
export function knownDataset(dataset: string): { spec: DatasetSpec; source: string } | null {
  for (const info of serviceSources.infos()) {
    const spec = info.datasets?.find((item) => item.id === dataset)
    if (spec) return { spec, source: translateText(info.name) }
  }
  return null
}
