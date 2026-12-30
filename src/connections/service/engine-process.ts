// SPDX-License-Identifier: AGPL-3.0-only
// 引擎看护层的现状（#3198 判据 5）：引擎进程由本机服务起与看着（packages/service/src/engines/engine-process.ts），
// 进程的 link（starting/running/restarting/failed/stopped）与最后几行 stderr 只有它知道，挂在 GET /connections 的
// provider=engine 行上。桥那一层只知道「引擎没在运行」；起不来时（uta 缺、engine.toml 错、密钥缺）真正的原因在
// 这里。30 秒内用上一次的结果（connection-detect.ts 的 DETECT_TTL_MS 量级）；运行中心只在没引擎时问。
// 服务的回答在这里自己校验（服务的包不进前端的依赖图），形状不对的丢掉；行里没有密钥的任何片段。

import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import type { ServiceEndpoint } from './local-service'

export type EngineProcessRow = { link: string; reason?: string; stage?: string }

/** 启动到哪一步（服务看护层的 stage）；没报过或认不出的是 undefined。 */
export function engineStageText(stage: string | undefined): string | undefined {
  if (stage === 'account') return t`正在核对账户`
  if (stage === 'load') return t`正在装载节点`
  if (stage === 'gateway') return t`正在启动网关`
  if (stage === 'node') return t`正在连接交易所`
  return undefined
}

export type EngineProcessPhase = 'off' | 'starting' | 'running' | 'restarting' | 'failed' | 'worker' | 'unknown'

/** 引擎进程这一行怎么写：连接没连着就是关着；连着的以服务看护层的 link 为准，还没问到算启动中。 */
export function engineProcessPhase(on: boolean, row: { link: string } | null): EngineProcessPhase {
  if (row?.link === 'worker' || row?.link === 'unknown') return row.link
  if (!on) return row?.link === 'stopped' || row?.link === 'idle' ? 'off' : 'unknown'
  return row?.link === 'running' || row?.link === 'failed' || row?.link === 'restarting' ? row.link : 'starting'
}

const PATH = '/connections'
/** 30 秒内再问用上一次的结果（同 detected.ts 与服务端 DETECT_TTL_MS 的量级；起步值，待定）。 */
export const ENGINE_PROCESS_TTL_MS = 30_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 服务的回答里挑 provider=engine 的行：形状不对的丢掉。 */
export function parseEngineProcessRow(json: unknown): EngineProcessRow | null {
  if (!isRecord(json) || !Array.isArray(json.connections)) return null
  const row = json.connections.find(
    (item): item is { link: string; reason?: unknown } =>
      isRecord(item) && item.provider === 'engine' && typeof item.link === 'string',
  )
  if (!row) return null
  const reason = typeof row.reason === 'string' && row.reason !== '' ? row.reason : undefined
  const stage = 'stage' in row && typeof row.stage === 'string' ? row.stage : undefined
  return { link: row.link, ...(reason === undefined ? {} : { reason }), ...(stage === undefined ? {} : { stage }) }
}

// ---- 这次打开页面期间的现状（同 sources/detected.ts 的模式）----

type State = { row: EngineProcessRow | null }

let state: State = { row: null }
let askedAt = -Infinity
let asking = false
const listeners = new Set<() => void>()

const publish = (next: State) => {
  state = next
  for (const listener of listeners) listener()
}

export const engineProcessStore = {
  get: (): State => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

/** 问一次服务（TTL 内问过就不再问）；没有本机服务时行是 null。 */
export async function requestEngineProcess(
  endpoint: ServiceEndpoint | null,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  now: number = Date.now(),
  ttl: number = ENGINE_PROCESS_TTL_MS,
): Promise<void> {
  if (!endpoint) return publish({ row: null })
  if (asking || now - askedAt < ttl) return
  askedAt = now
  asking = true
  try {
    const reply = await fetchImpl(`${endpoint.url}${PATH}`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      cache: 'no-store',
    })
    publish({ row: reply.ok ? parseEngineProcessRow(await reply.json()) : null })
  } catch {
    publish({ row: null })
  } finally {
    asking = false
  }
}

/** 测试用：回到刚打开页面的样子。 */
export function resetEngineProcess(): void {
  askedAt = -Infinity
  asking = false
  state = { row: null }
}
