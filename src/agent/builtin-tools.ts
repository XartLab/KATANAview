// SPDX-License-Identifier: AGPL-3.0-only
import { agentKey, clampLevel, type AgentGrant, type Resource } from '../connections/agent/agent-permissions'
import type { BuiltinToolHost, BuiltinToolSpec, ToolCaller } from '../connections/agent/builtin-chat'
import { OPS, type Spec, type SpecTree } from './ops'
import { toolResultText } from '@katanaview/market/agent-datasets'
import { CHAT_REPLY_TOOL } from '@katanaview/market/wire/mcp-chat'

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
  description: `KATANA platform function ${path.join('.')} (${spec.kind === 'read' ? 'read-only' : 'write'}, resource ${spec.resource}). ${spec.kind === 'write' ? `${WRITE_NOTE} ` : ''}${spec.hint ? `${spec.hint} ` : ''}Pass its positional arguments, in order, as args.`,
  inputSchema: {
    type: 'object',
    properties: { args: { type: 'array', items: {}, description: 'Positional arguments of the function, in order' } },
  },
})

/**
 * MCP 工具契约（#3049，对齐 TSP O05「机器可读契约」）：`tools/list` 回的那张表（页面的 allSpecs 和服务的信箱回信），
 * 加上每个工具是读还是写。由 src/agent/mcp-contract.test.ts 生成并守住仓库里的 docs/architecture/mcp-tools.contract.json，
 * 工具改了没重新生成（pnpm contract:mcp）就红。
 * 读写标记用 MCP 规范的工具注解 readOnlyHint（规范 2025-06-18 的 ToolAnnotations；组织方式参照 QuantDinger mcp_server 的
 * tool_contract.py 按写工具表给 readOnlyHint，Apache-2.0，3a8289f，2026-12-24 读，只看思路没搬代码）；katana 一栏是我们自己的：
 * 平台函数的路径、读 / 写、0018 的哪项资源（写的权限按它在「连接 › Agent」里设）。
 */
export function mcpToolContract() {
  return {
    format: 'katana-mcp-tools',
    version: 1,
    endpoint: 'POST /mcp (MCP Streamable HTTP, JSON-RPC 2.0); see docs/architecture/local-service.md',
    tools: [
      ...collect(OPS).map((tool) => {
        const { name, description, inputSchema } = specOf(toolName(tool.path), tool)
        return {
          name,
          description,
          inputSchema,
          annotations: { readOnlyHint: tool.spec.kind === 'read' },
          katana: { function: tool.path.join('.'), access: tool.spec.kind, resource: tool.resource },
        }
      }),
      {
        ...CHAT_REPLY_TOOL,
        katana: { function: 'chat.reply', access: 'write', resource: 'mailbox' },
      },
    ],
  }
}

/** 返回 ok:false 的写（被拒、没做成）按错误交回，模型好区分。 */
const failed = (result: unknown) =>
  typeof result === 'object' && result !== null && 'ok' in result && (result as { ok: unknown }).ok === false

type AgentConnector = {
  connect: (identity: ToolCaller, options?: { unattended?: boolean }) => unknown
}

export function builtinToolHost(
  api: AgentConnector,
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
        return {
          // 写成字、超了上限就截：同本机服务直接执行数据集工具时的那一份（决策记录 0064）。
          text: toolResultText(result),
          isError: tool.spec.kind === 'write' && failed(result),
        }
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true }
      }
    },
  }
}
