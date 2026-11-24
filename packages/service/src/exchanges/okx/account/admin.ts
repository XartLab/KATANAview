// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from '@katanaview/market/wire/message'
import type { AdminReply, ConnectionAdmin } from '../../../credential-admin.ts'
import { parseRecord } from './credentials.ts'
import { ConfigureError, NOT_CONNECTABLE, type OkxAccountManager } from './manager.ts'

// OKX 连接的管理接口接到管理器上（HTTP 的部分在 credential-admin.ts 的 routeConnections）。回答里只有元数据、现状和一句原因，没有请求体里的任何内容。

const invalid = (message: Message): AdminReply => ({ status: 400, body: { error: 'invalid', message } })

export function createOkxConnectionAdmin(manager: OkxAccountManager): ConnectionAdmin {
  const all = () => ({ vault: manager.status().vault, connections: manager.connections() })
  return {
    list: all,
    get: (id) => manager.connections().find((item) => item.id === id) ?? null,
    async put(id, body) {
      const parsed = parseRecord(body)
      if (!parsed.ok) return invalid(parsed.error)
      try {
        return { status: 200, body: await manager.configure(id, parsed.record) }
      } catch (error) {
        if (error instanceof ConfigureError)
          return {
            status: error.code === 'vault_unavailable' ? 409 : 422,
            body: { error: error.code, message: error.text, ...error.extra },
          }
        throw error
      }
    },
    async delete(id) {
      await manager.clear(id)
      return { status: 200, body: all() }
    },
    connect(id) {
      const row = manager.connect(id)
      if (row) return { status: 200, body: row }
      const known = manager.connections().find((item) => item.id === id)
      return known
        ? {
            status: 409,
            body: { error: 'not_connectable', message: NOT_CONNECTABLE },
          }
        : { status: 404, body: { error: 'not_found' } }
    },
    disconnect(id) {
      const row = manager.disconnect(id)
      return row ? { status: 200, body: row } : { status: 404, body: { error: 'not_found' } }
    },
    async validate(body) {
      const parsed = parseRecord(body)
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
