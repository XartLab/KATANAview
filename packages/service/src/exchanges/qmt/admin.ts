// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from '@katanaview/market/wire/message'
import type { AdminReply, ConnectionAdmin } from '../../credential-admin.ts'
import { parseRecord, type QmtManager } from './manager.ts'

// QMT 连接的管理接口接到管理器上（HTTP 的部分在 credential-admin.ts 的 routeConnections）。
// 请求体 {provider: 'qmt', env: 'demo' | 'live', url, token, trading?}：demo 是 QMT 模拟账号，live 是实盘账号（桥启动时的 --env 标签要和它一致，不一致界面会写出来）；
// trading 是这条连接的只读锁（'locked' 时只能看不能下单，默认不设）。
// 回答里只有元数据、现状和一句原因，没有 token。

const invalid = (message: Message): AdminReply => ({ status: 400, body: { error: 'invalid', message } })
const NOT_CONNECTABLE: Message = /*i18n*/ {
  id: 'service.qmt.notConnectable',
  message: '这个连接保存的桥地址和 token 读不出来：删掉重新连接',
}

export function createQmtConnectionAdmin(manager: QmtManager, vaultState: () => unknown): ConnectionAdmin {
  const all = () => ({ vault: vaultState(), connections: manager.connections() })
  return {
    list: all,
    get: (id) => manager.connections().find((item) => item.id === id) ?? null,
    async put(id, body) {
      const parsed = parseRecord(body)
      if (!parsed.ok) return invalid(parsed.message)
      const done = await manager.configure(id, parsed.record)
      if (!done.ok)
        return {
          status: done.error === 'vault_unavailable' ? 409 : 422,
          body: { error: done.error, message: done.message },
        }
      return { status: 200, body: { connection: done.connection, warnings: done.warnings } }
    },
    async delete(id) {
      await manager.clear(id)
      return { status: 200, body: all() }
    },
    connect(id) {
      const row = manager.connect(id)
      if (row) return { status: 200, body: row }
      return manager.connections().some((item) => item.id === id)
        ? { status: 409, body: { error: 'not_connectable', message: NOT_CONNECTABLE } }
        : { status: 404, body: { error: 'not_found' } }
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
          ? {
              ok: true,
              permissions: verdict.trading === 'enabled' ? ['trade'] : ['read_only'],
              warnings: verdict.warnings,
            }
          : verdict,
      }
    },
  }
}
