// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useSyncExternalStore } from 'react'
import { customSourceOf, newConnection, startsConnected } from '../../connections/connect/connection'
import { newConnectionId } from '../../connections/connect/connection-actions'
import { customSourceStore, probeCustomSource } from '../../connections/sources/custom-source-state'
import { customSourcesClient, type CustomSourcesClient } from '../../connections/sources/custom-sources'
import { localService } from '../../connections/service/local-service'
import type { ConsoleController } from '../../workspace/store'
import { useServiceConnection } from './LocalServiceStatus'

// 自定义 API 连接（#1658）：配置与 token 在本机服务那边，连接列表里的一行只记「它是服务里哪一个」（fields.source）。
// 这个 hook 让两边对得上，顶栏药丸（一直在）和连接窗（开着才在）各挂一份，做的事都是幂等的：
// 向服务取清单；服务里有、列表里没有的补一行（别的浏览器 / 旧存档里存的）；列表里有、服务里没了的去掉；连着的源试取一次，行情灯看它。

/** 服务里的一个自定义数据源在列表里加一行（已经有就什么也不做）。connect 为真时按「启动时自动连接」连上（新存的、补回来的行都连）。 */
export function addCustomConnection(controller: ConsoleController, id: string, name: string, connect: boolean) {
  if (controller.store.state.prefs.connections.some((item) => customSourceOf(item) === id)) return
  const connection = newConnection({ id: newConnectionId(), provider: 'custom', name, fields: { source: id } })
  if (!controller.connectionAction({ type: 'add', connection }).ok) return
  if (connect && startsConnected(connection))
    controller.connectionAction({ type: 'setOn', id: connection.id, on: true })
}

export function useCustomSources(controller: ConsoleController) {
  const service = useServiceConnection()
  const up = service.status === 'connected'
  const summaries = useSyncExternalStore(
    customSourceStore.subscribe,
    customSourceStore.summaries,
    customSourceStore.summaries,
  )
  // 试取结果变了要重画（灯跟着走）：值本身由 customSourceStore.probe 读。
  useSyncExternalStore(customSourceStore.subscribe, customSourceStore.probes, customSourceStore.probes)
  const version = useSyncExternalStore(
    customSourceStore.subscribe,
    customSourceStore.version,
    customSourceStore.version,
  )
  const connections = useSelector(controller.store, (state) => state.prefs.connections)

  useEffect(() => {
    const endpoint = up ? localService.endpoint() : null
    if (!endpoint) return
    let live = true
    void customSourcesClient(endpoint)
      .list()
      .then((result) => {
        if (live && result.ok) customSourceStore.setSummaries(result.value)
      })
    return () => {
      live = false
    }
  }, [up, version])

  // 对账只在清单取到之后做；服务没连上时清单是 null，不会误删。
  useEffect(() => {
    if (summaries === null) return
    for (const item of summaries) addCustomConnection(controller, item.id, item.name, true)
    for (const connection of controller.store.state.prefs.connections) {
      const source = customSourceOf(connection)
      if (source !== null && !summaries.some((item) => item.id === source))
        controller.connectionAction({ type: 'remove', id: connection.id })
    }
  }, [summaries, controller, connections])

  // 连着、还没试取过的自定义 API：试取一次，灯跟着结果走。
  useEffect(() => {
    const endpoint = up ? localService.endpoint() : null
    if (!endpoint || summaries === null) return
    const client = customSourcesClient(endpoint)
    for (const connection of connections) {
      const source = customSourceOf(connection)
      const summary = source === null ? undefined : summaries.find((item) => item.id === source)
      if (!connection.on || !summary || customSourceStore.probe(summary.id) !== undefined) continue
      if (summary.auth !== 'none' && !summary.tokenStored) continue
      void probeCustomSource(client, summary)
    }
  }, [up, summaries, connections])

  return { summaries, client: probeClient(up) }
}

/** 连得上本机服务时的管理接口客户端；没连上是 null。 */
export function probeClient(up: boolean): CustomSourcesClient | null {
  const endpoint = up ? localService.endpoint() : null
  return endpoint ? customSourcesClient(endpoint) : null
}
