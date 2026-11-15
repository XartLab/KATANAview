// SPDX-License-Identifier: AGPL-3.0-only
// 几个交易所的连接管理合成一个（/connections 与连接列表只认一个管理接口）：按请求体里的 provider 分发 PUT 与 validate，
// 按 id 找是谁的连接分发 get、connect、disconnect，delete 两边都清（id 在保险箱里是各自的名字，不会撞），list 合在一起。
import type { AdminReply, ConnectionAdmin } from './credential-admin.ts'

const providerOf = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null
    ? ((body as { provider?: unknown }).provider as string | undefined)
    : undefined

type Listing = { vault?: unknown; connections?: unknown[] }

export function composeConnectionAdmin(
  okx: ConnectionAdmin | undefined,
  qmt: ConnectionAdmin | undefined,
  alpaca?: ConnectionAdmin,
): ConnectionAdmin {
  const pick = (provider: string | undefined): ConnectionAdmin | undefined =>
    provider === 'qmt' ? qmt : provider === 'alpaca' ? alpaca : okx
  const missing = (): AdminReply => ({ status: 404, body: { error: 'not_found' } })
  const list = () => {
    const first = (okx?.list() ?? {}) as Listing
    const second = (qmt?.list() ?? {}) as Listing
    const third = (alpaca?.list() ?? {}) as Listing
    return {
      vault: first.vault ?? second.vault,
      connections: [...(first.connections ?? []), ...(second.connections ?? []), ...(third.connections ?? [])],
    }
  }
  return {
    list,
    get: (id) => okx?.get(id) ?? qmt?.get(id) ?? alpaca?.get(id) ?? null,
    put: (id, body) => pick(providerOf(body))?.put(id, body) ?? Promise.resolve(missing()),
    async delete(id) {
      await okx?.delete(id)
      await qmt?.delete(id)
      await alpaca?.delete(id)
      return { status: 200, body: list() }
    },
    connect: (id) =>
      qmt?.get(id) != null
        ? qmt.connect(id)
        : alpaca?.get(id) != null
          ? alpaca.connect(id)
          : (okx?.connect(id) ?? missing()),
    disconnect: (id) =>
      qmt?.get(id) != null
        ? qmt.disconnect(id)
        : alpaca?.get(id) != null
          ? alpaca.disconnect(id)
          : (okx?.disconnect(id) ?? missing()),
    validate: (body) => pick(providerOf(body))?.validate(body) ?? Promise.resolve(missing()),
  }
}
