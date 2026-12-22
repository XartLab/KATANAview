// SPDX-License-Identifier: AGPL-3.0-only
import { agentKey, clampLevel, type AgentGrant, type Resource } from '../connections/agent/agent-permissions'
import type { BuiltinToolHost, BuiltinToolSpec } from '../connections/agent/builtin-chat'
import { OPS, type Spec, type SpecTree } from './ops'
import type { KatanaAgentApi } from './bridge'
import { MAX_RESULT_CHARS } from './result-limit'

// 自带助手的工具（#1915 第二、三刀）：从 ops.ts 那张平台函数表生成。读（state、tradeRead）一直列给模型；
// 写（panels、watch、ledgerWrite、orders）只在这个 Agent 的这项资源不是「拒绝」时才列（默认全拒，人在「连接 → Agent 权限」里按项开）。
// 列不列只是少给模型一些用不上的工具；真正的判定每次调用都在 gate.ts 的 guard：身份是 builtin:<供应商>/<模型>，
// 改界面走试穿、动钱进待确认、被拒返回协议里的话，这里原样交回给模型（模型的输出只是建议，人接受才生效），不绕过、不重试。

const isSpec = (node: Spec | SpecTree): node is Spec =>
  'kind' in node && typeof (node as { kind: unknown }).kind === 'string'

type Tool = { path: string[]; spec: Spec & ({ kind: 'read' } | { kind: 'write' }); resource: Resource }

/** 平台函数表里交给自带助手的全部工具：读与写；own（自己的记录与权限）不给。 */
function collect(tree: SpecTree, path: string[] = []): Tool[] {
  return Object.entries(tree).flatMap(([name, node]) => {
    if (!isSpec(node)) return collect(node, [...path, name])
    if (node.kind === 'own') return []
    if (node.kind === 'read' && node.resource !== 'state' && node.resource !== 'tradeRead') return []
    return [{ path: [...path, name], spec: node as Tool['spec'], resource: node.resource }]
  })
}

/** 模型的工具名只认 [A-Za-z0-9_-]：路径的点换成下划线（ledger.status → ledger_status）。 */
const toolName = (path: readonly string[]) => path.join('_')

const WRITE_NOTE =
  'This changes things. At the ask permission level interface changes appear as a trial the person accepts or reverts, and watchlist, alert and ledger changes wait for the person to confirm; at the allow level they take effect at once. Orders always wait for the person to confirm. The result says which happened; tell the person.'

const specOf = (name: string, { path, spec }: Tool): BuiltinToolSpec => ({
  name,
  description: `KATANA platform function ${path.join('.')} (${spec.kind === 'read' ? 'read-only' : 'write'}, resource ${spec.resource}). ${spec.kind === 'write' ? `${WRITE_NOTE} ` : ''}${spec.kind === 'read' && spec.hint ? `${spec.hint} ` : ''}Pass its positional arguments, in order, as args.`,
  inputSchema: {
    type: 'object',
    properties: { args: { type: 'array', items: {}, description: 'Positional arguments of the function, in order' } },
  },
})

/** 返回 ok:false 的写（被拒、没做成）按错误交回，模型好区分。 */
const failed = (result: unknown) =>
  typeof result === 'object' && result !== null && 'ok' in result && (result as { ok: unknown }).ok === false

export function builtinToolHost(
  api: KatanaAgentApi,
  grantOf: (key: string) => AgentGrant | undefined = () => undefined,
): BuiltinToolHost {
  const tools = new Map(collect(OPS).map((tool) => [toolName(tool.path), tool]))
  return {
    // 这个 Agent 现在被允许碰的写才列；不知道是谁（没连上服务）只给读。
    specs: (agent) => {
      const grant = agent === undefined ? undefined : grantOf(agentKey({ kind: 'builtin', name: agent }))
      return [...tools]
        .filter(
          ([, tool]) =>
            tool.spec.kind === 'read' ||
            (grant !== undefined && clampLevel(tool.resource, grant.levels[tool.resource]) !== 'deny'),
        )
        .map(([name, tool]) => specOf(name, tool))
    },
    allSpecs: () => [...tools].map(([name, tool]) => specOf(name, tool)),
    async run(caller, name, args, options) {
      const tool = tools.get(name)
      if (!tool) return { text: `unknown tool: ${name}`, isError: true }
      // 授权键 <kind>:<名字>：自带助手的名字是 <供应商>/<模型>，MCP 来的命令行 Agent 是令牌名。
      const handle = api.connect({ kind: caller.kind, name: caller.name }, options)
      try {
        let node: unknown = handle
        for (const step of tool.path) node = (node as Record<string, unknown>)[step]
        const result = await (node as (...rest: unknown[]) => unknown)(...args)
        const text = JSON.stringify(result ?? null)
        return {
          text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…[truncated]` : text,
          isError: tool.spec.kind === 'write' && failed(result),
        }
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true }
      }
    },
  }
}
