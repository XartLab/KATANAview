// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { newConnection, providerInfo, type Connection } from '../connect/connection'
import { newConnectionId, type ConnectionAction } from '../connect/connection-actions'
import { createConnectionVault, saveConnection } from '../connect/connection-vault'
import type { ServiceEndpoint } from '../service/local-service'
import { callTdxLocal } from './tdx-local'

// 就地建议（决策记录 0062 第 3 条、0063）：本机服务探到了、还没配的提供方（GET /connection-list/detected，packages/service/src/connection-detect.ts），
// 在缺数据的那一格出一行「发现 QMT 账户 880001 · 连接」；点一下走表单同一条保存路径（交给服务验并存，再加进连接列表、连上）。
// 探不到给一行指向这个提供方的连接表单。忽略（关掉）就这次打开页面期间不再出。

export type Detected = { provider: string; summary: string; fields: Record<string, string> }

export type Suggestion =
  | { kind: 'detected'; provider: string; summary: string; fields: Record<string, string> }
  /** 配过了、现在断开：点一下连上。 */
  | { kind: 'reconnect'; provider: string; id: string }

const PATH = '/connection-list/detected'
/** 同服务端的缓存时长（connection-detect.ts 的 DETECT_TTL_MS）：几个面板同时挂上只问一次。 */
const TTL_MS = 30_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 服务的回答自己校验（服务的包不进前端的依赖图）；形状不对的项丢掉。 */
export function parseDetected(json: unknown): Detected[] {
  if (!isRecord(json) || !Array.isArray(json.detected)) return []
  return json.detected.flatMap((item) => {
    if (!isRecord(item) || typeof item.provider !== 'string' || typeof item.summary !== 'string') return []
    if (!isRecord(item.fields)) return []
    const fields = Object.fromEntries(
      Object.entries(item.fields).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
    return [{ provider: item.provider, summary: item.summary, fields }]
  })
}

/**
 * 这一格要出的那一行：忽略过的不出；这个提供方有连着的不出；配过没连上的给「连接」；探到的给「发现 … · 连接」；
 * 没探到的不出（没探到什么、怎么配由用户自己加）。探测还没回来（detected 是 null）也不出。
 */
export function suggestionFor(
  provider: string,
  state: { detected: readonly Detected[] | null; connections: readonly Connection[]; dismissed: ReadonlySet<string> },
): Suggestion | null {
  if (state.dismissed.has(provider)) return null
  const mine = state.connections.filter((item) => item.provider === provider)
  if (mine.some((item) => item.on)) return null
  if (mine.length > 0) return { kind: 'reconnect', provider, id: mine[0]!.id }
  if (state.detected === null) return null
  const found = state.detected.find((item) => item.provider === provider)
  return found ? { kind: 'detected', ...found } : null
}

// ---- 这次打开页面期间的探测结果与忽略 ----

export type DetectedState = { detected: Detected[] | null; dismissed: ReadonlySet<string> }

let state: DetectedState = { detected: null, dismissed: new Set() }
let askedAt = -Infinity
let asking = false
const listeners = new Set<() => void>()

const publish = (next: DetectedState) => {
  state = next
  for (const listener of listeners) listener()
}

export const detectedStore = {
  get: (): DetectedState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

/** 问一次服务（30 秒内问过就不再问）；没有本机服务时当作什么都没探到，服务连上以后再来问时照常问。 */
export async function requestDetected(
  endpoint: ServiceEndpoint | null,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  now: number = Date.now(),
): Promise<void> {
  if (!endpoint) return publish({ ...state, detected: [] })
  if (asking || now - askedAt < TTL_MS) return
  askedAt = now
  asking = true
  try {
    const reply = await fetchImpl(`${endpoint.url}${PATH}`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      cache: 'no-store',
    })
    publish({ ...state, detected: reply.ok ? parseDetected(await reply.json()) : [] })
  } catch {
    publish({ ...state, detected: [] })
  } finally {
    asking = false
  }
}

export const dismissSuggestion = (provider: string) =>
  publish({ ...state, dismissed: new Set([...state.dismissed, provider]) })

/** 测试用：回到刚打开页面的样子。 */
export function resetDetected(): void {
  askedAt = -Infinity
  asking = false
  state = { detected: null, dismissed: new Set() }
}

/**
 * 「连接」那一下：同连接表单（shell/ConnectionForm.tsx）一样，先交给服务验并存（验不过什么也不存），再加进连接列表并连上。
 * act 是 PanelHost.connectionAction。
 */
export async function connectDetected(
  endpoint: ServiceEndpoint,
  item: Pick<Detected, 'provider' | 'fields'>,
  act: (action: ConnectionAction) => { ok: boolean; message?: string },
  fetchImpl?: typeof fetch,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  // 环境要自己选的（QMT）不能一键连：不猜模拟还是实盘。
  if (providerInfo(item.provider).envRequired) return { ok: false, message: t`先在连接表单里选模拟还是实盘` }
  const connection = newConnection({ id: newConnectionId(), provider: item.provider })
  if (providerInfo(item.provider).localPath) {
    // 本地通达信：路径由服务检查并存着，不进保险箱。
    const stored = await callTdxLocal(endpoint, 'PUT', item.fields.path ?? '', fetchImpl)
    if (!stored.ok) return { ok: false, message: stored.message }
    return join(connection, item.provider, act)
  }
  const saved = await saveConnection(createConnectionVault(endpoint, fetchImpl), connection, item.fields)
  if (!saved.ok) return { ok: false, message: saved.message }
  return join(connection, item.provider, act)
}

/** 存好以后：加进列表、连上，这一家不再算「找到了还没配」。 */
function join(
  connection: Connection,
  provider: string,
  act: (action: ConnectionAction) => { ok: boolean; message?: string },
): { ok: true; id: string } | { ok: false; message: string } {
  const added = act({ type: 'add', connection })
  if (!added.ok) return { ok: false, message: added.message ?? t`没有连上` }
  act({ type: 'setOn', id: connection.id, on: true })
  publish({ ...state, detected: (state.detected ?? []).filter((found) => found.provider !== provider) })
  return { ok: true, id: connection.id }
}
