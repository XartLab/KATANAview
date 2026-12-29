// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect } from 'react'
import { connectionCapabilities, publishCapabilities } from '../../connections/connect/connection-capabilities'
import { useSelector } from '@tanstack/react-store'
import type { CustomSourceSummary } from '../../connections/sources/custom-sources'
import {
  connectionName,
  customSourceOf,
  needsSecretsFor,
  type Connection,
  openSourceIds,
  sourceIdOf,
} from '../../connections/connect/connection'
import { customSourceStore } from '../../connections/sources/custom-source-state'
import { describeConnection } from '../../connections/connect/connection-state'
import { summarizeConnections, type ConnectionSummary } from '../../connections/connect/connection-summary'
import { describeServiceStatus } from '../../connections/connect/connection-view'
import { useDirectory, useServiceSources } from '../../connections/sources/data-sources'
import type { ConsoleController } from '../../workspace/store'
import { useServiceConnection, useServiceLink } from './LocalServiceStatus'
import { useAccountNamePublisher } from '../use-account-names'
import { useCustomSources } from './use-custom-sources'
import { useConnectionRows } from './use-connection-rows'
import { useOkxAccount, useServiceSourceInfos } from './use-okx-account'

/** 顶栏药丸用的连接汇总（#1651）：每个连接的状态照连接列表里同一个状态机算，再按「启动时自动连接」的那些取最差的。 */
export function useConnectionSummary(controller: ConsoleController): ConnectionSummary & { preferredVenues: string } {
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  const service = useServiceConnection()
  const link = useServiceLink()
  const infos = useServiceSourceInfos()
  const sources = useServiceSources()
  const server = useConnectionRows()
  const account = useOkxAccount()
  // 顶栏一直挂着，连接的名字与服务报的 uid 在这里凑齐：表格里的交易所账户显示连接名（#1670）。
  useAccountNamePublisher(connections, server.rows)
  const { summaries } = useCustomSources(controller)
  // 状态药丸要说真话：数据源出没出错只有真去取一次数据才知道（币安 451 这类能力声明可用、请求却被拒的情况）。
  // 连着数据源就拉一次品种目录（跟品种搜索共用同一份、一分钟内不重拉），拉失败会记进 source-health，连接状态就读得到。
  useDirectory(openSourceIds(connections))
  const channels = new Map(
    connections.map((connection) => {
      const row =
        needsSecretsFor(connection) && server.rows
          ? (server.rows.rows.find((item) => item.id === connection.id) ?? null)
          : undefined
      const heldBy = row?.heldBy ? connections.find((item) => item.id === row.heldBy) : undefined
      return [
        connection.id,
        describeConnection(connection, {
          service,
          link,
          info: infos.find((item) => item.id === connection.provider) ?? null,
          failure: sources.find((item) => item.id === sourceIdOf(connection))?.failure,
          server: row,
          holderName: heldBy ? connectionName(heldBy) : undefined,
          accountLive: account.live,
          custom: customContext(connection, summaries),
        }),
      ]
    }),
  )
  const capabilities = connectionCapabilities(connections, channels, sources)
  useLayoutEffect(() => publishCapabilities(controller, capabilities), [controller, capabilities])
  const preferredVenues = capabilities.flatMap((item) => (item.preferred ? item.venues : [])).join(',')
  return { ...summarizeConnections(connections, channels, describeServiceStatus(service, link)), preferredVenues }
}

/** 自定义 API 连接要的那一份：服务里它的配置和最近一次试取（连接窗里同一个状态机也用它）。 */
export function customContext(connection: Connection, summaries: readonly CustomSourceSummary[] | null) {
  const source = customSourceOf(connection)
  if (source === null) return undefined
  return {
    summary: summaries === null ? undefined : (summaries.find((item) => item.id === source) ?? null),
    probe: customSourceStore.probe(source),
  }
}
