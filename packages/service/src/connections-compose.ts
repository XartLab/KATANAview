// SPDX-License-Identifier: AGPL-3.0-only
// 各提供方的连接管理合成一个（/connections 与连接列表只认一个管理接口）：按请求体里的 provider 分发 PUT 与 validate，
// 按 id 找是谁的连接分发 get、connect、disconnect，delete 各家都清（id 在各家是各自的名字，不会撞），list 合在一起。
// 怎么验、怎么存、怎么连由各提供方自己实现（界面那边的通用表单只按提供方声明交字段，src/connections/connect/connection.ts）。
import type { AdminReply, ConnectionAdmin } from './credential-admin.ts'

const providerOf = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null
    ? ((body as { provider?: unknown }).provider as string | undefined)
    : undefined

type Listing = { vault?: unknown; connections?: unknown[] }

/** 提供方 id → 它的管理接口；没装配的给 undefined。 */
export type ConnectionAdmins = Readonly<Record<string, ConnectionAdmin | undefined>>

export function composeConnectionAdmin(admins: ConnectionAdmins): ConnectionAdmin {
  const present = Object.values(admins).filter((item): item is ConnectionAdmin => item !== undefined)
  const missing = (): AdminReply => ({ status: 404, body: { error: 'not_found' } })
  const owner = (id: string) => present.find((item) => item.get(id) != null)
  const list = () => {
    const listings = present.map((item) => (item.list() ?? {}) as Listing)
    return {
      // 只有不用保险箱的提供方（策略引擎）时没有保险箱的说法：报可用，界面照常列出各行。
      vault: listings.find((item) => item.vault !== undefined)?.vault ?? { state: 'ready' },
      connections: listings.flatMap((item) => item.connections ?? []),
    }
  }
  const pick = (body: unknown) => {
    const provider = providerOf(body)
    return provider === undefined ? undefined : admins[provider]
  }
  return {
    list,
    get: (id) => owner(id)?.get(id) ?? null,
    put: (id, body) => pick(body)?.put(id, body) ?? Promise.resolve(missing()),
    async delete(id) {
      for (const item of present) await item.delete(id)
      return { status: 200, body: list() }
    },
    connect: (id) => owner(id)?.connect(id) ?? missing(),
    disconnect: (id) => owner(id)?.disconnect(id) ?? missing(),
    validate: (body) => pick(body)?.validate(body) ?? Promise.resolve(missing()),
  }
}
