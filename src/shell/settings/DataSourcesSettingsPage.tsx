// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../../connections/connect/connection'
import { AshareRoutingPane } from '../connections/AshareRoutingPane'
import { DatasetSourcesPane } from '../connections/DatasetSourcesPane'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 数据源」（#3021，#2922 的第一步；2026-12-20 用户定 TSP 设置里有的都进设置窗）：照 TSP 设置的「数据源」页
// （shy3130/tick-stock-panel，MIT，d552e7f 读 frontend/src/pages/settings/DataSources.tsx），放两节：
// A 股按能力选源（目录、日K、复权因子、实时行情、分钟K、五档、财务）与按数据集选源。两节就是「连接」窗里的那两个组件（standalone 只多画三态），
// 不另写一份。按配置接的数据源（YAML）与它的导出导入暂留在连接窗（#3016 在改），之后并过来时加在这一页。

export function DataSourcesSettingsPage({ controller, show }: SettingsPageProps) {
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  return (
    <div className="kc-settings-rows">
      {show('ashare') && <AshareRoutingPane standalone />}
      {show('datasets') && <DatasetSourcesPane controller={controller} connections={connections} standalone />}
    </div>
  )
}
