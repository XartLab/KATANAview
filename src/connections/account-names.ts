// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { connectionName, type Connection } from './connection'

// 交易所账户在界面上叫什么（#1670，规格 #1648 实现决定 b）：台账里的账户名保持语言中立（服务写的「OKX <uid>」不动），
// 连接的名字是前端的偏好、可以改，所以显示时联表——连接的 uid 与账户 external.ref（okx:<uid>:<env>）对得上就显示连接的名字（如「OKX 模拟盘」），
// 对不上（连接删了、服务还没报 uid）退回台账里的名字。连接改名，表格跟着变，没有要同步的东西。
// uid 由服务在连接行里报（保存时验过密钥、连上账户通道时读到）；壳层算好「ref → 连接名」放进来，面板读（面板在壳层下面，不能反过来引它）。

/** 台账里交易所账户的 external.ref（服务的 identityOf 写的）：提供方:uid:环境。 */
export const accountRefOf = (provider: string, uid: string, env: Connection['env']): string =>
  `${provider}:${uid}:${env}`

/** 每个连接显示成什么名字，按 ref 查。服务没报 uid 的连接不在里面。 */
export function buildAccountNames(
  connections: readonly Pick<Connection, 'id' | 'name' | 'autoName' | 'provider' | 'env'>[],
  rows: readonly { id: string; uid?: string }[],
): Map<string, string> {
  const names = new Map<string, string>()
  for (const connection of connections) {
    const uid = rows.find((row) => row.id === connection.id)?.uid
    if (uid === undefined) continue
    const ref = accountRefOf(connection.provider, uid, connection.env)
    // 同一个账户填了两个连接时，列表里靠前的那个说了算。
    if (!names.has(ref)) names.set(ref, connectionName(connection))
  }
  return names
}

let names: ReadonlyMap<string, string> = new Map()
let version = 0
const listeners = new Set<() => void>()

/** 壳层有变化时重新放进来；内容没变不通知（读台账的表格不白重算）。 */
export function setAccountNames(next: ReadonlyMap<string, string>): void {
  if (next.size === names.size && [...next].every(([ref, name]) => names.get(ref) === name)) return
  names = next
  version++
  for (const listener of listeners) listener()
}

/** 这个交易所账户（external.ref）该显示的连接名；对不上是 undefined。 */
export const connectionAccountName = (ref: string): string | undefined => names.get(ref)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 读台账的组件订阅它：连接改名、服务报了 uid，重新读一遍账户。 */
export const useAccountNamesVersion = (): number =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  )
