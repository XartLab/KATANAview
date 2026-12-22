// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { MAX_CONNECTIONS, type BitOptions, type Connection } from './connection'

// 连接列表的唯一修改入口（#1458）：连接窗里的「添加、设置、连接 / 断开、删除」都变成这几个动作，经 controller.connectionAction 改偏好。
// 纯函数，不碰 React：输入现有列表和动作，输出新列表或一句不能做的原因。
// 密钥不经这里：Key / Secret / Passphrase 只经 connection-vault.ts 的一次 PUT 交给本机服务；这里的连接对象里没有密钥的位置。

export type ConnectionPatch = {
  name?: string
  autoConnect?: boolean
  bit?: BitOptions
}

export type ConnectionAction =
  /** 添加一个已经存好的连接（要密钥的，密钥已经交给服务并验过）。存好的行默认是断开的。 */
  | { type: 'add'; connection: Connection }
  /** 改名字、启动时自动连接。 */
  | { type: 'update'; id: string; patch: ConnectionPatch }
  /** 连接 / 断开：断开记为手动，下次启动不自动连，直到用户再点「连接」。 */
  | { type: 'setOn'; id: string; on: boolean }
  /** 删除（要密钥的，调用方先删服务里的密钥）。 */
  | { type: 'remove'; id: string }

export type ConnectionResult = { ok: true; connections: Connection[] } | { ok: false; message: string }

const NAME_MAX = 60

const fail = (message: string): ConnectionResult => ({ ok: false, message })

/** 新连接的 id：c 加 10 位十六进制（符合连接 id 和保险箱名的规则）。random 可注入，单测用。 */
export function newConnectionId(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  const bytes = random(new Uint8Array(5))
  return `c${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export function applyConnectionAction(connections: readonly Connection[], action: ConnectionAction): ConnectionResult {
  switch (action.type) {
    case 'add': {
      const { connection } = action
      if (connections.some((item) => item.id === connection.id)) return fail(t`已经有这个连接了`)
      if (connections.length >= MAX_CONNECTIONS) return fail(t`连接太多了，最多 ${MAX_CONNECTIONS} 个：先删掉不用的`)
      // 存好的行默认是断开的；要不要启动时连，看它自己勾没勾（实盘要密钥的不能勾：它连不上）。
      const added: Connection = {
        ...connection,
        name: connection.name.trim().slice(0, NAME_MAX),
        autoConnect: connection.autoConnect,
        on: false,
        manual: false,
      }
      if (added.name === '') return fail(t`连接要有名字`)
      return { ok: true, connections: [...connections, added] }
    }
    case 'update': {
      const found = connections.find((item) => item.id === action.id)
      if (!found) return fail(t`没有这个连接`)
      const name = action.patch.name === undefined ? found.name : action.patch.name.trim().slice(0, NAME_MAX)
      if (name === '') return fail(t`连接要有名字`)
      // 改了名（patch 里带 name）就是用户写的名字，不再跟着语言变；没带 name 的保持。
      const { autoName: _auto, ...rest } = found
      const kept = action.patch.name === undefined ? found : rest
      const autoConnect = action.patch.autoConnect ?? found.autoConnect
      // 只接收两个公开配置，不把表单草稿或额外字段带入偏好。
      const { bit } = action.patch
      const fields = found.provider === 'bit' && bit ? { bitApi: bit.bitApi, symbols: bit.symbols } : kept.fields
      return {
        ok: true,
        connections: connections.map((item) => (item.id === action.id ? { ...kept, name, autoConnect, fields } : item)),
      }
    }
    case 'setOn': {
      const found = connections.find((item) => item.id === action.id)
      if (!found) return fail(t`没有这个连接`)
      if (found.on === action.on) return { ok: true, connections: [...connections] }
      return {
        ok: true,
        connections: connections.map((item) =>
          item.id === action.id ? { ...item, on: action.on, manual: !action.on } : item,
        ),
      }
    }
    case 'remove': {
      if (!connections.some((item) => item.id === action.id)) return fail(t`没有这个连接`)
      return { ok: true, connections: connections.filter((item) => item.id !== action.id) }
    }
  }
}
