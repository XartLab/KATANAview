// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）的 0044 DataSource：把 YAML 里 records 声明的每个 schema 变成能力，
// request（历史）走 history.ts 的翻页请求。没声明的 request 一律报 unsupported，不回空数组冒充（决策记录 0005）。

import {
  DataSourceError,
  type CapabilityDeclaration,
  type DataSource,
  type RecordOf,
  type RecordRequest,
  type SchemaName,
  type ServiceClock,
} from '@katanaview/market/wire'
import type { Provider } from '../http.ts'
import type { CustomSourceConfig } from './config.ts'
import { contextOf, requestHistory } from './history.ts'
import { providerWith } from './query.ts'
import { isConfigurableSchema, type ConfigurableSchema } from './records.ts'

export type RecordSourceOptions = {
  clock: ServiceClock
  fetch?: typeof fetch
  /** 鉴权要的 token；配置是 none 时不会调。 */
  tokenOf?: () => Promise<string | undefined>
}

export type RecordSource = DataSource

/** 这个配置声明了哪些记录型 schema 的历史。 */
export const declaredSchemas = (config: CustomSourceConfig): ConfigurableSchema[] =>
  Object.entries(config.records).flatMap(([schema, record]) =>
    isConfigurableSchema(schema) && record.history ? [schema] : [],
  )

export function createRecordSource(config: CustomSourceConfig, options: RecordSourceOptions): RecordSource {
  const { clock } = options
  const venue = config.venue!
  const providers = new Map<string, Provider>(
    Object.entries(config.records).flatMap(([schema, record]) =>
      record.history ? [[schema, providerWith(config, record.history, { fetch: options.fetch, now: clock.now })]] : [],
    ),
  )

  const tokenOf = async () => {
    if (config.auth.type === 'none') return undefined
    const token = await options.tokenOf?.()
    if (!token) throw new DataSourceError('unavailable', `${config.name} 要 token，还没填`)
    return token
  }

  const capabilities: CapabilityDeclaration[] = declaredSchemas(config).map((schema): CapabilityDeclaration => ({
    schema,
    mode: 'history',
    venues: [venue],
  }))

  return {
    id: config.id,
    capabilities: () => capabilities,
    async request<S extends SchemaName>(request: RecordRequest<S>): Promise<RecordOf<S>[]> {
      if (!capabilities.some((capability) => capability.schema === request.schema))
        throw new DataSourceError('unsupported', `${config.name} 没有 ${request.schema} 的历史`)
      const history = config.records[request.schema]!.history!
      contextOf(config, request.instrument)
      if (request.end <= request.start) throw new DataSourceError('bad_request', '终点不晚于起点')
      return requestHistory(config, request.schema as ConfigurableSchema, history, request, {
        provider: providers.get(request.schema)!,
        token: await tokenOf(),
        signal: request.signal,
      })
    },
  }
}
