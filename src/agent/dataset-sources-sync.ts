// SPDX-License-Identifier: AGPL-3.0-only
import { DATASET_SHAPES } from '@katanaview/market/wire/dataset'
import { viewsFor } from '../analysis/shapes'
import { clampLevel } from '../connections/agent/agent-permissions'
import { datasetTrust } from '../connections/agent/agent-trust'
import { connectionGatedSources } from '../connections/connect/connection-gate'
import { openSourceIds } from '../connections/connect/connection'
import { localService } from '../connections/service/local-service'
import { serviceSources } from '../connections/sources/service-sources'
import { HOST_POLL_MS, tasksClient, type DatasetSourcesSnapshot } from '../connections/sources/tasks'
import { translateText } from '../i18n/translate-message'
import { log } from '../logging/log'
import type { ConsoleController } from '../workspace/store'
import { pageDatasetsContext } from './datasets'

// 把来源选择同步给本机服务（#3035，决策记录 0064）：无人值守运行里四个只读数据集工具由服务直接执行，取数要跟页面看板同一套选择。
// 页面开着时把开着的连接、「数据集来源」的选择，和读数据集要的几张页面才有的表（可信度、形状能画的组件、显示时区、连接名、被拒「读界面状态」的自带助手）
// 交给服务（PUT /tasks/dataset-sources），服务落盘；变了就再交。服务重启（token 变了）也重交。
// 页面还没收到服务的数据源清单时不交：那时的表是空的，交了会让服务以为数据集都没登记过（一律按外部内容）。

const AGENT_PREFIX = 'builtin:'

/** 页面这一刻的来源选择与几张表。 */
export function datasetSourcesSnapshot(controller: ConsoleController): DatasetSourcesSnapshot {
  const { prefs } = controller.store.state
  // 先算开着的连接：它顺带登记哪些自定义数据源要开着才能取（connectionGatedSources）。
  const open = [...openSourceIds(prefs.connections)]
  const infos = serviceSources.infos()
  const ids = [...new Set(infos.flatMap((info) => (info.datasets ?? []).map((spec) => spec.id)))]
  return {
    open,
    gated: [...connectionGatedSources()].sort(),
    choices: { ...prefs.datasetSources },
    zone: pageDatasetsContext(controller).zone,
    trust: Object.fromEntries(ids.map((id) => [id, datasetTrust(id)])),
    views: Object.fromEntries(DATASET_SHAPES.map((shape) => [shape, viewsFor(shape)])),
    names: Object.fromEntries(infos.map((info) => [`service:${info.id}`, translateText(info.name)])),
    // 读数据集的资源是「读界面状态」（ops.ts 的 datasets.*）：被设成拒绝的自带助手，服务把它们的读交回页面，由 guard 回拒绝。
    denied: Object.entries(prefs.agentPermissions.agents).flatMap(([key, grant]) =>
      key.startsWith(AGENT_PREFIX) && clampLevel('state', grant.levels.state) === 'deny'
        ? [key.slice(AGENT_PREFIX.length)]
        : [],
    ),
  }
}

/** 每 HOST_POLL_MS 看一次（同运行宿主的节奏，起步值，#1981）：跟上次交的不一样才交；2xx 算交过，老版本服务回 404 也不再重试。 */
export function startDatasetSourcesSync(
  controller: ConsoleController,
  client: Pick<typeof tasksClient, 'syncDatasetSources'> = tasksClient,
  interval = HOST_POLL_MS,
): () => void {
  let sent: string | null = null
  let busy = false
  const tick = async () => {
    const endpoint = localService.endpoint()
    if (busy || !endpoint || !serviceSources.received()) return
    busy = true
    try {
      const snapshot = datasetSourcesSnapshot(controller)
      const key = `${endpoint.token}\n${JSON.stringify(snapshot)}`
      if (key === sent) return
      const result = await client.syncDatasetSources(snapshot)
      if (result && ((result.status >= 200 && result.status < 300) || result.status === 404)) sent = key
    } catch (error) {
      log.warn(
        'connections.agent',
        `来源选择没同步给本机服务：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), interval)
  return () => clearInterval(timer)
}
