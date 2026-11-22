// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）在服务里：每份配置一个只有 query 能力的适配器，整组是一个会变的适配器集合（sources.ts 的 AdapterSet），
// 加了、换了、删了一个连接，sources.watch 照常推新清单。
// - 存哪：服务数据目录下 data-sources/{id}.yaml，存用户写的原文（留着注释）；启动时读进来，读不了或校验不过的文件跳过并记日志，不拦别的连接。
//   没有数据目录只存在内存里。
// - id 不能和内置的数据源（okx、binance、ashare……）重；同一个 id 再存一次是改那个连接。
// - 每个连接的每个数据集一个请求口（按配置的 rpm、timeout），换配置就换新的。token 由 tokenOf 给（保险箱，#450 第 3 步）。

import { mkdir, readdir, readFile, rm, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset } from '@katanaview/market/wire/dataset'
import type { AdapterSet, SourceAdapter } from '../../sources.ts'
import { parseConfig, standardOf, type ConfigProblem, type CustomSourceConfig, type ParsedConfig } from './config.ts'
import { providerFor, queryCustom } from './query.ts'

/** 标准数据集现在都是 A 股的（cn.*），按配置接的连接供沪、深、北三个交易所。 */
const CN_VENUES = ['XSHG', 'XSHE', 'BJSE']

const unsupported: Capability = {
  ok: false,
  reason: { code: 'source_unsupported', text: 'A configured data source only provides datasets' },
}

export type CustomSourcesOptions = {
  dataDir?: string
  /** 内置数据源的 id：按配置接的不能用。 */
  reserved: readonly string[]
  /** 某个连接的 token；没有是 undefined。 */
  tokenOf?: (id: string) => Promise<string | undefined>
  fetch?: typeof fetch
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

/** 存配置的结果：存上了（返回配置），或者问题清单（配置本身的，或 id 被内置数据源占了）。 */
export type SaveResult = ParsedConfig

export type CustomSources = AdapterSet & {
  /** 读数据目录里的配置（启动时调一次）。 */
  load(): Promise<void>
  save(text: string): Promise<SaveResult>
  /** 删一个连接；没有这个连接返回 false。 */
  remove(id: string): Promise<boolean>
  /** 某个连接存着的原文（给界面改）；没有是 null。 */
  text(id: string): string | null
  /** 某个连接校验过的配置；没有是 null。 */
  config(id: string): CustomSourceConfig | null
}

export function customAdapter(
  config: CustomSourceConfig,
  options: Omit<CustomSourcesOptions, 'reserved' | 'dataDir'>,
): SourceAdapter {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = unsupported
  capabilities.query = { ok: true }
  const info: SourceInfo = {
    id: config.id,
    venues: CN_VENUES,
    name: config.name,
    scope: 'Configured data source',
    note: config.note ?? '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: Object.keys(config.datasets).map((id) =>
      describeDataset(standardOf(id), {
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider: config.id, official: false, note: config.note ?? '' },
      }),
    ),
  }
  const providers = new Map(
    Object.keys(config.datasets).map((id) => [id, providerFor(config, id, { fetch: options.fetch, now: options.now })]),
  )
  return {
    info: () => info,
    open: (clock) => ({
      query: async (dataset, params, signal) => {
        const provider = providers.get(dataset)
        if (!provider) throw new WireError('not_found', `${config.name} has no dataset ${dataset}`)
        const token = config.auth.type === 'none' ? undefined : await options.tokenOf?.(config.id)
        return queryCustom(config, dataset, params, { provider, token, now: clock.now, signal })
      },
    }),
  }
}

export function createCustomSources(options: CustomSourcesOptions): CustomSources {
  const folder = options.dataDir ? join(options.dataDir, 'data-sources') : null
  const entries = new Map<string, { text: string; config: CustomSourceConfig; adapter: SourceAdapter }>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }

  function check(text: string): SaveResult {
    const parsed = parseConfig(text)
    if (parsed.ok && options.reserved.includes(parsed.config.id))
      return {
        ok: false,
        problems: [{ path: ['id'], code: 'reserved_id', detail: parsed.config.id } satisfies ConfigProblem],
      }
    return parsed
  }

  const put = (config: CustomSourceConfig, text: string) =>
    entries.set(config.id, { text, config, adapter: customAdapter(config, options) })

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
        if (result.ok && `${result.config.id}.yaml` === name) put(result.config, text)
        else
          options.log?.(
            `data-sources/${name} skipped`,
            result.ok ? new Error('file name must be the id') : result.problems,
          )
      }
      notify()
    },
    async save(text) {
      const result = check(text)
      if (!result.ok) return result
      if (folder) {
        await mkdir(folder, { recursive: true })
        const file = join(folder, `${result.config.id}.yaml`)
        await writeFile(`${file}.tmp`, text)
        await rename(`${file}.tmp`, file)
      }
      put(result.config, text)
      notify()
      return result
    },
    async remove(id) {
      if (!entries.has(id)) return false
      if (folder) await rm(join(folder, `${id}.yaml`), { force: true })
      entries.delete(id)
      notify()
      return true
    },
    text: (id) => entries.get(id)?.text ?? null,
    config: (id) => entries.get(id)?.config ?? null,
  }
}
