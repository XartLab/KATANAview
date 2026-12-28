// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'

// 自带助手的模型凭据库（#1915）：凭据存在本机服务的保险箱里，页面只经 HTTP 管理它（接口形状见 packages/service/src/chat/route.ts 的文件头，
// 服务的包不进前端依赖图，响应的形状在这里自己校验）。**key 只经 save 写一次**：列表里没有 key，只有末四位；之后谁也读不回来。
// 做法照 OpenAlice 的 AI Provider 凭据库（TraderAlice/OpenAlice 89f6eed 的 AIProviderPage，AGPL-3.0，2026-11-14 读取）：预设 + 线协议 + 模型。

export type Wire = 'anthropic' | 'openai-chat' | 'openai-responses' | 'ollama'
export type PresetId = 'anthropic' | 'openai' | 'openrouter' | 'ollama' | 'custom'

export type Preset = {
  id: PresetId
  label: string
  /** 能选的线协议与各自的默认地址（'' = 官方）。 */
  wires: Partial<Record<Wire, string>>
  key: 'required' | 'optional' | 'none'
  models: readonly { id: string; label: string }[]
}

export type CredentialRow =
  | {
      slug: string
      state: 'ok'
      preset: PresetId
      label: string
      model: string
      wire: Wire
      endpointHost: string
      configured: boolean
      last4: string
    }
  | { slug: string; state: 'unreadable' }

export type CredentialList = {
  vault: 'ready' | 'unavailable'
  credentials: readonly CredentialRow[]
  /** 服务环境变量那条（#1959）；没配是 null。 */
  env: { provider: string; model: string } | null
}

export type CredentialInput = {
  preset: PresetId
  label: string
  model: string
  wire: Wire
  endpoint: string
  /** 不填 = 沿用已存的。 */
  apiKey?: string
}

export type SaveResult =
  | { ok: true; list: CredentialList }
  | { ok: false; reason: 'invalid' | 'vault' | 'service'; field?: string }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function toList(data: unknown): CredentialList | null {
  if (!isRecord(data) || !Array.isArray(data.credentials)) return null
  const env =
    isRecord(data.env) && typeof data.env.provider === 'string' && typeof data.env.model === 'string'
      ? { provider: data.env.provider, model: data.env.model }
      : null
  return {
    vault: data.vault === 'ready' ? 'ready' : 'unavailable',
    credentials: data.credentials.filter(isRecord) as unknown as CredentialRow[],
    env,
  }
}

export function createCredentialsClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async list(): Promise<CredentialList | null> {
      const res = await call('/chat/credentials')
      return res?.ok ? toList(await res.json().catch(() => null)) : null
    },
    async presets(): Promise<readonly Preset[]> {
      const res = await call('/chat/presets')
      const data: unknown = res?.ok ? await res.json().catch(() => null) : null
      return isRecord(data) && Array.isArray(data.presets) ? (data.presets as Preset[]) : []
    },
    async save(slug: string, input: CredentialInput): Promise<SaveResult> {
      const res = await call(`/chat/credentials/${encodeURIComponent(slug)}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      })
      if (!res) return { ok: false, reason: 'service' }
      const data: unknown = await res.json().catch(() => null)
      if (res.ok) {
        const list = toList(data)
        return list ? { ok: true, list } : { ok: false, reason: 'service' }
      }
      if (res.status === 409) return { ok: false, reason: 'vault' }
      return {
        ok: false,
        reason: res.status === 400 ? 'invalid' : 'service',
        ...(isRecord(data) && typeof data.field === 'string' ? { field: data.field } : {}),
      }
    },
    async remove(slug: string): Promise<CredentialList | null> {
      const res = await call(`/chat/credentials/${encodeURIComponent(slug)}`, { method: 'DELETE' })
      return res?.ok ? toList(await res.json().catch(() => null)) : null
    },
  }
}

export const credentialsClient = createCredentialsClient()

/** 新凭据的 slug：预设 id，已有就加序号。 */
export function newSlug(preset: PresetId, taken: readonly string[]): string {
  if (!taken.includes(preset)) return preset
  for (let n = 2; ; n += 1) if (!taken.includes(`${preset}-${n}`)) return `${preset}-${n}`
}
