// SPDX-License-Identifier: AGPL-3.0-only
// 自带助手的模型凭据库（#1915）：每条凭据一个保险箱名 ai-<slug>，存供应商预设、模型、地址、线协议与 key。
// 结构照 OpenAlice 的凭据库（TraderAlice/OpenAlice 89f6eed，src/core/config.ts 的 credentialSchema 与 src/core/credential-inference.ts，AGPL-3.0，2026-11-14 读取）：
// 一条凭据 = 预设 + 线协议 + 地址 + key；存储走本机服务的保险箱（同 OKX 连接的做法，exchanges/okx/account/credentials.ts）。
// 跟 OpenAlice 不同的一处：它的列表接口回 key，这里**永远不回**：列表只有 slug、预设、模型、地址的主机、线协议、末四位。key 只经 PUT 进来、只在服务里用。

import { VaultError, type SecretVault } from '../secrets/vault.ts'
import { presetOf, type PresetId, type WireShape } from './presets.ts'

export type CredentialRecord = {
  preset: PresetId
  label: string
  model: string
  wire: WireShape
  /** 完整地址（'' = 该协议的官方地址）。 */
  endpoint: string
  apiKey: string
}

/** slug 前面加 ai- 就是保险箱名（保险箱的名字最长 48）。 */
export const CREDENTIAL_SLUG = /^[a-z][a-z0-9-]{0,43}$/
const PREFIX = 'ai-'
const vaultName = (slug: string) => `${PREFIX}${slug}`

/** 长度上限：起步值（待定，没有实测），留足余量防乱填。 */
const MAX_KEY = 512
const MAX_MODEL = 128
const MAX_LABEL = 80
const PRINTABLE = /^[\x21-\x7e]+$/

/** 页面看到的一行：没有 key，只有末四位。 */
export type CredentialView =
  | {
      slug: string
      state: 'ok'
      preset: PresetId
      label: string
      model: string
      wire: WireShape
      /** 地址的主机（官方地址是 ''）；路径不回。 */
      endpointHost: string
      configured: boolean
      last4: string
    }
  | { slug: string; state: 'unreadable' }

export type CredentialField = 'preset' | 'wire' | 'model' | 'endpoint' | 'apiKey' | 'label' | 'body'

export type ParsedCredential = { ok: true; record: CredentialRecord } | { ok: false; field: CredentialField }

const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host
  } catch {
    return ''
  }
}

/** 地址：http(s)，不带用户名口令，不带参数与片段（key 不该写进地址里）。空 = 官方。 */
function checkEndpoint(value: unknown): string | null {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || value.length > 512) return null
  try {
    const url = new URL(value.trim())
    const plain = url.protocol === 'http:' || url.protocol === 'https:'
    if (!plain || url.username || url.password || url.search || url.hash) return null
    return url.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** 校验页面交来的一条凭据；previous 是已存的那条（没填 key 就沿用它的）。错误只说哪一项不对，不带内容。 */
export function parseCredential(body: unknown, previous: CredentialRecord | null): ParsedCredential {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, field: 'body' }
  const input = body as Record<string, unknown>
  const preset = presetOf(input.preset)
  if (!preset) return { ok: false, field: 'preset' }
  const wire = input.wire
  if (typeof wire !== 'string' || !(wire in preset.wires)) return { ok: false, field: 'wire' }
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  if (model === '' || model.length > MAX_MODEL || /\s/.test(model)) return { ok: false, field: 'model' }
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (label.length > MAX_LABEL) return { ok: false, field: 'label' }
  let endpoint = checkEndpoint(input.endpoint)
  if (endpoint === null) return { ok: false, field: 'endpoint' }
  if (preset.id === 'custom' || preset.id === 'ollama') {
    // 地址自己填；改的时候留空就沿用已存的；Ollama 再没有就是它的默认地址。
    if (endpoint === '' && previous?.preset === preset.id) endpoint = previous.endpoint
    if (endpoint === '' && preset.id === 'ollama') endpoint = preset.wires.ollama ?? ''
    if (endpoint === '') return { ok: false, field: 'endpoint' }
  } else endpoint = preset.wires[wire as WireShape] ?? ''
  let apiKey = ''
  if (preset.key !== 'none') {
    const given = input.apiKey
    if (given === undefined || given === '') apiKey = previous?.preset === preset.id ? previous.apiKey : ''
    else if (typeof given === 'string' && given.trim().length <= MAX_KEY && PRINTABLE.test(given.trim()))
      apiKey = given.trim()
    else return { ok: false, field: 'apiKey' }
    if (apiKey === '' && preset.key === 'required') return { ok: false, field: 'apiKey' }
  }
  return {
    ok: true,
    record: { preset: preset.id, label: label || preset.label, model, wire: wire as WireShape, endpoint, apiKey },
  }
}

export type LoadedCredential = { state: 'none' } | { state: 'ok'; record: CredentialRecord } | { state: 'unreadable' }

export type CredentialStore = {
  status: SecretVault['status']
  list(): CredentialView[]
  load(slug: string): LoadedCredential
  /** 保险箱不可用时抛 VaultError。 */
  save(slug: string, record: CredentialRecord): void
  remove(slug: string): void
  /** 现存的全部 key：错误文字里出现任何一把都抹掉。 */
  keys(): string[]
}

export function createCredentialStore(vault: SecretVault): CredentialStore {
  const load = (slug: string): LoadedCredential => {
    if (!CREDENTIAL_SLUG.test(slug)) return { state: 'none' }
    const read = vault.read(vaultName(slug))
    if (!read.ok) return read.reason === 'missing' ? { state: 'none' } : { state: 'unreadable' }
    // 存的就是 CredentialRecord（含 key）：过同一道校验，key 原样带回（校验时 key 可以不填，所以单独取）。
    const stored = read.value as { apiKey?: unknown }
    const parsed = parseCredential(read.value, null)
    const apiKey = typeof stored?.apiKey === 'string' ? stored.apiKey : ''
    if (!parsed.ok || (presetOf(parsed.record.preset)?.key === 'required' && apiKey === ''))
      return { state: 'unreadable' }
    return { state: 'ok', record: { ...parsed.record, apiKey } }
  }
  const slugs = () =>
    vault
      .list()
      .filter((name) => name.startsWith(PREFIX) && CREDENTIAL_SLUG.test(name.slice(PREFIX.length)))
      .map((name) => name.slice(PREFIX.length))
  return {
    status: () => vault.status(),
    list: () =>
      slugs().map((slug): CredentialView => {
        const loaded = load(slug)
        if (loaded.state !== 'ok') return { slug, state: 'unreadable' }
        const { record } = loaded
        return {
          slug,
          state: 'ok',
          preset: record.preset,
          label: record.label,
          model: record.model,
          wire: record.wire,
          endpointHost: hostOf(record.endpoint),
          configured: record.apiKey !== '' || presetOf(record.preset)?.key !== 'required',
          last4: record.apiKey.length >= 8 ? record.apiKey.slice(-4) : '',
        }
      }),
    load,
    save(slug, record) {
      if (!CREDENTIAL_SLUG.test(slug)) throw new VaultError('凭据的名字不合规矩')
      vault.write(vaultName(slug), record)
    },
    remove(slug) {
      if (CREDENTIAL_SLUG.test(slug)) vault.remove(vaultName(slug))
    },
    keys: () =>
      slugs().flatMap((slug) => {
        const loaded = load(slug)
        return loaded.state === 'ok' && loaded.record.apiKey ? [loaded.record.apiKey] : []
      }),
  }
}
