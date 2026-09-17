import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { l0StateSchema, type L0State } from './l0-schema'
import { createMemoryWorkspaceStatePort } from './workspace-state-port'
import { defineVerb, VERB_REGISTRY, type VerbContext } from './verb-registry'
import { extractMcpShape, toMcpContent, wrapToolExecute } from './mcp-export'

const workspace = {
  id: 'ws-1',
  name: 'Primary',
  templateId: 'review',
  panelInstances: [],
  containers: [],
  groupQuotes: {
    A: { code: 'AAPL', venue: 'NASDAQ' },
    B: { code: 'BTC-USDT', venue: 'BINANCE' },
    C: { code: '600519.SS', venue: 'SSE' },
    D: { code: '830799.BJ', venue: 'BSE' },
  },
}
const initial: L0State = {
  schemaVersion: 1,
  capturedAt: 1,
  activeWorkspaceId: 'ws-1',
  workspaces: [workspace, { ...workspace, id: 'ws-2', name: 'Secondary' }],
  feedConnection: { mode: 'FIXTURE PLAYBACK', quality: 'FIXTURE', replay: false },
  tradingLock: { locked: true },
}

function context(): VerbContext {
  return { state: createMemoryWorkspaceStatePort(initial), sessionId: 'server-session', toolCallId: 'test-call' }
}

function verb(id: string) {
  const entry = VERB_REGISTRY.find((entry) => entry.id === id)
  if (!entry) throw new Error(`Missing verb: ${id}`)
  return entry
}

describe('只读 L1 注册表', () => {
  it('每个已注册 id 都是 L1 动词表的一行，且没有重复', () => {
    const markdown = readFileSync(new URL('../../docs/agent-first/L1-verbs.md', import.meta.url), 'utf8')
    const documented = [...markdown.matchAll(/^\| `([a-z]+\.[a-zA-Z]+)` \|/gm)].map((match) => match[1])
    expect(new Set(VERB_REGISTRY.map((entry) => entry.id)).size).toBe(VERB_REGISTRY.length)
    for (const entry of VERB_REGISTRY) expect(documented).toContain(entry.id)
  })

  it('本单仅暴露 read/mutate，严格排除 trading 与身份自报', () => {
    expect(VERB_REGISTRY.filter((entry) => entry.risk === 'trading')).toEqual([])
    expect(VERB_REGISTRY.every((entry) => ['read', 'mutate'].includes(entry.risk) && !entry.humanOnly)).toBe(true)
    for (const entry of VERB_REGISTRY) {
      expect(entry.input).toBeInstanceOf(z.ZodObject)
      const schema = extractMcpShape(entry)
      expect(z.toJSONSchema(schema).additionalProperties).toBe(false)
      expect(schema.safeParse({ sessionId: 'spoofed' }).success).toBe(false)
    }
  })

  it('list 返回全部工作区摘要，不暴露面板和设置', async () => {
    expect(await verb('workspace.list').handler({}, context())).toEqual([
      { id: 'ws-1', name: 'Primary', templateId: 'review' },
      { id: 'ws-2', name: 'Secondary', templateId: 'review' },
    ])
  })

  it('snapshot 默认读当前工作区，返回可校验 L0 且不改变真源', async () => {
    const ctx = context()
    const result = l0StateSchema.parse(await verb('state.snapshot').handler({}, ctx))
    expect(result).toEqual({ ...initial, workspaces: [workspace] })
    expect(ctx.state.snapshot()).toEqual(initial)
    expect(ctx.state.revision()).toBe(0)
  })

  it('显式工作区读口保留权威活动工作区，不偷偷切换工作区', async () => {
    const ctx = context()
    const expected = { ...initial, workspaces: [initial.workspaces[1]] }
    expect(await verb('state.snapshot').handler({ workspaceId: 'ws-2' }, ctx)).toEqual(expected)
    expect(await verb('workspace.get').handler({ workspaceId: 'ws-2' }, ctx)).toEqual(expected)
    expect(ctx.state.snapshot()).toEqual(initial)
    expect(ctx.state.revision()).toBe(0)
  })

  it('不存在的工作区被拒绝，不回退到当前工作区', async () => {
    await expect(verb('workspace.get').handler({ workspaceId: 'missing' }, context())).rejects.toThrow('Workspace not found')
    await expect(verb('state.snapshot').handler({ workspaceId: 'missing' }, context())).rejects.toThrow('Workspace not found')
  })

  it('参数不能自报身份，get 必须给工作区 id', async () => {
    await expect(verb('state.snapshot').handler({ sessionId: 'spoofed' }, context())).rejects.toBeInstanceOf(z.ZodError)
    await expect(verb('workspace.get').handler({}, context())).rejects.toBeInstanceOf(z.ZodError)
  })

  it('重复调用读取端口最新状态而不是注册时快照', async () => {
    const ctx = context()
    await verb('state.snapshot').handler({}, ctx)
    const next = { ...initial, activeWorkspaceId: 'ws-2', capturedAt: 2 }
    ctx.state.replace(next)
    expect(await verb('state.snapshot').handler({}, ctx)).toEqual({ ...next, workspaces: [initial.workspaces[1]] })
  })

  it('defineVerb 拒绝不符合输出 schema 的 handler 结果', async () => {
    const invalid = defineVerb({
      id: 'test.invalid', description: '输出契约测试', risk: 'read',
      input: z.strictObject({}), output: z.object({ count: z.number().positive() }),
      handler: () => ({ count: -1 }),
    })
    await expect(invalid.handler({}, context())).rejects.toBeInstanceOf(z.ZodError)
  })
})

describe('OpenAlice 投影适配的边界', () => {
  it('数字 coercion 保留数值约束、optional 与对象 refinement', () => {
    const input = z.strictObject({ count: z.number().int().positive(), cap: z.number().int().optional() })
      .refine(({ count, cap }) => cap === undefined || count <= cap)
    const schema = extractMcpShape({ input })
    expect(schema.parse({ count: '2', cap: '3' })).toEqual({ count: 2, cap: 3 })
    expect(schema.parse({ count: '2' })).toEqual({ count: 2 })
    for (const invalid of [{ count: '-1' }, { count: '1.5' }, { count: '3', cap: '2' }, { count: '1', cap: '1.5' }, { count: '1', sessionId: 'spoofed' }]) {
      expect(schema.safeParse(invalid).success).toBe(false)
    }
  })

  it('多模态结果保留原生图片与 details，普通结果使用 JSON 文本', () => {
    expect(toMcpContent({ content: [{ type: 'image', data: 'abc', mimeType: 'image/png' }, { type: 'text', text: 'caption' }], details: { source: 'fixture' } }))
      .toEqual([{ type: 'image', data: 'abc', mimeType: 'image/png' }, { type: 'text', text: 'caption' }, { type: 'text', text: '{"source":"fixture"}' }])
    expect(toMcpContent({ count: 2 })).toEqual([{ type: 'text', text: '{"count":2}' }])
  })

  it('身份与独立调用 id 由服务上下文注入，人独占动词不可执行', async () => {
    const identity = defineVerb({
      id: 'test.identity', description: '身份边界', risk: 'read', input: z.strictObject({}),
      output: z.object({ sessionId: z.string(), toolCallId: z.uuid() }),
      handler: (_, context) => ({ sessionId: context.sessionId, toolCallId: context.toolCallId }),
    })
    const execute = wrapToolExecute(identity, { state: context().state, sessionId: 'trusted-server' })
    const first = await execute({})
    const second = await execute({})
    const a = identity.output.parse(first.structuredContent)
    const b = identity.output.parse(second.structuredContent)
    expect(a.sessionId).toBe('trusted-server')
    expect(a.toolCallId).not.toBe(b.toolCallId)
    const human = wrapToolExecute({ ...identity, humanOnly: true }, { state: context().state, sessionId: 'trusted-server' })
    expect(await human({})).toMatchObject({ isError: true })
  })
})
