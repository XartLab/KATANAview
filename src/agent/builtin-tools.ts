// SPDX-License-Identifier: AGPL-3.0-only
import type { BuiltinToolHost, BuiltinToolSpec } from '../connections/builtin-chat'
import { OPS, type Spec, type SpecTree } from './ops'
import type { KatanaAgentApi } from './bridge'

// 自带助手的工具（#1915 第二刀）：从 ops.ts 那张平台函数表生成，第二刀只开读（state、tradeRead 两项资源），写操作第三刀接 guard 与待确认。
// 调用走 window.katana 的句柄（gate.ts 的 guard）：身份是 builtin:<供应商>/<模型>，在「连接」的 Agent 权限里能收回，拒绝时读抛 AgentDenied，
// 这里把它的话原样交回给模型（isError），不绕过、不重试。

const isSpec = (node: Spec | SpecTree): node is Spec =>
  'kind' in node && typeof (node as { kind: unknown }).kind === 'string'

type Tool = { path: string[]; spec: Spec & { kind: 'read' } }

function collect(tree: SpecTree, path: string[] = []): Tool[] {
  return Object.entries(tree).flatMap(([name, node]) => {
    if (!isSpec(node)) return collect(node, [...path, name])
    return node.kind === 'read' && (node.resource === 'state' || node.resource === 'tradeRead')
      ? [{ path: [...path, name], spec: node as Tool['spec'] }]
      : []
  })
}

/** 模型的工具名只认 [A-Za-z0-9_-]：路径的点换成下划线（ledger.status → ledger_status）。 */
const toolName = (path: readonly string[]) => path.join('_')

/** 一次工具结果最多交回多少字：起步值（待定，没有实测）；服务收的请求体上限是 1 MiB，留够余量，超了截断并写明。 */
export const MAX_RESULT_CHARS = 200_000

export function builtinToolHost(api: KatanaAgentApi): BuiltinToolHost {
  const tools = new Map(collect(OPS).map((tool) => [toolName(tool.path), tool]))
  const specs: BuiltinToolSpec[] = [...tools].map(([name, { path, spec }]) => ({
    name,
    description: `KATANA platform function ${path.join('.')} (read-only, resource ${spec.resource}). Pass its positional arguments, in order, as args.`,
    inputSchema: {
      type: 'object',
      properties: { args: { type: 'array', items: {}, description: 'Positional arguments of the function, in order' } },
    },
  }))
  return {
    specs: () => specs,
    async run(agent, name, args) {
      const tool = tools.get(name)
      if (!tool) return { text: `unknown tool: ${name}`, isError: true }
      // 身份名是 <供应商>/<模型>：授权键 builtin:<名字>。
      const handle = api.connect({ kind: 'builtin', name: agent })
      try {
        let node: unknown = handle
        for (const step of tool.path) node = (node as Record<string, unknown>)[step]
        const result = await (node as (...rest: unknown[]) => unknown)(...args)
        const text = JSON.stringify(result ?? null)
        return {
          text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…[truncated]` : text,
          isError: false,
        }
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true }
      }
    },
  }
}
