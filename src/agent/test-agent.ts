// SPDX-License-Identifier: AGPL-3.0-only
import { agentKey, clampLevel, RESOURCES, type AgentKind, type Levels } from '../connections/agent/agent-permissions'
import type { ConsoleController } from '../workspace/store'
import { createAgentApi, type ConnectedAgent } from './bridge'

// 测试用：连上一个 Agent 并把每项资源开到最宽（订单、台账补录最高到先问）。
// 只给测试和测试台用（依赖规则 no-test-data-in-product）；产品代码里 Agent 的权限只在界面里设。

const WIDEST = Object.fromEntries(RESOURCES.map((resource) => [resource, clampLevel(resource, 'allow')])) as Levels

export function connectTestAgent(
  controller: ConsoleController,
  options: { name?: string; kind?: AgentKind; levels?: Partial<Levels>; scope?: 'all' | string[] } = {},
): ConnectedAgent {
  const identity = { kind: options.kind ?? 'script', name: options.name ?? 'test' } as const
  const agent = createAgentApi(controller).connect(identity)
  controller.setAgentGrant(agentKey(identity), { levels: { ...WIDEST, ...options.levels }, scope: options.scope })
  return agent
}
