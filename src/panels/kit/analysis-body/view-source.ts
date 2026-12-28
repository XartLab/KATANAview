// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import type { ViewSource } from '../../../analysis/view-switch'
import { openSourceIds } from '../../../connections/connect/connection'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { datasetProvider } from '../../../connections/sources/sources'
import { usePanelHost } from '../host'

/**
 * 换画法要的数据集说明：现在由哪个连接提供它就用哪个的（跟取数同一个来源，字段与形状不会跟实际取到的对不上）；没有来源提供的查不到，那一格也没有数可换。
 * 本机服务报的数据集变了（连上、能力变了）跟着重算。
 */
export function useViewSource(): ViewSource {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  return useMemo<ViewSource>(
    () => (dataset) => datasetProvider(dataset, connections, choices)?.spec ?? null,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- service 不在函数里读，只用来在服务的数据集清单变了时重算
    [connections, choices, service],
  )
}
