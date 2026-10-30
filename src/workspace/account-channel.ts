// SPDX-License-Identifier: AGPL-3.0-only
import { needsSecrets, type Connection } from '../connections/connection'
import { isLiveClosed } from '../connections/connection-state'
import { createConnectionVault, type ConnectionVault, type ServerConnection } from '../connections/connection-vault'
import { localService, type LocalServiceMonitor, type ServiceEndpoint } from '../connections/local-service'
import type { ConsoleController } from './store'

// 把连接列表的「连接」「断开」告诉本机服务（#1484）：要密钥的模拟盘连接，界面这边的 on 变了，就让服务真的连上或断开账户通道，
// 不再只改界面这一侧。服务按收到的先后决定谁拿账户通道（先连先得），所以用户点的先后就是 POST 的先后：偏好里 on 一变就排一个操作，按序发。
// 服务重启会忘掉谁连着（只在内存里），所以服务连上时再对一遍：偏好说连着、服务没有的补连（按列表的顺序），偏好说断开、服务还连着的断开。
// 这件事不依赖连接窗是否打开，在应用启动时挂上（main.tsx），否则自动连接的行要等用户打开连接窗才会连。

type Op = { id: string; op: 'connect' | 'disconnect' }

/** 对一遍：返回要发给服务的操作，先断开再连上，连上的按列表顺序。服务里没存过的、读不出来的、实盘的不管。 */
export function planAccountChannel(connections: readonly Connection[], rows: readonly ServerConnection[]): Op[] {
  const drop: Op[] = []
  const join: Op[] = []
  for (const connection of connections) {
    if (!needsSecrets(connection.provider) || isLiveClosed(connection)) continue
    const row = rows.find((item) => item.id === connection.id)
    if (!row || row.stored !== 'ok') continue
    if (connection.on && !row.connected) join.push({ id: connection.id, op: 'connect' })
    if (!connection.on && row.connected) drop.push({ id: connection.id, op: 'disconnect' })
  }
  return [...drop, ...join]
}

const settled = new Set<() => void>()

/** 一批操作发完（成功或失败）以后通知：连接窗据此重新问一次服务里每个连接的现状。 */
export function onAccountChannelSettled(listener: () => void): () => void {
  settled.add(listener)
  return () => {
    settled.delete(listener)
  }
}

export type AccountChannelDeps = {
  monitor?: Pick<LocalServiceMonitor, 'get' | 'subscribe'>
  endpoint?: () => ServiceEndpoint | null
  vault?: (endpoint: ServiceEndpoint) => ConnectionVault
}

export function followAccountChannel(controller: ConsoleController, deps: AccountChannelDeps = {}): () => void {
  const monitor = deps.monitor ?? localService
  const endpointOf = deps.endpoint ?? (() => localService.endpoint())
  const vaultOf = deps.vault ?? ((endpoint) => createConnectionVault(endpoint))
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (task: () => Promise<void>) => {
    queue = queue
      .then(task)
      .catch(() => {})
      .then(() => {
        for (const listener of settled) listener()
      })
  }
  const send = async (vault: ConnectionVault, { id, op }: Op) => {
    await vault[op]({ id })
  }

  const onChange = (() => {
    let previous = new Map(controller.store.state.prefs.connections.map((item) => [item.id, item.on]))
    return () => {
      const current = controller.store.state.prefs.connections
      const ops: Op[] = []
      for (const connection of current) {
        const before = previous.get(connection.id)
        if (before === undefined || before === connection.on) continue
        if (!needsSecrets(connection.provider) || isLiveClosed(connection)) continue
        ops.push({ id: connection.id, op: connection.on ? 'connect' : 'disconnect' })
      }
      previous = new Map(current.map((item) => [item.id, item.on]))
      if (ops.length === 0) return
      enqueue(async () => {
        const endpoint = endpointOf()
        if (!endpoint) return
        const vault = vaultOf(endpoint)
        for (const op of ops) await send(vault, op)
      })
    }
  })()

  const reconcile = () =>
    enqueue(async () => {
      const endpoint = endpointOf()
      if (!endpoint) return
      const vault = vaultOf(endpoint)
      const listed = await vault.list()
      if (!listed.ok) return
      for (const op of planAccountChannel(controller.store.state.prefs.connections, listed.rows)) await send(vault, op)
    })

  let wasConnected = false
  const onService = () => {
    const connected = monitor.get().status === 'connected'
    if (connected && !wasConnected) reconcile()
    wasConnected = connected
  }

  const subscription = controller.store.subscribe(onChange)
  const stopMonitor = monitor.subscribe(onService)
  onService()
  return () => {
    subscription.unsubscribe()
    stopMonitor()
  }
}
