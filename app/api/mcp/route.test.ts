import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { l0StateSchema, type L0State } from '@/lib/agent-first/l0-schema'
import * as workspaceState from '@/lib/agent-first/workspace-state-port'
import { VERB_REGISTRY } from '@/lib/agent-first/verb-registry'
import { POST } from './route'

const workspace = {
  id: 'ws-1', name: 'Primary', panelInstances: [], containers: [],
  groupQuotes: {
    A: { code: 'AAPL', venue: 'NASDAQ' },
    B: { code: 'BTC-USDT', venue: 'BINANCE' },
    C: { code: '600519.SS', venue: 'SSE' },
    D: { code: '830799.BJ', venue: 'BSE' },
  },
}
const initial: L0State = {
  schemaVersion: 1, capturedAt: 1, activeWorkspaceId: 'ws-1',
  workspaces: [workspace, { ...workspace, id: 'ws-2', name: 'Secondary' }],
  feedConnection: { mode: 'FIXTURE PLAYBACK', quality: 'FIXTURE', replay: false },
  tradingLock: { locked: true },
}
let state = workspaceState.createMemoryWorkspaceStatePort(initial)

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  })
}

async function rpc(method: string, params?: unknown, headers?: Record<string, string>) {
  const response = await POST(request({ jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }, headers))
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('application/json')
  return response.json()
}

beforeEach(() => {
  state = workspaceState.createMemoryWorkspaceStatePort(initial)
  vi.spyOn(workspaceState, 'getWorkspaceStatePort').mockReturnValue(state)
})

afterEach(() => vi.restoreAllMocks())

describe('MCP Streamable HTTP 只读控制面', () => {
  it('完成标准 initialize 握手，且不创建传输会话', async () => {
    const response = await POST(request({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'w3-a', version: '1.0.0' } },
    }))
    expect(response.status).toBe(200)
    expect(response.headers.has('mcp-session-id')).toBe(false)
    expect(await response.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: { capabilities: { tools: {} } } })
    const notification = await POST(request({ jsonrpc: '2.0', method: 'notifications/initialized' }))
    expect(notification.status).toBe(202)
  })

  it('tools/list 名字集合等于注册表，仅发布 read/mutate，零 trading', async () => {
    const { result } = await rpc('tools/list')
    expect(result.tools.map((tool: { name: string }) => tool.name).sort())
      .toEqual(VERB_REGISTRY.map((verb) => verb.id).sort())
    expect(VERB_REGISTRY.filter((verb) => verb.risk === 'trading')).toEqual([])
    for (const tool of result.tools) {
      const verb = VERB_REGISTRY.find((entry) => entry.id === tool.name)!
      expect(['read', 'mutate']).toContain(verb.risk)
      expect(tool.inputSchema.additionalProperties).toBe(false)
      expect(tool.annotations.readOnlyHint).toBe(verb.risk === 'read')
    }
  })

  it('state.snapshot 返回有效 L0 对象，读取更新而不修改状态', async () => {
    const first = await rpc('tools/call', { name: 'state.snapshot', arguments: {} })
    expect(first.result.isError).not.toBe(true)
    expect(l0StateSchema.parse(first.result.structuredContent)).toEqual({ ...initial, workspaces: [workspace] })
    expect(JSON.parse(first.result.content[0].text)).toEqual(first.result.structuredContent)
    state.replace({ ...initial, capturedAt: 2, activeWorkspaceId: 'ws-2' })
    const second = await rpc('tools/call', { name: 'state.snapshot', arguments: {} })
    expect(second.result.structuredContent).toEqual({ ...initial, capturedAt: 2, activeWorkspaceId: 'ws-2', workspaces: [initial.workspaces[1]] })
    expect(state.revision()).toBe(1)
  })

  it('工作区列表与指定工作区读取可通过 MCP 调用', async () => {
    const list = await rpc('tools/call', { name: 'workspace.list', arguments: {} })
    // MCP 2025 将非对象输出包装为 { result }；SDK 负责协议版本投影。
    expect(list.result.structuredContent.result).toEqual([{ id: 'ws-1', name: 'Primary' }, { id: 'ws-2', name: 'Secondary' }])
    const get = await rpc('tools/call', { name: 'workspace.get', arguments: { workspaceId: 'ws-2' } })
    expect(l0StateSchema.parse(get.result.structuredContent)).toEqual({ ...initial, workspaces: [initial.workspaces[1]] })
    expect(state.snapshot()).toEqual(initial)
    expect(state.revision()).toBe(0)
  })

  it('不存在的 tool 返回 SDK 标准错误，不伪装为空快照', async () => {
    const reply = await rpc('tools/call', { name: 'does.notExist', arguments: {} })
    expect(reply).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32602 } })
    expect(reply.result).toBeUndefined()
  })

  it('不存在的工作区和未初始化状态返回工具错误', async () => {
    const missing = await rpc('tools/call', { name: 'workspace.get', arguments: { workspaceId: 'missing' } })
    expect(missing.result.isError).toBe(true)
    vi.mocked(workspaceState.getWorkspaceStatePort).mockReturnValue(workspaceState.createMemoryWorkspaceStatePort())
    const empty = await rpc('tools/call', { name: 'state.snapshot', arguments: {} })
    expect(empty.result.isError).toBe(true)
    expect(empty.result.structuredContent).toBeUndefined()
  })

  it('拒绝参数自报 sessionId，不通过投影丢弃 strict 约束', async () => {
    const reply = await rpc('tools/call', { name: 'state.snapshot', arguments: { sessionId: 'spoofed' } })
    expect(reply.result.isError).toBe(true)
    expect(reply.result.structuredContent).toBeUndefined()
  })

  it('拒绝跨源浏览器请求，同源请求可读', async () => {
    const denied = await POST(request({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { origin: 'https://evil.example' }))
    expect(denied.status).toBe(403)
    const allowed = await rpc('tools/list', undefined, { origin: 'http://localhost' })
    expect(allowed.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(VERB_REGISTRY.map((verb) => verb.id).sort())
  })

  it('无效 JSON 与缺少 Accept 由官方 transport 拒绝', async () => {
    const malformed = await POST(new Request('http://localhost/api/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{',
    }))
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32700 } })
    expect((await POST(request({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json' }))).status).toBe(406)
  })

  it('tools/list 暴露 A/B/C 全部十六个 id，加 state.snapshot 与 evidence.capture 共十八个', async () => {
    const { result } = await rpc('tools/list')
    const names = result.tools.map((tool: { name: string }) => tool.name).sort()
    expect(names).toEqual([
      'evidence.capture',
      'group.get', 'group.setSymbol',
      'panel.activate', 'panel.close', 'panel.configure', 'panel.move', 'panel.open', 'panel.pinSymbol', 'panel.setGroup', 'panel.split',
      'state.snapshot',
      'workspace.applyTemplate', 'workspace.close', 'workspace.create', 'workspace.get', 'workspace.list', 'workspace.switch',
    ])
    expect(names.some((name: string) => name.startsWith('trading.') || name.startsWith('order.') || name.startsWith('replay.'))).toBe(false)
    console.info('tools/list (' + names.length + '): ' + names.join(', '))
  })

  it('MCP 写入返回 revision/diff，后续读取得到权威快照', async () => {
    const reply = await rpc('tools/call', { name: 'workspace.switch', arguments: { workspaceId: 'ws-2' } })
    expect(reply.result.isError).not.toBe(true)
    expect(reply.result.structuredContent).toEqual({ revision: 1, diff: { activeWorkspaceId: 'ws-2' } })
    const snapshot = await rpc('tools/call', { name: 'state.snapshot', arguments: {} })
    expect(snapshot.result.structuredContent).toEqual({ ...initial, activeWorkspaceId: 'ws-2', workspaces: [initial.workspaces[1]] })
  })

  it('前置失败返回 HTTP 200 的标准工具错误，不触碰状态', async () => {
    const reply = await rpc('tools/call', { name: 'workspace.create', arguments: { name: ' ' } })
    expect(reply.result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Precondition failed: workspace.create: Name must not be empty' }] })
    expect(reply.error).toBeUndefined()
    expect(state.snapshot()).toEqual(initial)
    expect(state.revision()).toBe(0)
  })

  it('CAS 竞争失败通过 MCP 返回工具错误而不是 500，获胜状态保留', async () => {
    const captured = state.snapshot()
    const expectedRevision = state.revision()
    const staleReader: workspaceState.WorkspaceStatePort = {
      snapshot: () => captured, revision: () => expectedRevision, replace: state.replace,
    }
    const winner = { ...initial, activeWorkspaceId: 'ws-2' }
    state.replace(winner, expectedRevision)
    vi.mocked(workspaceState.getWorkspaceStatePort).mockReturnValue(staleReader)
    const reply = await rpc('tools/call', { name: 'workspace.switch', arguments: { workspaceId: 'ws-1' } })
    expect(reply.result).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('revision conflict') }] })
    expect(reply.error).toBeUndefined()
    expect(state.snapshot()).toEqual(winner)
    expect(state.revision()).toBe(1)
  })
})
