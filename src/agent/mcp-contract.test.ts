// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { builtinToolHost, mcpToolContract } from './builtin-tools'
import type { KatanaAgentApi } from './bridge'

// MCP 工具契约的快照（#3049，对齐 TSP O05）：来源是平台函数表（页面用 PUT /mcp/tools 交给服务，#2301）与信箱的回信定义，
// 所以契约从这里生成，不从服务存下的 mcp-tools.json 读。改了工具（加删、改名、改参数或说明、读写换了）而没重新生成，这里红。

const CONTRACT = '../../docs/architecture/mcp-tools.contract.json'
const HOW =
  '工具表变了，MCP 契约没跟上：运行 pnpm contract:mcp 重新生成 docs/architecture/mcp-tools.contract.json，连同工具的改动一起提交'

describe('MCP 工具契约', () => {
  it('仓库里的契约文件与工具表生成的一致', async () => {
    await expect(`${JSON.stringify(mcpToolContract(), null, 2)}\n`, HOW).toMatchFileSnapshot(CONTRACT)
  })

  it('回信指向会话而非一次性问题；自带助手不能替外部客户端回信', () => {
    const reply = mcpToolContract().tools.find((item) => item.name === 'chat_reply')
    expect(reply).toMatchObject({
      inputSchema: { type: 'object', required: ['sessionId', 'message'], additionalProperties: false },
      annotations: { readOnlyHint: false },
    })
    expect(
      builtinToolHost({} as KatanaAgentApi)
        .allSpecs()
        .some((item) => item.name === 'chat_reply'),
    ).toBe(false)
  })

  it('平台工具与页面交给服务的那张表一一对应；读写标记与平台函数的种类一致', () => {
    const published = builtinToolHost({} as KatanaAgentApi).allSpecs()
    const contract = mcpToolContract()
    expect(
      contract.tools
        .filter((tool) => tool.name !== 'chat_reply')
        .map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    ).toEqual(published)
    for (const tool of contract.tools) {
      expect(tool.annotations.readOnlyHint).toBe(tool.katana.access === 'read')
      expect(tool.description).toContain(tool.katana.access === 'read' ? '(read-only' : '(write')
    }
    // 读写都有：不是一张全读或全写的表
    expect(new Set(contract.tools.map((tool) => tool.katana.access))).toEqual(new Set(['read', 'write']))
  })
})
