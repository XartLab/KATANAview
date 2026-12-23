// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）在服务里：每份配置一个适配器，整组是一个会变的适配器集合（sources.ts 的 AdapterSet），
// 加了、换了、删了一个连接，sources.watch 照常推新清单。适配器的能力随配置：datasets 给 query；records 里的 ohlcv-* 给 bars，
// 加品种目录 directory（v2，#2258）。声明了 records 的源存之前要过 0044 的一致性准入（admission.ts），不合格不存。
// - 存哪：服务数据目录下 data-sources/{id}.yaml，存用户写的原文（留着注释）；启动时读进来，读不了或校验不过的文件跳过并记日志，不拦别的连接。
//   没有数据目录只存在内存里。
// - id 不能和内置的数据源（okx、binance、ashare……）重；同一个 id 再存一次是改那个连接。
// - 每个连接的每个数据集一个请求口（按配置的 rpm、timeout），换配置就换新的。token 由 tokenOf 给（保险箱，#450 第 3 步）。

import { mkdir, readdir, readFile, rm, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { withResample } from '@katanaview/market/resample-feed'
import { isOhlcvSchema } from '@katanaview/market/wire/standard/records'
import { type ServedSource } from '@katanaview/market/wire/source'
import type { AdapterSet, SourceAdapter } from '../../sources.ts'
import { admit, type AdmissionReport } from './admission.ts'
import { createBarsFeed, directoryOf, nativeIntervals } from './bridge.ts'
import {
  parseConfig,
  standardOf,
  tableDatasetId,
  type ConfigProblem,
  type CustomSourceConfig,
  type ParsedConfig,
} from './config.ts'
import { isCnDataset } from './datasets.ts'
import { providerFor, providerWith, queryCustom } from './query.ts'
import { createRecordSource, declaredSchemas } from './source.ts'
import { queryTable, tableNameOf, tableSpecs } from './tables.ts'

/** 管理接口的路径里占了名字的（/data-sources/preview、/data-sources/venues）：连接的 id 不能用，不然 PUT、DELETE 会打到别处。 */
const ROUTE_IDS = ['preview', 'venues', 'import-preview']

/** cn.* 数据集在沪、深、北三个交易所供数；别的数据集与记录的场所由配置的 venue 定。 */
const CN_VENUES = ['XSHG', 'XSHE', 'BJSE']

const unsupported: Capability = {
  ok: false,
  reason: { code: 'source_unsupported', text: 'This configured data source does not declare it' },
}

export type CustomSourcesOptions = {
  dataDir?: string
  /** 内置数据源的 id：按配置接的不能用。 */
  reserved: readonly string[]
  /** 某个连接的 token；没有是 undefined。 */
  tokenOf?: (id: string) => Promise<string | undefined>
  /** 用户登记过的场所（venues.ts）；配置的 venue 可以是它们。 */
  venues?: () => readonly string[]
  fetch?: typeof fetch
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

/** 存配置的结果：存上了（返回配置），或者问题清单（配置本身的、id 被内置数据源占了、准入没过）。 */
export type SaveResult = ParsedConfig

export type CustomSources = AdapterSet & {
  /** 读数据目录里的配置（启动时调一次）。 */
  load(): Promise<void>
  /** token 是新连接准入时用的（连接还没存，保险箱里还没有它的 token）；已有连接不给就取保险箱里的。 */
  save(text: string, options?: { token?: string }): Promise<SaveResult>
  /** 只校验、不存也不准入（导入前的预览用，#2377）：同 save 的前半段，含 id 被内置数据源占了。 */
  validate(text: string): SaveResult
  /** 删一个连接；没有这个连接返回 false。 */
  remove(id: string): Promise<boolean>
  /** 某个连接存着的原文（给界面改）；没有是 null。 */
  text(id: string): string | null
  /** 某个连接校验过的配置；没有是 null。 */
  config(id: string): CustomSourceConfig | null
  /** 用着这个场所的连接 id（删场所前要问）。 */
  usingVenue(code: string): string[]
  /** 某个连接登记时的准入结果；没有 records 的连接、没有记录的是 null。 */
  admission(id: string): AdmissionReport | null
}

const hasRecords = (config: CustomSourceConfig) => Object.keys(config.records).length > 0

/** 本地文件源不许当 dir 的目录：服务自己的数据目录（配置、令牌文件在里面，file-access.ts）。 */
const protectedDirsOf = (options: { dataDir?: string }): readonly string[] => (options.dataDir ? [options.dataDir] : [])

const hasTables = (config: CustomSourceConfig) => Object.keys(config.tables).length > 0

/** 这个配置的能力声明：datasets 与扩展表（tables，#3034）给 query，records 里有 ohlcv-* 给 bars，有 records 给 directory。 */
function capabilitiesOf(config: CustomSourceConfig): SourceInfo['capabilities'] {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = unsupported
  if (Object.keys(config.datasets).length > 0 || hasTables(config)) capabilities.query = { ok: true }
  if (hasRecords(config)) capabilities.directory = { ok: true }
  const bars = declaredSchemas(config, 'history').filter((schema) => isOhlcvSchema(schema))
  if (bars.length > 0) capabilities.bars = { ok: true, intervals: { list: nativeIntervals(bars), synthesized: [] } }
  return capabilities
}

/** 说明：用户写的，加上实时是轮询时的一句（不冒充推送，0044 的「用户源」一节）。 */
function noteOf(config: CustomSourceConfig): SourceInfo['note'] {
  const intervals = Object.values(config.records).flatMap((record) => (record.poll ? [record.poll.interval] : []))
  if (intervals.length === 0) return config.note ?? ''
  return /*i18n*/ {
    id: 'service.custom.polling',
    message: '{note}实时靠轮询，每 {seconds} 秒取一次',
    values: { note: config.note ? `${config.note} ` : '', seconds: Math.min(...intervals) },
  }
}

export function customAdapter(
  config: CustomSourceConfig,
  options: Omit<CustomSourcesOptions, 'reserved'>,
): SourceAdapter {
  const venues = [
    ...new Set([
      ...(config.venue ? [config.venue] : []),
      // 扩展表的代码列统一成沪、深、北的「代码.场所」（写法是 as_is、模板的用配置的 venue）。
      ...(Object.keys(config.datasets).some(isCnDataset) || hasTables(config) ? CN_VENUES : []),
    ]),
  ]
  const info: SourceInfo = {
    id: config.id,
    venues,
    name: config.name,
    scope: 'Configured data source',
    note: noteOf(config),
    firstTime: 0,
    state: 'ready',
    capabilities: capabilitiesOf(config),
    datasets: [
      ...Object.keys(config.datasets).map((id) =>
        describeDataset(standardOf(id), {
          refresh: { kind: 'interval', seconds: 60 },
          origin: { provider: config.id, official: false, note: config.note ?? '' },
        }),
      ),
      // 扩展表进能力声明：「数据」面板、分析工具、Agent 的 datasets_list / read / lookup 都从这份清单读，不用另配。
      ...tableSpecs(config),
    ],
  }
  const barSchemas = declaredSchemas(config, 'history').filter((schema) => isOhlcvSchema(schema))
  const nativeSet = nativeIntervals(barSchemas)
  // 向底周期一次取多少根：单页的源返回条数到了上限就报 truncated（history.ts），所以每次比这个周期的上限少两根（闭区间的上游窗口两头各可能多给一根），永远不撞它；
  // 翻页的源不限。桥的 getBars 按它切窗口（bridge.ts），合成每页要的根数也按声明了单页上限的 K 线周期里最小的那个（合成的底周期是哪个事先不知道，取保守的），不拿别的 schema 的上限拖慢它。
  const barsPerRequest = (schema: string): number | undefined => {
    const max = config.records[schema]?.history?.single_page?.max_records
    return max === undefined ? undefined : Math.max(1, max - 2)
  }
  const caps = barSchemas.flatMap((schema) => barsPerRequest(schema) ?? [])
  const page = caps.length > 0 ? Math.min(...caps) : undefined
  const providers = new Map(
    Object.keys(config.datasets).map((id) => [id, providerFor(config, id, { fetch: options.fetch, now: options.now })]),
  )
  // 扩展表跟数据集一样每张一个请求口（按它自己的 rpm、timeout 排队）。
  const tableProviders = new Map(
    Object.entries(config.tables).map(([name, table]) => [
      name,
      providerWith(config, table, { fetch: options.fetch, now: options.now }),
    ]),
  )
  return {
    info: () => info,
    open: (clock) => {
      const served: ServedSource = {}
      if (Object.keys(config.datasets).length > 0 || hasTables(config))
        served.query = async (dataset, params, signal) => {
          const table = tableNameOf(config, dataset)
          const provider = table === null ? providers.get(dataset) : tableProviders.get(table)
          if (!provider) throw new WireError('not_found', `${config.name} has no dataset ${dataset}`)
          const token = config.auth.type === 'none' ? undefined : await options.tokenOf?.(config.id)
          const query = { provider, token, now: clock.now, signal }
          return table === null
            ? queryCustom(config, dataset, params, query)
            : (await queryTable(config, table, params, query)).table
        }
      if (hasRecords(config)) {
        const records = createRecordSource(config, {
          clock,
          fetch: options.fetch,
          tokenOf: () => options.tokenOf?.(config.id) ?? Promise.resolve(undefined),
          protectedDirs: protectedDirsOf(options),
        })
        const directory = directoryOf(config)
        served.directory = async () => directory
        // 只声明了较细的 K 线周期时（如只有 ohlcv-1m），图表要的较粗周期由已声明的、能整除它的最粗周期合成（5 分钟从 1 分钟、4 小时从 1 小时），
        // 桶边界按 UTC 对齐（待定：日线以上按场所时区，场所时区这一版不带，#193）；合不出来的才报没有这个周期。
        if (info.capabilities.bars?.ok)
          served.feed = withResample(
            createBarsFeed({ source: records, now: clock.now, maxBarsPerRequest: barsPerRequest }),
            {
              native: () => nativeSet,
              page,
            },
          )
      }
      return served
    },
  }
}

/** 准入的不合格写成配置的问题（界面按 path 列出来）。 */
const admissionProblems = (report: AdmissionReport): ConfigProblem[] =>
  report.failures.map((failure) => ({
    path: failure.schema ? ['records', failure.schema] : ['records'],
    code: 'admission' as const,
    detail: `${failure.rule}${failure.index === undefined ? '' : `[${failure.index}]`}: ${failure.message}`,
  }))

export function createCustomSources(options: CustomSourcesOptions): CustomSources {
  const folder = options.dataDir ? join(options.dataDir, 'data-sources') : null
  type Entry = { text: string; config: CustomSourceConfig; adapter: SourceAdapter; admission: AdmissionReport | null }
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }

  function check(text: string): SaveResult {
    const parsed = parseConfig(text, { venues: options.venues?.(), protectedDirs: protectedDirsOf(options) })
    if (parsed.ok && (options.reserved.includes(parsed.config.id) || ROUTE_IDS.includes(parsed.config.id)))
      return {
        ok: false,
        problems: [{ path: ['id'], code: 'reserved_id', detail: parsed.config.id } satisfies ConfigProblem],
      }
    if (!parsed.ok) return parsed
    // 扩展表的编号要全局唯一：连接 id 转小驼峰会撞（a1 与 a-1、my-feed 与 my--feed），撞了的后来者不收，
    // 不然按编号去重的清单与「第一个能取的来源」会悄悄读成别的连接的表（#3037 Codex 审查 P2）。同一个连接再存不算撞。
    const taken = new Map<string, string>()
    for (const entry of entries.values())
      if (entry.config.id !== parsed.config.id)
        for (const name of Object.keys(entry.config.tables))
          taken.set(tableDatasetId(entry.config.id, name), entry.config.id)
    const clashes = Object.keys(parsed.config.tables).flatMap((name): ConfigProblem[] => {
      const id = tableDatasetId(parsed.config.id, name)
      const owner = taken.get(id)
      return owner === undefined ? [] : [{ path: ['tables', name], code: 'table_id_taken', detail: `${id} ${owner}` }]
    })
    return clashes.length > 0 ? { ok: false, problems: clashes } : parsed
  }

  const put = (config: CustomSourceConfig, text: string, admission: AdmissionReport | null) =>
    entries.set(config.id, { text, config, adapter: customAdapter(config, options), admission })

  /** 登记前问一遍：用保险箱里的 token，新连接用界面带来的。 */
  async function admitConfig(config: CustomSourceConfig, token?: string): Promise<AdmissionReport> {
    const clock = { now: options.now ?? Date.now, every: () => () => {} }
    const records = createRecordSource(config, {
      clock,
      fetch: options.fetch,
      tokenOf: async () => token ?? (await options.tokenOf?.(config.id)),
      protectedDirs: protectedDirsOf(options),
    })
    return admit(config, records, { now: options.now })
  }

  return {
    list: () => [...entries.values()].map((entry) => entry.adapter),
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async load() {
      if (!folder) return
      let names: string[]
      try {
        names = (await readdir(folder)).filter((name) => name.endsWith('.yaml')).sort()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      for (const name of names) {
        const text = await readFile(join(folder, name), 'utf8')
        const result = check(text)
        if (result.ok && `${result.config.id}.yaml` === name) {
          // 准入是登记时做的：启动时不重新问上游，读回登记时存下的结果。
          let admission: AdmissionReport | null = null
          try {
            admission = JSON.parse(
              await readFile(join(folder, `${result.config.id}.admission.json`), 'utf8'),
            ) as AdmissionReport
          } catch {
            admission = null
          }
          put(result.config, text, admission)
        } else
          options.log?.(
            `data-sources/${name} skipped`,
            result.ok ? new Error('file name must be the id') : result.problems,
          )
      }
      notify()
    },
    validate: check,
    async save(text, saveOptions) {
      const result = check(text)
      if (!result.ok) return result
      let admission: AdmissionReport | null = null
      if (hasRecords(result.config)) {
        admission = await admitConfig(result.config, saveOptions?.token)
        if (!admission.ok) return { ok: false, problems: admissionProblems(admission) }
      }
      if (folder) {
        await mkdir(folder, { recursive: true })
        const file = join(folder, `${result.config.id}.yaml`)
        await writeFile(`${file}.tmp`, text)
        await rename(`${file}.tmp`, file)
        const report = join(folder, `${result.config.id}.admission.json`)
        if (admission) await writeFile(report, JSON.stringify(admission))
        else await rm(report, { force: true })
      }
      put(result.config, text, admission)
      notify()
      return result
    },
    async remove(id) {
      if (!entries.has(id)) return false
      if (folder) {
        await rm(join(folder, `${id}.yaml`), { force: true })
        await rm(join(folder, `${id}.admission.json`), { force: true })
      }
      entries.delete(id)
      notify()
      return true
    },
    text: (id) => entries.get(id)?.text ?? null,
    config: (id) => entries.get(id)?.config ?? null,
    admission: (id) => entries.get(id)?.admission ?? null,
    usingVenue: (code) =>
      [...entries.values()].filter((entry) => entry.config.venue === code).map((entry) => entry.config.id),
  }
}
