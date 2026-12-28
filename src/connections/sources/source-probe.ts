// SPDX-License-Identifier: AGPL-3.0-only
import { isMessage, type Text } from '@katanaview/market/wire/message'
import type { ServiceEndpoint } from '../service/local-service'

// A 股数据源的「重新检测」（#2784）在界面一侧：本机服务的 /ashare/probe（服务的 exchanges/ashare/probe-admin.ts）的 HTTP 调用和回答的校验。
// 检测在服务里跑，这里只发「检测」、读结果（前端不直连数据源）。不碰 React 与 DOM；服务的包不进前端的依赖图，回答的形状在这里自己校验（同 ashare-routing.ts），
// 认不得的整份当读不到，不拼凑。

/** A 股数据源（能力路由里的源）的检测；按配置接的数据源的检测是 CUSTOM_PROBE_PATH，形状一样（服务的 probe-admin.ts）。 */
export const ASHARE_PROBE_PATH = '/ashare/probe'
export const CUSTOM_PROBE_PATH = '/custom-sources/probe'

export type ProbeLimits = { rpm: number | null; batch: number | null }
export type ProbeReason = { code: string; text: Text }

export type ProbeResult = {
  dataset: string
  outcome: 'ok' | 'failed'
  at: number
  ms: number
  connectivityOnly?: true
  detail?: Text
  /** 取数抛出的原文，不翻。 */
  error?: string
  hint?: Text
}

export type ProbeRow = {
  id: string
  label: Text
  supported: boolean
  reason?: ProbeReason
  limits: ProbeLimits
  last: ProbeResult | null
  lastOkAt: number | null
}

export type ProbeLogEntry = ProbeResult & { label: Text }

export type ProbeReport = {
  source: string
  name: Text
  sample: string
  running: boolean
  checkedAt: number | null
  rows: ProbeRow[]
  log: ProbeLogEntry[]
}

export type ProbeSource = { id: string; name: Text }

/** unavailable：服务没有这一族接口（没装配 A 股，或旧版服务）。 */
export type ProbeFailure = { ok: false; error: 'network' | 'unavailable' | 'other'; status?: number }
export type ProbeCall<T> = { ok: true; value: T } | ProbeFailure

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const parseText = (value: unknown): Text | null =>
  typeof value === 'string' ? value : isMessage(value) ? (value as Text) : null
const isCount = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)

function parseResult(value: unknown): ProbeResult | null {
  if (!isRecord(value) || typeof value.dataset !== 'string') return null
  if (value.outcome !== 'ok' && value.outcome !== 'failed') return null
  if (typeof value.at !== 'number' || typeof value.ms !== 'number') return null
  const detail = value.detail === undefined ? undefined : parseText(value.detail)
  const hint = value.hint === undefined ? undefined : parseText(value.hint)
  if (detail === null || hint === null) return null
  if (value.error !== undefined && typeof value.error !== 'string') return null
  return {
    dataset: value.dataset,
    outcome: value.outcome,
    at: value.at,
    ms: value.ms,
    ...(value.connectivityOnly === true ? { connectivityOnly: true as const } : {}),
    ...(detail === undefined ? {} : { detail }),
    ...(typeof value.error === 'string' ? { error: value.error } : {}),
    ...(hint === undefined ? {} : { hint }),
  }
}

function parseRow(value: unknown): ProbeRow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.supported !== 'boolean') return null
  const label = parseText(value.label)
  if (label === null || !isRecord(value.limits)) return null
  const { rpm, batch } = value.limits
  if (!isCount(rpm) || !isCount(batch)) return null
  let reason: ProbeReason | undefined
  if (value.reason !== undefined) {
    const text = isRecord(value.reason) ? parseText(value.reason.text) : null
    if (!isRecord(value.reason) || typeof value.reason.code !== 'string' || text === null) return null
    reason = { code: value.reason.code, text }
  }
  const last = value.last === null ? null : parseResult(value.last)
  if (value.last !== null && last === null) return null
  if (value.lastOkAt !== null && typeof value.lastOkAt !== 'number') return null
  return {
    id: value.id,
    label,
    supported: value.supported,
    ...(reason ? { reason } : {}),
    limits: { rpm, batch },
    last,
    lastOkAt: value.lastOkAt,
  }
}

export function parseProbeReport(value: unknown): ProbeReport | null {
  if (!isRecord(value) || typeof value.source !== 'string' || typeof value.sample !== 'string') return null
  const name = parseText(value.name)
  if (name === null || typeof value.running !== 'boolean') return null
  if (value.checkedAt !== null && typeof value.checkedAt !== 'number') return null
  if (!Array.isArray(value.rows) || !Array.isArray(value.log)) return null
  const rows = value.rows.map(parseRow)
  if (rows.some((row) => row === null)) return null
  const log = value.log.map((item) => {
    const result = parseResult(item)
    const label = isRecord(item) ? parseText(item.label) : null
    return result && label !== null ? { ...result, label } : null
  })
  if (log.some((item) => item === null)) return null
  return {
    source: value.source,
    name,
    sample: value.sample,
    running: value.running,
    checkedAt: value.checkedAt,
    rows: rows as ProbeRow[],
    log: log as ProbeLogEntry[],
  }
}

function parseSources(value: unknown): ProbeSource[] | null {
  if (!isRecord(value) || !Array.isArray(value.sources)) return null
  const sources = value.sources.map((item) => {
    const name = isRecord(item) ? parseText(item.name) : null
    return isRecord(item) && typeof item.id === 'string' && name !== null ? { id: item.id, name } : null
  })
  return sources.every((item) => item !== null) ? (sources as ProbeSource[]) : null
}

export type SourceProbeClient = {
  /** 同一个服务、同一族接口的客户端 key 相同：界面按它判断要不要重新取（客户端对象每次渲染可能是新的）。 */
  key: string
  sources(): Promise<ProbeCall<ProbeSource[]>>
  report(source: string): Promise<ProbeCall<ProbeReport>>
  /** 检测一次：服务逐项真取，跑完才回（可能要几十秒）。 */
  run(source: string): Promise<ProbeCall<ProbeReport>>
}

export function sourceProbeClient(
  endpoint: ServiceEndpoint,
  base: string = ASHARE_PROBE_PATH,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): SourceProbeClient {
  async function call<T>(method: 'GET' | 'POST', path: string, parse: (json: unknown) => T | null) {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: { Authorization: `Bearer ${endpoint.token}` },
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network' } as const
    }
    if (reply.status === 404 && path === base) return { ok: false, error: 'unavailable', status: 404 } as const
    if (!reply.ok) return { ok: false, error: 'other', status: reply.status } as const
    const value = parse(await reply.json().catch(() => null))
    return value === null ? ({ ok: false, error: 'other' } as const) : ({ ok: true, value } as const)
  }
  const at = (source: string) => `${base}/${encodeURIComponent(source)}`
  return {
    key: `${endpoint.url}${base}`,
    sources: () => call('GET', base, parseSources),
    report: (source) => call('GET', at(source), parseProbeReport),
    run: (source) => call('POST', at(source), parseProbeReport),
  }
}
