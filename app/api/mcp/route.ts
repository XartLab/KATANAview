// Vendored from OpenAlice src/server/mcp.ts @ b7bf7697132d863ef9be327fcb65dbb98031b511（AGPL-3.0，D-014）
// 保留每请求 server 与可信上下文；catalog 注册委托给 lib/agent-first/mcp-export。
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { createMcpServer } from '@/lib/agent-first/mcp-export'
import { getWorkspaceStatePort } from '@/lib/agent-first/workspace-state-port'

export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== URL.parse(request.url)?.origin) {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Forbidden origin' } }, { status: 403 })
  }

  // L3 接入点：这是服务端身份，不是 MCP session header 或 tool arguments。
  const mcp = createMcpServer({
    state: getWorkspaceStatePort(),
    sessionId: 'katana-local-session',
  })

  // 本单只有请求/响应读口；无传输会话、无 SSE 订阅或自定义 HTTP 桥。
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  try {
    await mcp.connect(transport)
    return await transport.handleRequest(request)
  } finally {
    await mcp.close()
  }
}
