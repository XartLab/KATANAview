// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from '@katanaview/market/wire/message'
import type { AdminReply, ConnectionAdmin } from '../../credential-admin.ts'
import { parseRecord, type AlpacaManager, type Failure } from './manager.ts'

// Alpaca 连接的管理接口接到管理器上（HTTP 的部分在 credential-admin.ts 的 routeConnections）。
// 请求体 {provider: 'alpaca', env: 'demo' | 'live', apiKey, apiSecret, feed?: 'iex' | 'sip'}：demo 是 Alpaca 的模拟账户（paper）的密钥。
// 回答里只有元数据、现状和一句原因，没有密钥；422 的错误体是 {error, message, code?, field?, detail?}（同 OKX，界面按 field 指到出错的输入）。

const invalid = (message: Message): AdminReply => ({ status: 400, body: { error: 'invalid', message } })
const NOT_CONNECTABLE: Message = /*i18n*/ {
  id: 'service.alpaca.notConnectable',
  message: '这个连接保存的密钥读不出来：删掉重新连接',
}

const failure = (done: Failure): AdminReply => ({
  status: done.error === 'vault_unavailable' ? 409 : 422,
  body: {
    error: done.error,
    message: done.message,
    ...(done.code ? { code: done.code } : {}),
    ...(done.field ? { field: done.field } : {}),
    ...(done.detail ? { detail: done.detail } : {}),
  },
})

export function createAlpacaConnectionAdmin(manager: AlpacaManager, vaultState: () => unknown): ConnectionAdmin {
  const all = () => ({ vault: vaultState(), connections: manager.connections() })
  return {
    list: all,
    get: (id) => manager.connections().find((item) => item.id === id) ?? null,
    async put(id, body) {
      const parsed = parseRecord(body)
      if (!parsed.ok) return invalid(parsed.message)
      const done = await manager.configure(id, parsed.record)
      if (!done.ok) return failure(done)
      return { status: 200, body: { connection: done.connection, warnings: done.warnings } }
    },
    async delete(id) {
      await manager.clear(id)
      return { status: 200, body: all() }
    },
    connect(id) {
      const row = manager.connect(id)
      if (row)
        return row.stored === 'ok'
          ? { status: 200, body: row }
          : { status: 409, body: { error: 'not_connectable', message: NOT_CONNECTABLE } }
      return { status: 404, body: { error: 'not_found' } }
    },
    disconnect(id) {
      const row = manager.disconnect(id)
      return row ? { status: 200, body: row } : { status: 404, body: { error: 'not_found' } }
    },
    async validate(body) {
      const parsed = parseRecord(body)
      if (!parsed.ok) return invalid(parsed.message)
      const verdict = await manager.validate(parsed.record)
      return {
        status: 200,
        body: verdict.ok
          ? { ok: true, permissions: ['read_only'], warnings: verdict.warnings }
          : { ok: false, error: verdict.error, message: verdict.message },
      }
    },
  }
}
