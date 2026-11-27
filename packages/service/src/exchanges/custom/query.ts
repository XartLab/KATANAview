// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）取一张标准表：核对参数 → 造请求 → 经请求口（../http.ts，限频按配置的 rpm、超时按 timeout）发 → 映射成标准行。
// 「试取一次」也走这里：界面拿未保存的配置试，看映射后的前几行和每列的单位（preview）。

import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetField, type DatasetTable } from '@katanaview/market/wire/dataset'
import { createProvider, decodeJson, UpstreamError, type Provider } from '../http.ts'
import { gapMsOf, standardOf, type CustomSourceConfig } from './config.ts'
import { buildRequest, mapRows, type SymbolCatalog } from './mapping.ts'
import { guardedFetch } from './url-guard.ts'

/** Local view of one existing custom-source provider queue. */
export type ProviderQueueSnapshot = { scope: string; queued: number }

/** 配置里的品种目录 → {base}、{quote} 的查找。 */
export const catalogOf = (config: CustomSourceConfig): SymbolCatalog => {
  const entries = new Map(config.instruments.map((item) => [item.code, item]))
  return (code) => entries.get(code)
}

/**
 * 按给定的限频（每分钟几次）与超时（秒）造一个请求口。默认的 fetch 先判目标地址、不跟随跳转（url-guard.ts）；
 * 测试注入的 fetch 原样用（不解析域名、不连网）。
 */
export const providerWith = (
  config: CustomSourceConfig,
  limits: { rpm: number; timeout: number },
  options: { fetch?: typeof fetch; now?: () => number } = {},
): Provider =>
  createProvider({
    name: config.name,
    gapMs: gapMsOf(limits.rpm),
    timeoutMs: limits.timeout * 1000,
    fetch: options.fetch ?? guardedFetch(),
    now: options.now,
  })

/** 按配置的限频与超时造这个数据集的请求口（每个连接的每个数据集一个），换配置就换新的。 */
export const providerFor = (
  config: CustomSourceConfig,
  datasetId: string,
  options: { fetch?: typeof fetch; now?: () => number } = {},
): Provider => providerWith(config, config.datasets[datasetId], options)

export type CustomQueryOptions = {
  provider: Provider
  /** 鉴权要的 token（保险箱里取的）；配置是 none 时不用给。 */
  token?: string
  now?: () => number
  signal?: AbortSignal
}

/** 取一张表。参数不对是 invalid_request；没配这个数据集是 not_found；缺 token、上游失败、响应对不上配置都是 source_error 带原因。 */
export async function queryCustom(
  config: CustomSourceConfig,
  datasetId: string,
  params: Record<string, unknown>,
  options: CustomQueryOptions,
): Promise<DatasetTable> {
  const dataset = config.datasets[datasetId]
  if (!dataset) throw new WireError('not_found', `${config.name} 没有配数据集 ${datasetId}`)
  const definition = standardOf(datasetId)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  if (config.auth.type !== 'none' && !options.token) {
    const { message } = new Error(`${config.name} 要 token，还没填`)
    throw new WireError('source_error', message, { code: 'not_configured', text: message })
  }
  let request: ReturnType<typeof buildRequest>
  try {
    request = buildRequest(
      dataset,
      config.auth,
      parsed.data as Record<string, unknown>,
      options.token,
      catalogOf(config),
    )
  } catch (error) {
    // 代码模板要 base、quote，这个品种不在配置的 instruments 里。
    throw new WireError('invalid_request', error instanceof Error ? error.message : String(error))
  }
  try {
    const rows = await options.provider.request(
      request.url,
      (body) => mapRows(definition, dataset, decodeJson(body), config.venue),
      {
        signal: options.signal,
        headers: request.headers,
        method: request.method,
        ...(request.body === undefined ? {} : { body: request.body }),
      },
    )
    // 通用的上游说不清数据描述的是哪一刻：两个时刻都记成取到的那一刻（拿得到的时刻不会更早）。
    const at = (options.now ?? Date.now)()
    return { dataset: datasetId, asOf: at, availableAt: at, source: { provider: config.id, fallback: false }, rows }
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error
    throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
  }
}

/** 试取一次的结果：标准列（名字、标签、单位）和映射后的前几行。 */
export type CustomPreview = { columns: readonly DatasetField[]; rows: DatasetTable['rows']; total: number }

export async function previewCustom(
  config: CustomSourceConfig,
  datasetId: string,
  params: Record<string, unknown>,
  options: CustomQueryOptions & { limit?: number },
): Promise<CustomPreview> {
  const table = await queryCustom(config, datasetId, params, options)
  return {
    columns: standardOf(datasetId).fields,
    rows: table.rows.slice(0, options.limit ?? 5),
    total: table.rows.length,
  }
}
