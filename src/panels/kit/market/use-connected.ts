// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { anyConnected, useServiceSources } from '../../../connections/sources/data-sources'
import { usePanelHost } from '../host'

/** 有没有数据源连着。没连之前的空态只留图表里那一个主按钮，别的格子写一句状态就够（#352）。 */
export function useAnyConnected(): boolean {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  // 服务报的数据源变了也要重算：存下来的连接要等服务报了这个源才算数。
  useServiceSources()
  return anyConnected(connections)
}
