// SPDX-License-Identifier: AGPL-3.0-only
// MCP 的工具说明（#451，决策记录 0060 第 2 节）：工具表在页面里（src/agent/builtin-tools.ts，服务不引应用的代码），
// 页面连上服务后用 PUT /mcp/tools 把当前的说明交过来，这里存起来：tools/list 回它，下次启动页面没开时也能回。
// 有数据目录就存 mcp-tools.json（原子写），没有只在内存里。

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** MCP 工具名的字符（规范 2025-06-18 建议 1 到 128 个 [A-Za-z0-9_.-]）；这里与页面生成的名字一致，只收 [A-Za-z0-9_-]。 */
const TOOL_NAME = /^[A-Za-z0-9_-]{1,128}$/
/** 最多几个：现在表里约 40 个（0060 后果一节），留出一倍多的余量（起步值，待定，#2300，没有实测）。 */
export const MAX_TOOLS = 100

export type ToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 收一份工具说明：形状不对回 null（页面是同一个应用，不对就是版本不一致，让它看到 400）。 */
export function parseTools(value: unknown): ToolSpec[] | null {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) return null
  const seen = new Set<string>()
  const out: ToolSpec[] = []
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.name !== 'string' ||
      !TOOL_NAME.test(item.name) ||
      seen.has(item.name) ||
      typeof item.description !== 'string' ||
      !isRecord(item.inputSchema)
    )
      return null
    seen.add(item.name)
    out.push({ name: item.name, description: item.description, inputSchema: item.inputSchema })
  }
  return out
}

export type ToolsStore = {
  /** 交过的说明；从没交过是 null。 */
  get(): ToolSpec[] | null
  set(tools: ToolSpec[]): void
}

export function createToolsStore({ path }: { path?: string } = {}): ToolsStore {
  let tools: ToolSpec[] | null = null
  if (path && existsSync(path)) {
    try {
      tools = parseTools((JSON.parse(readFileSync(path, 'utf8')) as { tools?: unknown }).tools)
    } catch {
      // 读不出来：当作从没交过
    }
  }
  return {
    get: () => tools,
    set(next) {
      tools = next
      if (!path) return
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: 1, tools }, null, 2), 'utf8')
      renameSync(tmp, path)
    },
  }
}
