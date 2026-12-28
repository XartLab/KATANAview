// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守运行里由本机服务直接执行的工具（#3035，TSP R05，决策记录 0064）：只有四个只读数据集工具（datasets_list / read / lookup / health），
// 它们读的本来就是服务自己的数据集。结果怎么成形与页面版是同一份纯函数（@katanaview/market/agent-datasets），金样例钉住两边逐字相同；
// 取数走这个范围的数据源（scope.resolve(...).query，跟页面经线协议取的是同一个数据源对象）。
// 来源选择照页面：页面开着时把「数据集来源」的选择、开着的连接、数据集的可信度、形状能画的组件、显示时区、连接名、
// 被拒了「读界面状态」的自带助手同步过来（PUT /tasks/dataset-sources），这里落盘；运行就按最近一次同步的取数，每一步记下依据。
// 从没同步过：按服务默认（每个数据集服务顺序里第一个能供数的源；可信度一律按外部内容算，宁可多包一层；没有组件清单；时区是本机的），也记下依据。
// 别的工具（界面状态、台账、写操作）照旧进页面待执行队列（runs.ts）。对话与 MCP 不经这里，照旧在页面执行（0060）。

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  datasetCandidates,
  isDatasetTool,
  pickDatasetCandidate,
  runDatasetTool,
  SERVICE_SOURCE_PREFIX,
  toolResultText,
  type AgentDatasetsContext,
  type DatasetTrustLevel,
} from '@katanaview/market/agent-datasets'
import { DATASET_SHAPES } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { PageResult } from '../page-calls/queue.ts'
import type { SourceScope } from '../sources.ts'
import { parseJsonUnknown } from '../safe-json.ts'

/** 页面同步过来的来源选择与读数据集要的几张表（形状见文件头）。 */
export type DatasetSourcesSnapshot = {
  /** 连接窗里开着的连接（数据源 id，service:<id>）。 */
  open: string[]
  /** 有连接行管着的自定义数据源：要开着才能取。 */
  gated: string[]
  /** 「数据集来源」里的选择：数据集 id → 数据源 id。 */
  choices: Record<string, string>
  /** 给 Agent 读回的时刻带的时区名（页面的显示时区）。 */
  zone: string
  /** 数据集的可信度（页面的 agent-trust.ts 定，不信数据源自报）。 */
  trust: Record<string, DatasetTrustLevel>
  /** 形状 → 能画它的组件（页面的 analysis/shapes.ts）。 */
  views: Record<string, string[]>
  /** 连接的显示名（页面按界面语言翻好的）：数据源 id → 名字。 */
  names: Record<string, string>
  /** 「读界面状态」被设成拒绝的自带助手（<供应商>/<模型>）：它们的数据集读交回页面，由页面的 guard 回拒绝。 */
  denied: string[]
}

export type SyncedSources = DatasetSourcesSnapshot & { syncedAt: number }

/** 这一步按什么取的数：页面在 syncedAt 那一刻同步的选择，或者从没同步过、按服务默认。 */
export type SourcesBasis = { kind: 'page'; syncedAt: number } | { kind: 'default' }

/** 同步文件的版本：形状变了就加一，旧文件不读（不写迁移，见 AGENTS.md「不保留兼容层」）。 */
const DATASET_SOURCES_VERSION = 1

// 挡明显写错的数（起步值，待定，#1981，没有实测）：选择最多 200 条同页面偏好的上限（decodeDatasetChoices），
// 数据源一次最多 256 个数据集（wire/protocol.ts 的 datasets.max(256)），别的按「远大于现在实际有的」取。
const MAX_SOURCES = 256
const MAX_CHOICES = 200
const MAX_DATASETS = 4096
const MAX_VIEWS = 256
const MAX_AGENTS = 256
const MAX_ID = 128
const MAX_NAME = 200
const DATASET_ID = /^[A-Za-z0-9_.-]{1,128}$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const strings = (value: unknown, max: number, each = MAX_ID): string[] | null =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= each)
    ? [...(value as string[])]
    : null
function record<T>(value: unknown, max: number, item: (value: unknown) => T | null): Record<string, T> | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.length > max) return null
  const out: Record<string, T> = {}
  for (const [key, raw] of entries) {
    const parsed = key.length > 0 && key.length <= MAX_ID ? item(raw) : null
    if (parsed === null) return null
    out[key] = parsed
  }
  return out
}

/** 请求体 → 同步的选择；形状不对回 null（整份不收，不收一半）。 */
export function parseDatasetSources(body: unknown): DatasetSourcesSnapshot | null {
  if (!isRecord(body)) return null
  const open = strings(body.open, MAX_SOURCES)
  const gated = strings(body.gated, MAX_SOURCES)
  const denied = strings(body.denied, MAX_AGENTS)
  const choices = record(body.choices, MAX_CHOICES, (value) =>
    typeof value === 'string' && value.startsWith(SERVICE_SOURCE_PREFIX) && value.length <= MAX_ID ? value : null,
  )
  const trust = record(body.trust, MAX_DATASETS, (value) =>
    value === 'platform' || value === 'external' ? (value as DatasetTrustLevel) : null,
  )
  const views = record(body.views, DATASET_SHAPES.length, (value) => strings(value, MAX_VIEWS))
  const names = record(body.names, MAX_SOURCES, (value) =>
    typeof value === 'string' && value.length <= MAX_NAME ? value : null,
  )
  const zone = typeof body.zone === 'string' && body.zone.length > 0 && body.zone.length <= 64 ? body.zone : null
  if (!open || !gated || !denied || !choices || !trust || !views || !names || !zone) return null
  if (![...Object.keys(choices), ...Object.keys(trust)].every((id) => DATASET_ID.test(id))) return null
  if (!Object.keys(views).every((shape) => (DATASET_SHAPES as readonly string[]).includes(shape))) return null
  return { open, gated, choices, zone, trust, views, names, denied }
}

export type DatasetSourcesStore = {
  /** 最近一次同步；从没同步过是 null。 */
  get(): SyncedSources | null
  set(snapshot: DatasetSourcesSnapshot, at: number): SyncedSources
}

/** 落盘照服务里别的记录（tasks.json、runs.json）：带版本号，先写临时文件再改名；读不出来当没同步过。不给路径只在内存里。 */
export function createDatasetSourcesStore(path?: string): DatasetSourcesStore {
  let current: SyncedSources | null = null
  if (path && existsSync(path)) {
    try {
      const parsed = parseJsonUnknown(readFileSync(path, 'utf8')) as { version?: number; synced?: unknown }
      const synced = isRecord(parsed.synced) ? parsed.synced : null
      const snapshot = parsed.version === DATASET_SOURCES_VERSION && synced ? parseDatasetSources(synced) : null
      if (snapshot && typeof synced?.syncedAt === 'number') current = { ...snapshot, syncedAt: synced.syncedAt }
    } catch {
      // 读不出来：当没同步过
    }
  }
  return {
    get: () => current,
    set(snapshot, at) {
      current = { ...snapshot, syncedAt: at }
      if (path) {
        mkdirSync(dirname(path), { recursive: true })
        const tmp = `${path}.tmp`
        writeFileSync(tmp, JSON.stringify({ version: DATASET_SOURCES_VERSION, synced: current }, null, 2), 'utf8')
        renameSync(tmp, path)
      }
      return current
    },
  }
}

/** 本机的时区名：「跟随本机」的显示时区在页面里也写成这个（同一台机器）。 */
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** 消息描述符没有翻译可用时取原文。 */
const plainName = (name: SourceInfo['name']) => (typeof name === 'string' ? name : name.message)

/** 服务这一边的上下文：数据源来自这个范围，选择来自最近一次同步（没有就按服务默认）。 */
export function serviceDatasetsContext(
  scope: SourceScope,
  synced: SyncedSources | null,
): { context: AgentDatasetsContext; basis: SourcesBasis } {
  const infos = scope.sources.list()
  const queryOf = (source: string) => {
    if (!source.startsWith(SERVICE_SOURCE_PREFIX)) return null
    const id = source.slice(SERVICE_SOURCE_PREFIX.length)
    const info = infos.find((item) => item.id === id)
    if (!info?.capabilities.query?.ok) return null
    return scope.resolve(id, scope.clock)?.query ?? null
  }
  // 没同步过：每个数据源都当开着（服务自己连着的就能供数），第一个能供数的就用。
  const open = synced ? synced.open : infos.map((info) => `${SERVICE_SOURCE_PREFIX}${info.id}`)
  const gated = new Set(synced?.gated ?? [])
  const nameOf = (info: SourceInfo) => synced?.names[`${SERVICE_SOURCE_PREFIX}${info.id}`] ?? plainName(info.name)
  const candidates = (dataset: string) =>
    datasetCandidates(infos, dataset, { open, gated, queryable: (source) => queryOf(source) !== null, nameOf })
  const context: AgentDatasetsContext = {
    infos,
    candidates,
    provider(dataset) {
      const found = pickDatasetCandidate(candidates(dataset), synced?.choices[dataset])
      const query = found ? queryOf(found.source) : null
      if (!found || !query) return null
      const id = found.source.slice(SERVICE_SOURCE_PREFIX.length)
      return {
        source: found.source,
        name: found.name,
        spec: found.spec,
        // 同线协议的 query.get（wire/serve.ts）：数据源没声明这个数据集就不取。
        query: (name, params, signal) => {
          const info = infos.find((item) => item.id === id)
          if (!info?.datasets?.some((spec) => spec.id === name))
            return Promise.reject(new Error(`source ${id} has no dataset ${name}`))
          return query(name, params, signal)
        },
      }
    },
    // 没登记的按外部内容（同页面 agent-trust.ts 的规矩）；没同步过就全按外部内容。
    trust: (dataset) => synced?.trust[dataset] ?? 'external',
    views: (shape) => [...(synced?.views[shape] ?? [])],
    zone: synced?.zone ?? localZone(),
    now: () => scope.clock.now(),
  }
  return { context, basis: synced ? { kind: 'page', syncedAt: synced.syncedAt } : { kind: 'default' } }
}

/** 这个工具这一次由服务直接执行吗：是四个只读数据集工具之一、这个范围有数据源、这个自带助手没被拒「读界面状态」。 */
export type ServiceTools = {
  plan(tool: string, agent: string): { basis: SourcesBasis; run(args: unknown): Promise<PageResult> } | null
}

export function createServiceTools(
  scope: () => SourceScope | null,
  sources: Pick<DatasetSourcesStore, 'get'>,
): ServiceTools {
  return {
    plan(tool, agent) {
      if (!isDatasetTool(tool)) return null
      const at = scope()
      if (!at) return null
      const synced = sources.get()
      // 被拒的交回页面：权限只有 0018 的一份、存在页面里，拒绝的话由页面的 guard 说（文字随界面语言）。
      if (synced?.denied.includes(agent)) return null
      const { context, basis } = serviceDatasetsContext(at, synced)
      return {
        basis,
        async run(args) {
          // 参数形状同页面的运行宿主：{ args: [位置参数] }。
          const positional = isRecord(args) && Array.isArray(args.args) ? args.args : []
          try {
            return { text: toolResultText(await runDatasetTool(context, tool, positional)), isError: false }
          } catch (error) {
            return { text: error instanceof Error ? error.message : String(error), isError: true }
          }
        },
      }
    },
  }
}
