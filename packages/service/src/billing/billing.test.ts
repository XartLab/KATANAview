// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AnyTextAdapter, StreamChunk } from '@tanstack/ai'
import { describe, expect, it } from 'vite-plus/test'
import { createChatEngine, type ChatSnapshot } from '../chat/engine.ts'
import { FIXTURE_PRICE, fakeChatModel } from '../dev/fake-chat-model.ts'
import { createMeter, RECONCILE_TTL_MS, type Meter } from './meter.ts'
import { inputBound, meteredAdapter, TOOL_PROMPT_BOUND } from './metered-adapter.ts'

// AI 调用的计量与预算（#2820，决策记录 0062）服务这一侧的「数学 / 性质」验收：
// 被拒不发请求、结算幂等、重启重放后账一致、流中断只记已拿到的用量、超时对账。内核自己的性质测试在 packages/billing/upstream/tests/。
// 「功能不在就会失败」的做法写在每条前面。

const T0 = Date.parse('2026-12-11T02:00:00Z')
const clock = () => {
  let at = T0
  return { now: () => at, advance: (ms: number) => (at += ms) }
}
const PRICES = { 'fixture/fixture-1': FIXTURE_PRICE }
const meterAt = (time: ReturnType<typeof clock>, dir?: string) =>
  createMeter({ now: time.now, tzOffset: () => 480, timer: false, prices: PRICES, ...(dir ? { dir } : {}) })

const waitFor = async (engine: ReturnType<typeof createChatEngine>, id: string, done: (s: ChatSnapshot) => boolean) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const snapshot = engine.snapshot(id)!
    if (done(snapshot)) return snapshot
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到：' + JSON.stringify(engine.snapshot(id)))
}

/** 数一下真正打到「上游」的请求：夹具适配器外面再包一层计数。 */
function counted(inner = fakeChatModel({ stepMs: 1 })) {
  const calls = { count: 0 }
  const adapter = {
    ...inner.adapter,
    chatStream(options: unknown) {
      calls.count += 1
      return (inner.adapter as unknown as { chatStream: (o: unknown) => AsyncIterable<unknown> }).chatStream(options)
    },
  } as unknown as AnyTextAdapter
  return { model: { ...inner, adapter }, calls }
}

/** 一次调用：按给的事件出流（上游怎么回由测试定）。 */
function scripted(chunks: readonly object[], options: { throwAfter?: boolean } = {}): AnyTextAdapter {
  return {
    kind: 'text',
    name: 'scripted',
    model: 'fixture-1',
    '~types': {},
    async *chatStream() {
      for (const chunk of chunks) yield { timestamp: 0, model: 'fixture-1', ...chunk } as StreamChunk
      if (options.throwAfter) throw new Error('socket hang up')
    },
    structuredOutput: () => Promise.reject(new Error('no')),
  } as unknown as AnyTextAdapter
}

async function drain(adapter: AnyTextAdapter, options: object = {}) {
  const stream = adapter.chatStream({ messages: [{ role: 'user', content: 'hi' }], threadId: 't', ...options } as never)
  try {
    const iterator = stream[Symbol.asyncIterator]()
    while (!(await iterator.next()).done) {
      // 读完
    }
  } catch {
    // 上游抛错：计量在 finally 里已经处理
  }
}

const statementOf = (meter: Meter) => meter.view([]).statement

describe('被拒不发请求', () => {
  // 关掉：metered-adapter.ts 里被拒时不 throw、照常 adapter.chatStream(...)，calls.count 变 1，这条红。
  it('预算不够：上游一次都没被调，对话里出一条 billing 提示，写明哪个预算、差多少', async () => {
    const time = clock()
    const meter = meterAt(time)
    meter.setBudgets([{ caller: 'ui', period: 'day', limit: 10_000 }])
    const { model, calls } = counted()
    const engine = createChatEngine({ model, meter })
    const { id } = engine.create('hello', [])
    const done = await waitFor(engine, id, (s) => s.phase !== 'working')
    expect(calls.count).toBe(0)
    expect(done.phase).toBe('idle')
    expect(done.error).toBeNull()
    const notice = done.messages.at(-1)
    expect(notice).toMatchObject({
      role: 'notice',
      code: 'billing',
      billing: { reason: 'budget_exceeded', principal: 'ui', period: 'Day', limit: 10_000 },
    })
    const billing = (notice as { billing: { requested: number; short_by: number } }).billing
    expect(billing.short_by).toBe(billing.requested - 10_000)
    expect(statementOf(meter)).toMatchObject([
      { caller: 'ui', model: 'fixture/fixture-1', calls: 0, rejected: 1, cost: 0 },
    ])
  })

  // 关掉：prices.ts 的价目表里加一行 fixture/unpriced 的价，或 meter.begin 不查价，这条红。
  it('模型没定价：拒绝、不调上游（失败即关）；本机 Ollama 记 0 能调', async () => {
    const meter = meterAt(clock())
    const unpriced = counted({ ...fakeChatModel({ stepMs: 1 }), model: 'unpriced' })
    const engine = createChatEngine({ model: unpriced.model, meter })
    const { id } = engine.create('hello', [])
    const done = await waitFor(engine, id, (s) => s.phase !== 'working')
    expect(unpriced.calls.count).toBe(0)
    expect(done.messages.at(-1)).toMatchObject({
      role: 'notice',
      code: 'billing',
      billing: { reason: 'unknown_model' },
    })

    const local = counted({ ...fakeChatModel({ stepMs: 1 }), provider: 'ollama', model: 'qwen3' })
    const ok = createChatEngine({ model: local.model, meter })
    const run = ok.create('hello', [])
    const answered = await waitFor(ok, run.id, (s) => s.phase !== 'working')
    expect(local.calls.count).toBe(1)
    expect(answered.messages.at(-1)).toMatchObject({ role: 'assistant', receipt: { input: 10, output: 5, cost: 0 } })
  })

  it('任务运行也过计量：输入上界是发出去的字节数加工具提示，回执按实际用量算', async () => {
    const meter = meterAt(clock())
    const { model, calls } = counted()
    const engine = createChatEngine({ model, meter })
    const { id } = engine.create('hello', [
      { name: 'watchlists', description: 'read', inputSchema: { type: 'object' } },
    ])
    const done = await waitFor(engine, id, (s) => s.phase === 'idle')
    expect(calls.count).toBe(1)
    // 夹具每次报 10 入 5 出：3 µUSD/token 入、15 µUSD/token 出。
    expect(done.messages.at(-1)).toMatchObject({ role: 'assistant', receipt: { input: 10, output: 5, cost: 30 + 75 } })
    expect(
      inputBound({ systemPrompts: ['x'], messages: [{ role: 'user', content: '中' }], tools: [{ name: 'a' }] }),
    ).toBe(
      Buffer.byteLength(
        JSON.stringify({ system: ['x'], messages: [{ role: 'user', content: '中' }], tools: [{ name: 'a' }] }),
      ) + TOOL_PROMPT_BOUND,
    )
  })
})

describe('结算幂等', () => {
  // 关掉：meter.ts 的 settle 把内核交回的事件追加两遍（commit 两次），事件文件里有两条 settled，这条红。
  it('同一个调用键重复结算不重复记：账、事件文件都只有一次', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const meter = meterAt(clock(), dir)
    const begun = meter.begin({
      caller: 'ui',
      provider: 'fixture',
      model: 'fixture-1',
      inputBound: 1000,
      maxOutput: 100,
    })
    if (!begun.ok) throw new Error('should be granted')
    const usage = { promptTokens: 100, completionTokens: 10, totalTokens: 110 }
    const first = meter.settle(begun.key, usage)
    const second = meter.settle(begun.key, { promptTokens: 999, completionTokens: 999, totalTokens: 1998 })
    expect(first).toEqual({ input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: 300 + 150 })
    expect(second).toEqual(first)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, cost: 450, input: 100 }])
    const lines = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n')
    expect(lines.filter((line) => line.includes('"type":"settled"'))).toHaveLength(1)
    meter.release(begun.key)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, cost: 450 }])
  })
})

describe('重启重放后账一致', () => {
  // 关掉：meter.ts 启动时不读 events.jsonl（去掉 kernel.replay），重启后账单是空的、在途是 0，这条红。
  it('关掉再开：账单、每个预算本期的已用与在途都一样；写了一半的最后一行丢掉，之后照常追加', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const time = clock()
    const before = meterAt(time, dir)
    before.setBudgets([
      { caller: '*', period: 'month', limit: 50_000_000 },
      { caller: 'ui', period: 'day', limit: 5_000_000 },
    ])
    const a = before.begin({ caller: 'ui', provider: 'fixture', model: 'fixture-1', inputBound: 2000, maxOutput: 500 })
    const b = before.begin({
      caller: 'cli:codex',
      provider: 'fixture',
      model: 'fixture-1',
      inputBound: 3000,
      maxOutput: 100,
    })
    if (!a.ok || !b.ok) throw new Error('should be granted')
    before.settle(a.key, {
      promptTokens: 1500,
      completionTokens: 200,
      totalTokens: 1700,
      promptTokensDetails: { cachedTokens: 1000 },
    })
    expect(before.begin({ caller: 'ui', provider: 'fixture', model: 'nope', inputBound: 1, maxOutput: 1 }).ok).toBe(
      false,
    )
    const view = before.view([{ provider: 'fixture', model: 'fixture-1' }])
    before.close()
    appendFileSync(join(dir, 'events.jsonl'), '{"type":"settled","key":"')

    const after = meterAt(time, dir)
    expect(after.view([{ provider: 'fixture', model: 'fixture-1' }])).toEqual(view)
    expect(view.budgets.map((budget) => [budget.settled, budget.inFlight])).toEqual([
      [view.statement.reduce((sum, row) => sum + row.cost, 0), view.inFlight],
      [view.statement.filter((row) => row.caller === 'ui').reduce((sum, row) => sum + row.cost, 0), 0],
    ])
    expect(view.inFlight).toBeGreaterThan(0)
    after.settle(b.key, { promptTokens: 3000, completionTokens: 100, totalTokens: 3100 })
    const reopened = meterAt(time, dir)
    expect(reopened.view([]).inFlight).toBe(0)
    expect(reopened.view([]).statement).toEqual(after.view([]).statement)
  })

  it('账本中间坏了：不从空账开始，计量停用、所有调用都拒', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    writeFileSync(join(dir, 'events.jsonl'), '{"type":"released","key":"x","at":1}\n')
    const meter = meterAt(clock(), dir)
    expect(meter.view([]).available).toBe(false)
    expect(meter.begin({ caller: 'ui', provider: 'ollama', model: 'm', inputBound: 1, maxOutput: 1 })).toEqual({
      ok: false,
      denial: { reason: 'unavailable', model: 'ollama/m' },
    })
  })
})

describe('流中断只记已拿到的用量', () => {
  // 关掉：metered-adapter.ts 不认 RUN_ERROR 上带的 usage（只认 RUN_FINISHED），这次调用留在途、账单里没有 input 200 那一行，这条红。
  it('上游出错前已经报了输入用量：按它结算，不按占用', async () => {
    const meter = meterAt(clock())
    const adapter = meteredAdapter(
      scripted([
        { type: 'RUN_STARTED', runId: 'r', threadId: 't' },
        { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'half' },
        {
          type: 'RUN_ERROR',
          message: 'overloaded',
          usage: { promptTokens: 200, completionTokens: 7, totalTokens: 207 },
        },
      ]),
      { meter, caller: 'ui', provider: 'fixture', model: 'fixture-1' },
    )
    await drain(adapter)
    expect(meter.view([]).inFlight).toBe(0)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, unknown: 0, input: 200, output: 7, cost: 600 + 105 }])
  })

  // 关掉：metered-adapter.ts 的 finally 里去掉 release，这次调用留在途，inFlight 不是 0，这条红。
  it('上游明确拒绝、没有用量：释放占用，花费 0，不算一次调用', async () => {
    const meter = meterAt(clock())
    await drain(
      meteredAdapter(scripted([{ type: 'RUN_ERROR', message: '429 rate limited' }]), {
        meter,
        caller: 'ui',
        provider: 'fixture',
        model: 'fixture-1',
      }),
    )
    await drain(
      meteredAdapter(scripted([{ type: 'RUN_STARTED', runId: 'r', threadId: 't' }], { throwAfter: true }), {
        meter,
        caller: 'ui',
        provider: 'fixture',
        model: 'fixture-1',
      }),
    )
    expect(meter.view([]).inFlight).toBe(0)
    expect(statementOf(meter)).toEqual([])
  })
})

describe('超时对账', () => {
  // 关掉：meter.ts 的 reconcile 不调 kernel.reconcile，31 分钟后仍在途、账单里没有 unknown，这条红。
  it('被人停下又没拿到用量的调用：30 分钟内留在途，过了按占用记成已花费（unknown），晚到的结算不改账', async () => {
    const time = clock()
    const meter = meterAt(time)
    const controller = new AbortController()
    const adapter = meteredAdapter(
      scripted([
        { type: 'RUN_STARTED', runId: 'r', threadId: 't' },
        { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'x' },
      ]),
      { meter, caller: 'ui', provider: 'fixture', model: 'fixture-1' },
    )
    const stream = adapter.chatStream({ messages: [], threadId: 't', request: { signal: controller.signal } } as never)
    const iterator = stream[Symbol.asyncIterator]()
    await iterator.next()
    controller.abort()
    await iterator.return?.()
    const reserved = meter.view([]).inFlight
    expect(reserved).toBeGreaterThan(0)
    time.advance(RECONCILE_TTL_MS)
    meter.reconcile()
    expect(meter.view([]).inFlight).toBe(reserved)
    time.advance(1)
    meter.reconcile()
    expect(meter.view([]).inFlight).toBe(0)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, unknown: 1, cost: reserved }])

    const late = meter.begin({ caller: 'ui', provider: 'fixture', model: 'fixture-1', inputBound: 10, maxOutput: 10 })
    if (!late.ok) throw new Error('should be granted')
    time.advance(RECONCILE_TTL_MS + 1)
    meter.reconcile()
    const settledLate = meter.settle(late.key, { promptTokens: 1, completionTokens: 1, totalTokens: 2 })
    expect(settledLate).toBeNull()
    expect(statementOf(meter).reduce((sum, row) => sum + row.unknown, 0)).toBe(2)
  })
})
