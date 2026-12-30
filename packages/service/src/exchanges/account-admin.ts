// SPDX-License-Identifier: AGPL-3.0-only
// 交易所连接的管理接口，各家共用（HTTP 的部分在 credential-admin.ts 的 routeConnections）：校验界面交来的密钥，
// 交给账户管理器存、验、连。回答里只有元数据、现状和一句原因，没有请求体里的任何内容。
import type { DirectExchange } from '@katanaview/ledger'
import type { Message, Text } from '@katanaview/market/wire/message'
import type { AdminReply, ConnectionAdmin } from '../credential-admin.ts'
import { ConfigureError, type AccountManager, type AccountRecord } from './account-manager.ts'

/** 一段密钥：存进保险箱的字段名、给人看的名字。 */
export type SecretField = { key: string; label: Text }

/** 密钥一段的长度上限（同 okx/account/credentials.ts）：防乱填，各家的都远短于它。 */
const MAX_LENGTH = 256
const PRINTABLE = /^[\x21-\x7e]+$/

const NOT_CONNECTABLE: Message = /*i18n*/ {
  id: 'service.exchange.notConnectable',
  message: '存的密钥读不出来：点「设置」重新填一次 Key',
}

type Parsed = { ok: true; record: AccountRecord } | { ok: false; error: Message }

/** 错误说明只讲哪一项不对，绝不带进任何一段内容。 */
export function parseAccountBody(body: unknown, provider: DirectExchange, fields: readonly SecretField[]): Parsed {
  const bad = (error: Message): Parsed => ({ ok: false, error })
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return bad(/*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' })
  const { provider: given, env, ...rest } = body as Record<string, unknown>
  if (given !== provider)
    return bad(/*i18n*/ { id: 'service.exchange.wrongProvider', message: '这不是这家交易所的连接' })
  if (env !== 'demo' && env !== 'live')
    return bad(/*i18n*/ { id: 'service.credentials.badEnv', message: '环境要是 demo（模拟）或 live（实盘）' })
  const unknown = Object.keys(rest).filter((key) => !fields.some((field) => field.key === key))
  if (unknown.length > 0)
    return bad(
      /*i18n*/ {
        id: 'service.credentials.unknownFields',
        message: '多了不认识的字段（{count} 个）',
        values: { count: unknown.length },
      },
    )
  const secrets: Record<string, string> = {}
  for (const { key, label } of fields) {
    const value = rest[key]
    const text = typeof value === 'string' ? value.trim() : ''
    if (text === '')
      return bad(/*i18n*/ { id: 'service.credentials.missing', message: '{label}没填', values: { label } })
    if (text.length > MAX_LENGTH)
      return bad(/*i18n*/ { id: 'service.credentials.tooLong', message: '{label}太长了', values: { label } })
    if (!PRINTABLE.test(text))
      return bad(
        /*i18n*/ {
          id: 'service.credentials.badChars',
          message: '{label}里有不该有的字符（只能是可见的 ASCII）',
          values: { label },
        },
      )
    secrets[key] = text
  }
  return { ok: true, record: { provider, env, secrets } }
}

export function createAccountAdmin(
  manager: Pick<
    AccountManager<unknown>,
    'status' | 'connections' | 'configure' | 'clear' | 'connect' | 'disconnect' | 'validate'
  >,
  provider: DirectExchange,
  fields: readonly SecretField[],
): ConnectionAdmin {
  const invalid = (message: Message): AdminReply => ({ status: 400, body: { error: 'invalid', message } })
  const missing: AdminReply = { status: 404, body: { error: 'not_found' } }
  const all = () => ({ vault: manager.status().vault, connections: manager.connections() })
  const rowOf = (id: string) => manager.connections().find((item) => item.id === id) ?? null
  return {
    list: all,
    get: rowOf,
    async put(id, body) {
      const parsed = parseAccountBody(body, provider, fields)
      if (!parsed.ok) return invalid(parsed.error)
      try {
        return { status: 200, body: await manager.configure(id, parsed.record) }
      } catch (error) {
        if (!(error instanceof ConfigureError)) throw error
        return {
          status: error.code === 'vault_unavailable' ? 409 : 422,
          body: { error: error.code, message: error.text, ...error.extra },
        }
      }
    },
    async delete(id) {
      await manager.clear(id)
      return { status: 200, body: all() }
    },
    connect(id) {
      const row = manager.connect(id)
      if (row) return { status: 200, body: row }
      return rowOf(id) ? { status: 409, body: { error: 'not_connectable', message: NOT_CONNECTABLE } } : missing
    },
    disconnect(id) {
      const row = manager.disconnect(id)
      return row ? { status: 200, body: row } : missing
    },
    async validate(body) {
      const parsed = parseAccountBody(body, provider, fields)
      if (!parsed.ok) return invalid(parsed.error)
      const verdict = await manager.validate(parsed.record)
      // uid 只给台账用，不放进 HTTP 回答
      return {
        status: 200,
        body: verdict.ok ? { ok: true, permissions: verdict.permissions, warnings: verdict.warnings } : verdict,
      }
    },
  }
}
