// SPDX-License-Identifier: AGPL-3.0-only
import type { ConsoleController } from '../workspace/store'
import type { AgentKind } from '../connections/agent/agent-permissions'
import { setBuiltinToolHost } from '../connections/agent/builtin-chat'
import { startRunHost } from '../connections/sources/tasks'
import { builtinToolHost } from './builtin-tools'
import { startDatasetSourcesSync } from './dataset-sources-sync'
import { createGate, type ConnectedAgent } from './gate'

// Agent 接口（window.katana，决策记录 0018）：页面上只有两样东西：`version` 和 `connect({ kind, name, session? })`。
// connect 登记（或认出）这个 Agent，回一个绑了它身份的句柄；所有调用都从句柄上调，每一次都经 gate.ts 的 guard 判权限。
// 没有不带身份的调用，也没有绕开 guard 的路：句柄上的调用就是 ops.ts 里那张表。
// 身份是调用方自己报的，没有口令（同页面的脚本读得到任何口令，口令不会更安全）：这层权限防的是「按文档调接口的 Agent 做了
// 不该做的事」，不是页面里的恶意代码；钱的保护仍是 Execution Gateway 与全局交易锁（决策记录 0006）。

export function createAgentApi(controller: ConsoleController) {
  const gate = createGate(controller)
  return {
    version: 2 as const,
    /** 登记并连上：kind 是 openalice / script / other，name 是 Agent 的名字（OpenAlice 写它的工作区 id）。 */
    connect: (
      identity: { kind: AgentKind; name: string; session?: string },
      options?: { unattended?: boolean },
    ): ConnectedAgent => gate.connect(identity, options),
  }
}

export type KatanaAgentApi = ReturnType<typeof createAgentApi>
export type { ConnectedAgent } from './gate'

declare global {
  interface Window {
    katana?: KatanaAgentApi
  }
}

let stopRunHost: (() => void) | null = null
let stopSourcesSync: (() => void) | null = null

export function installAgentBridge(controller: ConsoleController) {
  const api = createAgentApi(controller)
  window.katana = api
  // 自带助手（#1915）的工具：同一个句柄、同一个 guard，没有另一条路。
  setBuiltinToolHost(builtinToolHost(api, controller.agentGrant))
  // 无人值守的运行（#1915 第五刀）等着的工具调用也在这里执行：服务里的运行循环要用页面里的状态，页面开着才有人执行。
  stopRunHost?.()
  stopRunHost = startRunHost()
  // 只读的数据集工具在无人值守运行里由服务直接执行（决策记录 0064）：页面开着时把来源选择同步过去，服务按它取数。
  stopSourcesSync?.()
  stopSourcesSync = startDatasetSourcesSync(controller)
}
