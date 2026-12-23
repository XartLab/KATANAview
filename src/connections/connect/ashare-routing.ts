// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { isMessage, type Text } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import type { ServiceEndpoint } from '../service/local-service'

// A 股数据源的能力路由（#1614）在界面一侧：本机服务的 /ashare/routing（服务的 exchanges/ashare/routing-admin.ts）的 HTTP 调用和回答的校验。
// 不碰 React 与 DOM。服务的包不进前端的依赖图，回答的形状在这里自己校验（同 custom-sources.ts）。

const ROUTING_PATH = '/ashare/routing'

export type RouteReason = { code: string; text: Text }
export type RouteSource = { id: string; name: Text }
/** 这项能力最近一次真取数（服务这次启动以来）：哪个源、什么时候、成没成，没成的原因（#3021）。 */
export type RouteFetch =
  | { source: string; at: number; ok: true }
  | { source: string; at: number; ok: false; error: Text }

/** 一项能力一行：候选（声明了且就绪）、置灰的候选（声明了没就绪，带原因）、生效的源、现在能不能用。 */
export type RouteRow = {
  /** 能力编号：directory、bars.daily、adjustFactors、quotes、bars.minute、depth5、financials。 */
  id: string
  label: Text
  /** 默认源的编号与名字：内置没有这项能力时它不在候选里，「恢复默认」靠它。 */
  default: string
  defaultName: Text
  effective: string
  effectiveName: Text
  /** 生效源这项能力背后实际问的上游（内置的「A 股公开数据」写腾讯、东方财富 F10……）；服务不知道的没有。 */
  effectiveUpstream?: Text
  usable: boolean
  reason?: RouteReason
  candidates: RouteSource[]
  pending: (RouteSource & { reason: RouteReason })[]
  lastFetch?: RouteFetch
}

export type RoutingFailure = {
  ok: false
  /** unavailable：服务没有这一族接口（没装配 A 股）；rejected：选不上（没声明 / 没就绪 / 没有这个源）。 */
  error: 'network' | 'unauthorized' | 'unavailable' | 'rejected' | 'other'
  message: string
}
export type RoutingResult<T> = { ok: true; value: T } | RoutingFailure

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseText = (value: unknown): Text | null =>
  typeof value === 'string' ? value : isMessage(value) ? (value as Text) : null

function parseReason(value: unknown): RouteReason | null {
  if (!isRecord(value) || typeof value.code !== 'string') return null
  const text = parseText(value.text)
  return text === null ? null : { code: value.code, text }
}

function parseSource(value: unknown): RouteSource | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null
  const name = parseText(value.name)
  return name === null ? null : { id: value.id, name }
}

function parseFetch(value: unknown): RouteFetch | null {
  if (!isRecord(value) || typeof value.source !== 'string' || typeof value.at !== 'number') return null
  if (value.ok === true) return { source: value.source, at: value.at, ok: true }
  const error = parseText(value.error)
  return value.ok === false && error !== null ? { source: value.source, at: value.at, ok: false, error } : null
}

export function parseRow(value: unknown): RouteRow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.effective !== 'string') return null
  const label = parseText(value.label)
  const effectiveName = parseText(value.effectiveName)
  const defaultName = parseText(value.defaultName)
  if (label === null || effectiveName === null || defaultName === null || typeof value.default !== 'string') return null
  if (typeof value.usable !== 'boolean') return null
  if (!Array.isArray(value.candidates) || !Array.isArray(value.pending)) return null
  const candidates = value.candidates.map(parseSource)
  const pending = value.pending.map((item) => {
    const source = parseSource(item)
    const reason = isRecord(item) ? parseReason(item.reason) : null
    return source && reason ? { ...source, reason } : null
  })
  if (candidates.some((item) => item === null) || pending.some((item) => item === null)) return null
  const reason = value.reason === undefined ? undefined : parseReason(value.reason)
  if (reason === null) return null
  const upstream = value.effectiveUpstream === undefined ? undefined : parseText(value.effectiveUpstream)
  if (upstream === null) return null
  const lastFetch = value.lastFetch === undefined ? undefined : parseFetch(value.lastFetch)
  if (lastFetch === null) return null
  return {
    id: value.id,
    label,
    default: value.default,
    defaultName,
    effective: value.effective,
    effectiveName,
    ...(upstream === undefined ? {} : { effectiveUpstream: upstream }),
    usable: value.usable,
    ...(reason ? { reason } : {}),
    candidates: candidates as RouteSource[],
    pending: pending as RouteRow['pending'],
    ...(lastFetch ? { lastFetch } : {}),
  }
}

function parseMatrix(json: unknown): RouteRow[] | null {
  if (!isRecord(json) || !Array.isArray(json.capabilities)) return null
  const rows = json.capabilities.map(parseRow)
  return rows.every((row) => row !== null) ? (rows as RouteRow[]) : null
}

export type AshareRoutingClient = {
  get(): Promise<RoutingResult<RouteRow[]>>
  /** 选这项能力的数据源，回改完的全部能力。 */
  select(capability: string, source: string): Promise<RoutingResult<RouteRow[]>>
}

export function ashareRoutingClient(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): AshareRoutingClient {
  async function call(method: 'GET' | 'PUT', path: string, body?: unknown): Promise<RoutingResult<RouteRow[]>> {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network', message: t`连不上本机服务` }
    }
    let json: unknown = null
    try {
      json = await reply.json()
    } catch {
      // 不是 JSON：下面按状态码处理
    }
    if (reply.ok) {
      const rows = parseMatrix(json)
      return rows ? { ok: true, value: rows } : { ok: false, error: 'other', message: t`本机服务的回答形状不对` }
    }
    if (reply.status === 401 || reply.status === 403) return { ok: false, error: 'unauthorized', message: '' }
    if (reply.status === 404) return { ok: false, error: 'unavailable', message: '' }
    if (reply.status === 422 && isRecord(json)) {
      const reason = parseReason(json.reason)
      const message =
        json.error === 'not_ready' && reason
          ? t`这个数据源现在不能用：${translateText(reason.text)}`
          : json.error === 'not_declared'
            ? t`这个数据源不提供这项数据`
            : t`没有这个数据源`
      return { ok: false, error: 'rejected', message }
    }
    return { ok: false, error: 'other', message: t`本机服务回了 ${reply.status}` }
  }
  return {
    get: () => call('GET', ROUTING_PATH),
    select: (capability, source) => call('PUT', `${ROUTING_PATH}/${encodeURIComponent(capability)}`, { source }),
  }
}
