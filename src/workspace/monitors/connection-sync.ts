// SPDX-License-Identifier: AGPL-3.0-only
import type { ConnectionAction } from '../../connections/connect/connection-actions'
import { createConnectionRegistry, type ConnectionRegistry } from '../../connections/connect/connection-registry'
import { localService, type LocalServiceMonitor, type ServiceEndpoint } from '../../connections/service/local-service'
import { serviceLink } from '../../connections/sources/service-sources'
import { textOf } from '../../i18n/text'
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { log } from '../../logging/log'
import type { ConsoleController } from '../store'

// 把连接列表跟本机服务对上（#1688，决策记录 0037）：列表在服务里，这里在服务连上时读一份放进界面（controller.receiveConnections），
// 连接窗里的添加 / 改 / 连上 / 断开 / 删除先在界面里改一份、再按点的先后依次发给服务（服务按收到的先后定谁拿账户通道，先连先得），
// 发完一批用服务的回答整份换掉界面里的。服务没连上时没有发送口，controller.connectionAction 直接说连不上服务，界面里列表是空的：不在浏览器里另存一份。
// 账户通道的连上 / 断开也由服务按列表里的 on 做，不再由界面告诉它；服务重启后按列表重新算谁连着。
// 不依赖连接窗是否打开，在应用启动时挂上（main.tsx）。

const settled = new Set<() => void>()

/** 一批操作发完（成功或失败）、列表换新以后通知：连接窗据此重新问一次服务里每个连接的现状（账户通道谁占着）。 */
export function onConnectionsSettled(listener: () => void): () => void {
  settled.add(listener)
  return () => {
    settled.delete(listener)
  }
}

export type ConnectionSyncDeps = {
  monitor?: Pick<LocalServiceMonitor, 'get' | 'subscribe'>
  endpoint?: () => ServiceEndpoint | null
  registry?: (endpoint: ServiceEndpoint) => ConnectionRegistry
  /** 改失败时给用户看的一句话（shell 的提示组件，main.tsx 传 announceConnected）。 */
  notify?: (text: string) => void
}

export function followConnections(controller: ConsoleController, deps: ConnectionSyncDeps = {}): () => void {
  const monitor = deps.monitor ?? localService
  const endpointOf = deps.endpoint ?? (() => localService.endpoint())
  const registryOf = deps.registry ?? ((endpoint) => createConnectionRegistry(endpoint))

  const notify = deps.notify ?? (() => {})
  let pending = 0
  let failed = false
  let reasons: string[] = []
  let queue: Promise<void> = Promise.resolve()
  let alive = true

  const finish = async (registry: ConnectionRegistry) => {
    if (pending > 0 || !alive) return
    // 有一步失败了：界面里改的那份不作数，以服务现在的为准。
    if (failed) {
      failed = false
      const reason = reasons[0] ?? ''
      reasons = []
      const listed = await registry.list().catch(() => null)
      if (listed?.ok && alive) controller.receiveConnections(listed.connections)
      // 服务连不上时界面里先改的那份留着，等重连后的 refresh 对齐；提示照给
      if (alive) notify(t`连接没改成：${reason}，已恢复成本机服务里的样子`)
    }
    for (const listener of settled) listener()
  }

  const enqueue = (task: (registry: ConnectionRegistry) => ReturnType<ConnectionRegistry['list']>) => {
    const endpoint = endpointOf()
    if (!endpoint) return
    const registry = registryOf(endpoint)
    pending += 1
    queue = queue
      .then(async () => {
        const result = await task(registry)
        pending -= 1
        if (!result.ok) {
          failed = true
          reasons.push(result.message)
          log.warn('connections.data', `连接列表没改成：${result.message}`)
        } else if (pending === 0 && alive) controller.receiveConnections(result.connections)
        await finish(registry)
      })
      .catch(async (error: unknown) => {
        // 请求抛异常（网络断、服务重启）也以服务为准
        pending = Math.max(0, pending - 1)
        failed = true
        reasons.push(error instanceof Error ? error.message : t`连不上本机服务`)
        log.warn('connections.data', `连接列表没改成：${reasons.at(-1)}`)
        await finish(registry)
      })
  }

  const send = (action: ConnectionAction) => {
    switch (action.type) {
      case 'add':
      case 'update': {
        const id = action.type === 'add' ? action.connection.id : action.id
        const row = controller.store.state.prefs.connections.find((item) => item.id === id)
        if (!row) return
        enqueue((registry) => registry.put(row))
        return
      }
      case 'setOn':
        enqueue((registry) => registry.setOn(action.id, action.on))
        return
      case 'remove':
        enqueue((registry) => registry.remove(action.id))
    }
  }

  /** 这次连上服务后读到过列表；读到的可以是空的。 */
  let haveList = false
  const refresh = async () => {
    const endpoint = endpointOf()
    if (!endpoint || pending > 0) return
    const listed = await registryOf(endpoint).list()
    if (!alive || pending > 0) return
    haveList = listed.ok
    if (listed.ok) {
      controller.receiveConnections(listed.connections)
      controller.openingConnectionRestored()
      controller.setConnectionSender(send)
    } else {
      controller.openingConnectionStatus(listed.message)
      log.warn('connections.data', `读不到连接列表：${listed.message}`)
    }
    for (const listener of settled) listener()
  }

  let wasConnected = false
  const onService = () => {
    const state = monitor.get()
    const connected = state.status === 'connected'
    if (state.status === 'absent') controller.openingConnectionStatus()
    if (state.status === 'disconnected') controller.openingConnectionStatus(textOf(state.message))
    if (connected && !wasConnected) void refresh()
    if (!connected && wasConnected) {
      haveList = false
      controller.setConnectionSender(null)
      // 本机服务暂时断开（进程重启、短暂失联）时留着上次的连接列表，让已开的图保留 K 线、指标和持仓线；只有确认没有本机服务（absent）才清空（#3881）。
      if (state.status === 'absent') controller.receiveConnections([])
    }
    wasConnected = connected
  }

  const onFocus = () => {
    if (monitor.get().status === 'connected') void refresh()
  }
  const stopMonitor = monitor.subscribe(onService)
  const stopLink = serviceLink.subscribe(() => {
    const state = serviceLink.state()
    if ('message' in state) controller.openingConnectionStatus(textOf(state.message))
    else if (state.status === 'up' && haveList) {
      // 只有行情通道断过、健康检查一直正常时，不会重读列表，断连提示在这里清；列表是空的也一样
      controller.openingConnectionRestored()
      controller.openingConnectionStatus()
    }
  })
  if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
  onService()
  return () => {
    alive = false
    stopMonitor()
    stopLink()
    if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
    controller.setConnectionSender(null)
  }
}
