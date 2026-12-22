// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { openSourceIds } from '../../../connections/connect/connection'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { datasetProvider, type DatasetProvider } from '../../../connections/sources/sources'
import { usePanelHost } from '../host'

/**
 * 现在由哪个连接提供这个新闻数据集（news.feed、news.days、news.themes、news.meta）；没装新闻包、没起新闻服务是 null。
 * 认「数据集来源」里的选择，做法同热门榜（panels/watchlist/use-hot-data.ts）。
 */
export function useNewsProvider(dataset: string): DatasetProvider | null {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  // service：本机服务的数据源清单变了（重连、装了包）也要重算。
  const service = useServiceSources()
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- service 不被读，只是变了就要重算
  return useMemo(() => datasetProvider(dataset, connections, choices), [dataset, connections, choices, service])
}
