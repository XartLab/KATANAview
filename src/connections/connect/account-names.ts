// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import { connectionName, type Connection } from './connection'

// 交易所账户在界面上叫什么（#1670，规格 #1648 实现决定 b）：台账里的账户名保持语言中立（服务写的「OKX <uid>」不动），
// 连接的名字是前端的偏好、可以改，所以显示时联表——连接的 uid 与账户 external.ref（okx:<uid>:<env>）对得上就显示连接的名字（如「OKX 模拟盘」），
// 对不上（连接删了、服务还没报 uid）退回台账里的名字。连接改名，表格跟着变，没有要同步的东西。
// uid 由服务在连接行里报（保存时验过密钥、连上账户通道时读到）；壳层算好「ref → 连接名」放进来，面板读（面板在壳层下面，不能反过来引它）。

/** 台账里交易所账户的 external.ref（服务的 identityOf 写的）：提供方:uid:环境。 */
export const accountRefOf = (provider: string, uid: string, env: Connection['env']): string =>
  `${provider}:${uid}:${env}`

/** 台账账户号背后是哪个连接、哪个交易所账户。 */
export type AccountOwner = { connection: Connection['id']; uid: string; env: Connection['env'] }

/**
 * ref → 连接 id + uid + 环境：持仓、委托、成交、权益都挂在台账账户上，拿账户号在这里对到连接，不往每条记录里另存连接 id
 * （连接可以删了重绑，uid 才是长期身份）。同一个账户填了两个连接时，接着账户通道的那个说了算，都没接着就是列表里靠前的。
 */
export function buildAccountOwners(
  connections: readonly Pick<Connection, 'id' | 'provider' | 'env'>[],
  rows: readonly { id: string; uid?: string; active?: boolean }[],
): Map<string, AccountOwner> {
  const owners = new Map<string, AccountOwner>()
  const running = new Set<string>()
  for (const { id, provider, env } of connections) {
    const row = rows.find((item) => item.id === id)
    if (row?.uid === undefined) continue
    const ref = accountRefOf(provider, row.uid, env)
    if (owners.has(ref) && (running.has(ref) || !row.active)) continue
    owners.set(ref, { connection: id, uid: row.uid, env })
    if (row.active) running.add(ref)
  }
  return owners
}

/**
 * 每个连接显示成什么名字，按 ref 查。服务没报 uid 的连接不在里面。
 * 几个账户同名（都没起名时都叫「OKX 模拟」）就各自带上 uid，其中有实盘有模拟的再写环境：下单面板、持仓表里要看得出是哪一个。
 */
export function buildAccountNames(
  connections: readonly Pick<Connection, 'id' | 'name' | 'autoName' | 'provider' | 'env'>[],
  rows: readonly { id: string; uid?: string; active?: boolean }[],
): Map<string, string> {
  const named = [...buildAccountOwners(connections, rows)].map(([ref, owner]) => ({
    ref,
    uid: owner.uid,
    env: owner.env,
    name: connectionName(connections.find((item) => item.id === owner.connection)!),
  }))
  return new Map(named.map((item) => [item.ref, distinctName(item, named)]))
}

type Named = { ref: string; uid?: string; env: Connection['env']; name: string }

/** 和别的账户同名就带上 uid；同名的里面有实盘有模拟的再写环境。 */
function distinctName(item: Named, all: readonly Named[]): string {
  const same = all.filter((other) => other.ref !== item.ref && other.name === item.name)
  if (same.length === 0) return item.name
  const parts = [item.name]
  if (item.uid !== undefined) parts.push(item.uid)
  if (same.some((other) => other.env !== item.env)) parts.push(item.env === 'live' ? t`实盘` : t`模拟`)
  return parts.join(' ')
}

/** 下拉里列几个连接：[连接 id, 名字]，同名的分得清（#3586）。服务还没报 uid 的只写名字。 */
export function connectionChoices(
  connections: readonly Pick<Connection, 'id' | 'name' | 'autoName' | 'provider' | 'env'>[],
  rows: readonly { id: string; uid?: string }[],
): [id: string, name: string][] {
  const named = connections.map((item) => ({
    ref: item.id,
    uid: rows.find((row) => row.id === item.id)?.uid,
    env: item.env,
    name: connectionName(item),
  }))
  return named.map((item) => [item.ref, distinctName(item, named)])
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
