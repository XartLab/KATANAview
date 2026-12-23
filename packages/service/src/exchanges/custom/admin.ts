// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450 第 3 步）的管理接口，HTTP，过的关同交易所密钥（credential-admin.ts）：只给 ui 角色。
//   GET    /data-sources          全部连接：id、名字、配置原文、数据集、要不要 token、存没存 token
//   POST   /data-sources          新加一个连接（请求体 {text, token?}；声明了 records 的先过一致性准入，token 是准入时用的，不存），id 取配置里的；已经有这个 id 回 409，免得新加的悄悄盖掉旧的
//   PUT    /data-sources/<id>     改配置（请求体 {text}）；路径的 id 要和配置里的一样。校验不过 422 带问题清单
//   DELETE /data-sources/<id>     删连接，连同它的 token
//   GET    /data-sources/venues   用户登记的场所；POST 登记（{code, name, mic?, timezone?}，已有 409），PUT /data-sources/venues/<代码> 改，DELETE 删（有连接在用回 409 带连接 id）
//   POST   /data-sources/import-preview  导入前预览（{text, id?}，#2377）：这份配置会登记哪些数据集与 schema、id 撞不撞已有的或内置的、撞了换哪个；给 id 就按这个标识预览（配置原文的 id 行换掉）；只校验不存
//   POST   /data-sources/preview  试取一次（{text, dataset, params?, token?}，或 {text, table, …} 试一张扩展表，#3034）：用没存的配置也能试；没给 token 用已存的。
//                                 扩展表的回答多带编号、清洗统计（每类原因几行、前几条原样）
// token 走 /credentials/<id>（同交易所密钥那一族）：存进保险箱，名字 source-<id>；回答里只说存没存，不回显。
// 线上帧（WebSocket）里没有这些：token 不进线上，配置的增删也只给界面。

import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { WireError } from '@katanaview/market/wire/protocol'
import { BodyError, readJson, type AdminReply, type CredentialAdmin } from '../../credential-admin.ts'
import type { SecretVault } from '../../secrets/vault.ts'
import { parseConfig } from './config.ts'
import { previewImport } from './import-preview.ts'
import { previewCustom, providerFor, providerWith } from './query.ts'
import type { CustomSources } from './sources.ts'
import { previewTable, tableSummaries } from './tables.ts'
import type { VenueRegistry } from './venues.ts'

export const DATA_SOURCES_PATH = '/data-sources'
/** 一份配置几十个数据集也到不了 64 KiB。 */
export const MAX_CONFIG_BODY = 64 * 1024
const MAX_TOKEN = 4096

const vaultName = (id: string) => `source-${id}`

export type SourceTokens = {
  /** 某个连接存着的 token；没存、保险箱用不了都是 undefined。 */
  tokenOf(id: string): Promise<string | undefined>
  has(id: string): boolean
  remove(id: string): void
  /** /credentials/<id> 那一族里，要 token 的连接各一个。 */
  admins(custom: CustomSources): CredentialAdmin[]
}

export function createSourceTokens(vault: SecretVault | undefined): SourceTokens {
  const read = (id: string): string | undefined => {
    const value = vault?.read(vaultName(id))
    return value?.ok && typeof (value.value as { token?: unknown }).token === 'string'
      ? (value.value as { token: string }).token
      : undefined
  }
  const status = (id: string) => ({
    vault: vault?.status() ?? { state: 'unavailable', reason: 'no vault' },
    stored: read(id) !== undefined,
  })
  return {
    tokenOf: async (id) => read(id),
    has: (id) => read(id) !== undefined,
    remove: (id) => vault?.remove(vaultName(id)),
    admins: (custom) =>
      custom
        .list()
        .map((adapter) => adapter.info().id)
        .filter((id) => custom.config(id)?.auth.type !== 'none')
        .map((id): CredentialAdmin => ({
          name: id,
          status: () => status(id),
          async configure(body) {
            const token = (body as { token?: unknown } | null)?.token
            if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN)
              return { status: 400, body: { error: 'invalid', message: 'token must be a non-empty string' } }
            if (!vault || vault.status().state !== 'ready')
              return { status: 409, body: { error: 'unavailable', message: 'the vault is not available' } }
            vault.write(vaultName(id), { token })
            return { status: 200, body: status(id) }
          },
          async clear() {
            vault?.remove(vaultName(id))
            return { status: 200, body: status(id) }
          },
        })),
  }
}

export type DataSourceAdmin = (request: IncomingMessage, pathname: string, role: Role) => Promise<AdminReply | null>

export function createDataSourceAdmin(
  custom: CustomSources,
  tokens: SourceTokens,
  options: { fetch?: typeof fetch; now?: () => number; venues?: VenueRegistry } = {},
): DataSourceAdmin {
  const parse = (text: string) => parseConfig(text, { venues: options.venues?.codes() })
  const list = () =>
    custom.list().map((adapter) => {
      const info = adapter.info()
      const config = custom.config(info.id)!
      return {
        id: info.id,
        name: info.name,
        text: custom.text(info.id),
        datasets: Object.keys(config.datasets),
        tables: tableSummaries(config),
        auth: config.auth.type,
        tokenStored: tokens.has(info.id),
        venue: config.venue ?? null,
        schemas: Object.entries(config.records).map(([schema, record]) => ({
          schema,
          history: Boolean(record.history || record.file),
          file: record.file?.format ?? null,
          poll: record.poll?.interval ?? null,
        })),
        admission: custom.admission(info.id),
      }
    })

  async function preview(body: unknown): Promise<AdminReply> {
    const { text, dataset, table, params, token } = (body ?? {}) as Record<string, unknown>
    if (typeof text !== 'string' || (typeof dataset !== 'string' && typeof table !== 'string'))
      return { status: 400, body: { error: 'invalid', message: 'text and dataset (or table) are required' } }
    const parsed = parse(text)
    if (!parsed.ok) return { status: 422, body: { error: 'invalid_config', problems: parsed.problems } }
    const { config } = parsed
    if (typeof table === 'string' ? !Object.hasOwn(config.tables, table) : !config.datasets[dataset as string])
      return {
        status: 400,
        body: {
          error: 'invalid',
          message: `no ${typeof table === 'string' ? 'table' : 'dataset'} ${String(table ?? dataset)}`,
        },
      }
    try {
      const given = (params ?? {}) as Record<string, unknown>
      const query = {
        token: typeof token === 'string' && token !== '' ? token : await tokens.tokenOf(config.id),
        now: options.now,
      }
      const result =
        typeof table === 'string'
          ? await previewTable(config, table, given, {
              ...query,
              provider: providerWith(config, config.tables[table], options),
            })
          : await previewCustom(config, dataset as string, given, {
              ...query,
              provider: providerFor(config, dataset as string, options),
            })
      return { status: 200, body: result }
    } catch (error) {
      if (error instanceof WireError)
        return { status: 502, body: { error: error.code, reason: error.reason ?? null, message: error.message } }
      throw error
    }
  }

  async function bodyOf(request: IncomingMessage): Promise<{ text: string; token?: string } | null> {
    const { text, token } = ((await readJson(request, MAX_CONFIG_BODY)) ?? {}) as { text?: unknown; token?: unknown }
    if (typeof text !== 'string') return null
    return { text, ...(typeof token === 'string' && token !== '' && token.length <= MAX_TOKEN ? { token } : {}) }
  }

  async function save(text: string, token?: string): Promise<AdminReply> {
    const saved = await custom.save(text, { token })
    if (!saved.ok) return { status: 422, body: { error: 'invalid_config', problems: saved.problems } }
    return { status: 200, body: list().find((item) => item.id === saved.config.id) }
  }

  async function venueRoute(request: IncomingMessage, code: string): Promise<AdminReply> {
    const registry = options.venues
    if (!registry) return { status: 404, body: { error: 'not_found' } }
    if (code === '') {
      if (request.method === 'GET') return { status: 200, body: registry.list() }
      if (request.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
      const body = await readJson(request, MAX_CONFIG_BODY)
      const wanted = (body as { code?: unknown } | null)?.code
      if (typeof wanted === 'string' && registry.has(wanted))
        return { status: 409, body: { error: 'exists', message: `${wanted} already exists` } }
      return saveVenue(body)
    }
    if (request.method === 'PUT') {
      const body = await readJson(request, MAX_CONFIG_BODY)
      if ((body as { code?: unknown } | null)?.code !== code)
        return { status: 400, body: { error: 'invalid', message: 'the code in the path differs from the body' } }
      return saveVenue(body)
    }
    if (request.method === 'DELETE') {
      const removed = await registry.remove(code)
      if (removed === null) return { status: 404, body: { error: 'not_found' } }
      if (!removed.removed) return { status: 409, body: { error: 'in_use', usedBy: removed.usedBy } }
      return { status: 200, body: { removed: code } }
    }
    return { status: 405, body: { error: 'method_not_allowed' } }
  }

  async function saveVenue(body: unknown): Promise<AdminReply> {
    const saved = await options.venues!.save(body)
    if (!saved.ok) return { status: 422, body: { error: 'invalid_venue', problems: saved.problems } }
    return { status: 200, body: saved.venue }
  }

  async function route(request: IncomingMessage, pathname: string): Promise<AdminReply> {
    if (pathname === DATA_SOURCES_PATH) {
      if (request.method === 'GET') return { status: 200, body: list() }
      if (request.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
      const body = await bodyOf(request)
      if (body === null) return { status: 400, body: { error: 'invalid', message: 'text is required' } }
      const peek = parse(body.text)
      if (peek.ok && custom.config(peek.config.id))
        return { status: 409, body: { error: 'exists', message: `${peek.config.id} already exists` } }
      return save(body.text, body.token)
    }
    const id = pathname.slice(DATA_SOURCES_PATH.length + 1)
    if (id === 'venues' || id.startsWith('venues/')) return venueRoute(request, id.slice('venues/'.length))
    if (id === 'import-preview') {
      if (request.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
      const body = (await readJson(request, MAX_CONFIG_BODY)) as { text?: unknown; id?: unknown } | null
      if (typeof body?.text !== 'string' || (body.id !== undefined && typeof body.id !== 'string'))
        return { status: 400, body: { error: 'invalid', message: 'text is required' } }
      const reply = previewImport(custom, parse, body.text, body.id)
      if (reply.ok) return { status: 200, body: reply.preview }
      return reply.error === 'invalid_config'
        ? { status: 422, body: { error: 'invalid_config', problems: reply.problems } }
        : { status: 422, body: { error: 'cannot_rename', message: 'no top-level id line to change' } }
    }
    if (id === 'preview') {
      if (request.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
      return preview(await readJson(request, MAX_CONFIG_BODY))
    }
    if (request.method === 'PUT') {
      const body = await bodyOf(request)
      if (body === null) return { status: 400, body: { error: 'invalid', message: 'text is required' } }
      const peek = parse(body.text)
      if (peek.ok && peek.config.id !== id)
        return { status: 400, body: { error: 'invalid', message: 'the id in the path differs from the config' } }
      return save(body.text, body.token)
    }
    if (request.method === 'DELETE') {
      if (!(await custom.remove(id))) return { status: 404, body: { error: 'not_found' } }
      tokens.remove(id)
      return { status: 200, body: { removed: id } }
    }
    return { status: 405, body: { error: 'method_not_allowed' } }
  }

  return async (request, pathname, role) => {
    if (pathname !== DATA_SOURCES_PATH && !pathname.startsWith(`${DATA_SOURCES_PATH}/`)) return null
    if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
    try {
      return await route(request, pathname)
    } catch (error) {
      if (error instanceof BodyError) return error.reply
      throw error
    }
  }
}
