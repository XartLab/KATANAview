// SPDX-License-Identifier: AGPL-3.0-only
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { CONTEXT_OVERFLOW_CODE, type AnyTextAdapter, type StreamChunk } from '@tanstack/ai'
import { describe, expect, it } from 'vite-plus/test'
import { createChatEngine, type ChatSnapshot } from '../chat/engine.ts'
import { FIXTURE_PRICE, fakeChatModel } from '../dev/fake-chat-model.ts'
import { createMeter, DEFAULT_CHAT_MAX_OUTPUT, isCaller, RECONCILE_TTL_MS, type Meter } from './meter.ts'
import { inputBound, meteredAdapter, TOOL_PROMPT_BOUND, type ChatWire } from './metered-adapter.ts'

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

  // 关掉：meter.ts 的 begin 里没价就一律拒（回到原来的失败即关），第一条（没有预算管到时放行）红；
  // 关掉「有预算管到才拒」（plan_begin 不看预算）则第二条红。
  it('模型没定价：没有预算管到就放行、记 token、回执费用是 null（未定价）；有预算管到才拒、不调上游', async () => {
    const meter = meterAt(clock())
    const open = counted({ ...fakeChatModel({ stepMs: 1 }), model: 'unpriced' })
    const engine = createChatEngine({ model: open.model, meter })
    const first = engine.create('hello', [])
    const answered = await waitFor(engine, first.id, (s) => s.phase !== 'working')
    expect(open.calls.count).toBe(1)
    expect(answered.messages.at(-1)).toMatchObject({ role: 'assistant', receipt: { input: 10, output: 5, cost: null } })
    expect(statementOf(meter)).toMatchObject([{ model: 'fixture/unpriced', calls: 1, unpriced: 1, input: 10, cost: 0 }])

    meter.setBudgets([{ caller: '*', period: 'day', limit: 5_000_000 }])
    const governed = counted({ ...fakeChatModel({ stepMs: 1 }), model: 'unpriced' })
    const second = createChatEngine({ model: governed.model, meter })
    const run = second.create('hello', [])
    const done = await waitFor(second, run.id, (s) => s.phase !== 'working')
    expect(governed.calls.count).toBe(0)
    expect(done.messages.at(-1)).toMatchObject({
      role: 'notice',
      code: 'billing',
      billing: { reason: 'unknown_model' },
    })
  })

  it('本机 Ollama 记 0：有预算时也能调', async () => {
    const meter = meterAt(clock())
    meter.setBudgets([{ caller: '*', period: 'day', limit: 10 }])
    const local = counted({ ...fakeChatModel({ stepMs: 1 }), provider: 'ollama', model: 'qwen3' })
    const ok = createChatEngine({ model: local.model, meter })
    const run = ok.create('hello', [])
    const answered = await waitFor(ok, run.id, (s) => s.phase !== 'working')
    expect(local.calls.count).toBe(1)
    expect(answered.messages.at(-1)).toMatchObject({ role: 'assistant', receipt: { input: 10, output: 5, cost: 0 } })
  })

  // 关掉：runs.ts 把调用方写回 'ui'，ui 的小预算把 task 也拦住，这条红。
  it('任务是独立的调用方：对话的预算花光了，任务不受影响，反过来也一样', () => {
    const meter = meterAt(clock())
    meter.setBudgets([
      { caller: 'ui', period: 'day', limit: 1 },
      { caller: 'task', period: 'day', limit: 100_000_000 },
    ])
    const ask = (caller: string) =>
      meter.begin({ caller, provider: 'fixture', model: 'fixture-1', inputBound: 1000, maxOutput: 100 }).ok
    expect([ask('ui'), ask('task')]).toEqual([false, true])
    expect(isCaller('task')).toBe(true)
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
    expect(lines[0]).toBe('{"type":"ledger","version":1}')
    meter.release(begun.key)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, cost: 450 }])
  })
})

describe('设置写不进磁盘', () => {
  // 关掉：meter.ts 先换内存里的设置再写盘（Codex 审 #2824 之前的写法），写失败后新预算照样生效，这条红。
  it('写失败时抛出，内存与磁盘都还是旧的：旧预算照拦，三种设置都一样', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const meter = meterAt(clock(), dir)
    meter.setBudgets([{ caller: '*', period: 'day', limit: 0 }])
    meter.setChatMaxOutput(1234)
    const saved = readFileSync(join(dir, 'settings.json'), 'utf8')
    const before = meter.settings()
    mkdirSync(join(dir, 'settings.json.tmp')) // 临时文件的位置是个目录：writeFileSync 报 EISDIR
    expect(() => meter.setBudgets([])).toThrow()
    expect(() => meter.setChatMaxOutput(99)).toThrow()
    expect(() => meter.setPrice('fixture/fixture-1', null)).toThrow()
    expect(meter.settings()).toEqual(before)
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe(saved)
    const begun = meter.begin({ caller: 'ui', provider: 'fixture', model: 'fixture-1', inputBound: 10, maxOutput: 10 })
    expect(begun.ok).toBe(false)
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
    const settledStatement = after.view([]).statement
    after.close()
    const reopened = meterAt(time, dir)
    expect(reopened.view([]).inFlight).toBe(0)
    expect(reopened.view([]).statement).toEqual(settledStatement)
  })
})

const FIXTURE = { meter: undefined as never, caller: 'ui', provider: 'fixture', model: 'fixture-1' }
const metered = (adapter: AnyTextAdapter, meter: Meter, cap = 4096, wire: ChatWire = 'fixture') =>
  meteredAdapter(adapter, { ...FIXTURE, meter, maxOutput: () => cap, wire })

const USAGE = { promptTokens: 200, completionTokens: 70, totalTokens: 270 }
const START_ONLY = { promptTokens: 200, completionTokens: 1, totalTokens: 201 }
const started = { type: 'RUN_STARTED', runId: 'r', threadId: 't' }
const text = { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'half' }

type Outcome = 'settled' | 'released' | 'abandoned'
// 每种收尾：上游怎么走完、账应当怎么记。性质：不管怎么收尾，流关掉之后在途都是 0（不再挂着等对账）；
// 没内容就报错 → 不留痕；有最终用量 → 按用量结算；其余 → 按占用全额记 unknown。
const ENDINGS: { name: string; chunks: object[]; throwAfter?: boolean; abort?: boolean; outcome: Outcome }[] = [
  { name: '正常走完，带最终用量', chunks: [started, text, { type: 'RUN_FINISHED', usage: USAGE }], outcome: 'settled' },
  {
    name: '被截断（code max_tokens）带最终用量',
    chunks: [started, text, { type: 'RUN_ERROR', code: 'max_tokens', message: 'cut', usage: USAGE }],
    outcome: 'settled',
  },
  {
    name: '上下文溢出（code context_overflow）带最终用量',
    chunks: [started, text, { type: 'RUN_ERROR', code: CONTEXT_OVERFLOW_CODE, message: 'full', usage: USAGE }],
    outcome: 'settled',
  },
  {
    name: '一点内容都没流出就报错（RUN_ERROR）',
    chunks: [started, { type: 'RUN_ERROR', message: '429' }],
    outcome: 'released',
  },
  { name: '一点内容都没流出就抛错', chunks: [started], throwAfter: true, outcome: 'released' },
  {
    name: '没内容、RUN_ERROR 带着 message_start 的用量也不结算',
    chunks: [started, { type: 'RUN_ERROR', message: 'overloaded', usage: START_ONLY }],
    outcome: 'released',
  },
  {
    name: '流出内容后 RUN_ERROR（带的只是 message_start 那份用量）',
    chunks: [started, text, { type: 'RUN_ERROR', message: 'overloaded', usage: START_ONLY }],
    outcome: 'abandoned',
  },
  { name: '流出内容后抛错、没带用量', chunks: [started, text], throwAfter: true, outcome: 'abandoned' },
  {
    name: '只流出了工具调用就断了',
    chunks: [started, { type: 'TOOL_CALL_START', toolCallId: 'c', toolName: 'x' }],
    throwAfter: true,
    outcome: 'abandoned',
  },
  { name: '用户点停止', chunks: [started, text], abort: true, outcome: 'abandoned' },
  { name: '用户在内容出来之前点停止', chunks: [started], abort: true, outcome: 'abandoned' },
  { name: '流正常结束却没给用量', chunks: [started, text, { type: 'RUN_FINISHED' }], outcome: 'abandoned' },
  {
    name: '用量认不出',
    chunks: [started, text, { type: 'RUN_FINISHED', usage: { promptTokens: 1, prompt_tokens: 2 } }],
    outcome: 'abandoned',
  },
]

describe('流怎么收尾，账就怎么记', () => {
  // 关掉：metered-adapter.ts 的 finally 回到原来的写法（出过内容再报错也 release、任何 RUN_ERROR 的 usage 都当最终用量、停下的留在途），
  // 「流出内容后」「用户点停止」「message_start 的用量」那几行红。
  it.each(ENDINGS)('$name', async ({ chunks, throwAfter, abort, outcome }) => {
    const meter = meterAt(clock())
    const controller = new AbortController()
    const adapter = metered(scripted(chunks, throwAfter ? { throwAfter } : {}), meter)
    const stream = adapter.chatStream({
      messages: [{ role: 'user', content: 'hi' }],
      threadId: 't',
      request: { signal: controller.signal },
    } as never)
    const iterator = stream[Symbol.asyncIterator]()
    try {
      let step = await iterator.next()
      while (!step.done) {
        if (abort && (step.value as { type: string }).type !== 'RUN_STARTED') break
        if (abort && chunks.length === 1) break
        step = await iterator.next()
      }
      if (abort) {
        controller.abort()
        await iterator.return?.(undefined)
      }
    } catch {
      // 上游抛错
    }
    expect(meter.view([]).inFlight).toBe(0)
    const rows = statementOf(meter)
    if (outcome === 'released') expect(rows).toEqual([])
    if (outcome === 'settled')
      expect(rows).toMatchObject([{ calls: 1, unknown: 0, input: 200, output: 70, cost: 600 + 1050 }])
    if (outcome === 'abandoned') {
      const [row] = rows
      expect(row).toMatchObject({ calls: 1, unknown: 1, input: 0, output: 0 })
      expect(row!.cost).toBeGreaterThan(1650)
    }
  })

  it('停下的调用按占用全额记账，数目与同样输入输出上限的占用一致', async () => {
    const meter = meterAt(clock())
    const options = { messages: [{ role: 'user', content: 'hi' }], threadId: 't' }
    await drain(metered(scripted([started, text], { throwAfter: true }), meter, 1000), options)
    const expected = 6 * inputBound(options) + 3 + 15 * 1000
    expect(statementOf(meter)).toMatchObject([{ unknown: 1, cost: expected }])
  })

  // 关掉：内核 statement.rs 的 Unknown 分支不看 price，没价的调用被停下后 unpriced 是 0，账单写成 $0.00，这条红。
  it('没定价的模型被停下或出错：账单里也是未定价，不是 $0', async () => {
    const meter = meterAt(clock())
    const adapter = meteredAdapter(scripted([started, text], { throwAfter: true }), {
      ...FIXTURE,
      model: 'unpriced',
      meter,
      maxOutput: () => 1000,
      wire: 'fixture',
    })
    await drain(adapter)
    await drain(
      meteredAdapter(scripted([started, text, { type: 'RUN_FINISHED', usage: USAGE }]), {
        ...FIXTURE,
        model: 'unpriced',
        meter,
        maxOutput: () => 1000,
        wire: 'fixture',
      }),
    )
    expect(statementOf(meter)).toMatchObject([
      { model: 'fixture/unpriced', calls: 2, unknown: 1, unpriced: 2, cost: 0 },
    ])
  })
})

describe('发什么占什么', () => {
  const seen = (cap: number, wire: ChatWire, meter: Meter, base?: unknown) => {
    const sent: { modelOptions?: unknown; inFlight?: number }[] = []
    const probe = {
      ...scripted([started, { type: 'RUN_FINISHED', usage: USAGE }]),
      async *chatStream(options: { modelOptions?: unknown }) {
        sent.push({ modelOptions: options.modelOptions, inFlight: meter.view([]).inFlight })
        yield { type: 'RUN_FINISHED', usage: USAGE, timestamp: 0, model: 'fixture-1' }
      },
    } as unknown as AnyTextAdapter
    const options = { messages: [{ role: 'user', content: 'hi' }], threadId: 't', modelOptions: base }
    return drain(metered(probe, meter, cap, wire), options).then(() => ({ sent: sent[0]!, options }))
  }

  // 关掉：metered-adapter.ts 不把上限写进请求（withOutputCap 原样返回），modelOptions 里没有对应字段，这条红。
  it.each([
    ['anthropic', 'max_tokens'],
    ['openai-chat', 'max_completion_tokens'],
    ['openai-responses', 'max_output_tokens'],
  ] as const)('%s 线协议：请求里写 %s，占用按同一个数', async (wire, field) => {
    const meter = meterAt(clock())
    const { sent, options } = await seen(2000, wire, meter, { temperature: 0.2 })
    expect(sent.modelOptions).toEqual({ temperature: 0.2, [field]: 2000 })
    expect(sent.inFlight).toBe(6 * inputBound(options) + 3 + 15 * 2000)
  })

  it('Ollama 写 options.num_predict，保留原有的 options', async () => {
    const meter = meterAt(clock())
    const { sent } = await seen(2000, 'ollama', meter, { options: { temperature: 0.1 } })
    expect(sent.modelOptions).toEqual({ options: { temperature: 0.1, num_predict: 2000 } })
  })

  it('价目表里的最大输出只当上界：上限比它大时请求发的是被截过的那个，占用也是', async () => {
    const meter = meterAt(clock())
    const { sent, options } = await seen(1_000_000, 'anthropic', meter)
    expect(sent.modelOptions).toEqual({ max_tokens: FIXTURE_PRICE.maxOutput })
    expect(sent.inFlight).toBe(6 * inputBound(options) + 3 + 15 * FIXTURE_PRICE.maxOutput)
  })

  it('对话的上限默认 16384，在设置里改了下一次调用就生效', async () => {
    const meter = meterAt(clock())
    expect(meter.settings().chatMaxOutput).toBe(DEFAULT_CHAT_MAX_OUTPUT)
    expect(DEFAULT_CHAT_MAX_OUTPUT).toBe(16_384)
    meter.setChatMaxOutput(1500)
    const { sent } = await seen(meter.settings().chatMaxOutput, 'anthropic', meter)
    expect(sent.modelOptions).toEqual({ max_tokens: 1500 })
  })

  it('设置里的上限存进 settings.json，重启后还在', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const first = meterAt(clock(), dir)
    first.setChatMaxOutput(3000)
    first.close()
    expect(meterAt(clock(), dir).settings().chatMaxOutput).toBe(3000)
  })
})

describe('超时对账', () => {
  // 关掉：meter.ts 的 reconcile 不调 kernel.reconcile，31 分钟后仍在途、账单里没有 unknown，这条红。
  it('进程被杀这类漏网的在途调用：30 分钟内留着，过了按占用记成已花费（unknown），晚到的结算不改账', () => {
    const time = clock()
    const meter = meterAt(time)
    const begun = meter.begin({
      caller: 'ui',
      provider: 'fixture',
      model: 'fixture-1',
      inputBound: 1000,
      maxOutput: 100,
    })
    if (!begun.ok || begun.key === null) throw new Error('should be granted')
    const reserved = meter.view([]).inFlight
    expect(reserved).toBeGreaterThan(0)
    time.advance(RECONCILE_TTL_MS)
    meter.reconcile()
    expect(meter.view([]).inFlight).toBe(reserved)
    time.advance(1)
    meter.reconcile()
    expect(meter.view([]).inFlight).toBe(0)
    expect(statementOf(meter)).toMatchObject([{ calls: 1, unknown: 1, cost: reserved }])
    expect(meter.settle(begun.key, { promptTokens: 1, completionTokens: 1, totalTokens: 2 })).toBeNull()
    expect(statementOf(meter)).toMatchObject([{ unknown: 1, cost: reserved }])
  })
})

describe('计量停用时失败即关', () => {
  const begin = (meter: Meter, provider = 'fixture', model = 'fixture-1') =>
    meter.begin({ caller: 'ui', provider, model, inputBound: 1, maxOutput: 1 })
  const files = (dir: string) => readdirSync(dir).sort()

  // 关掉：meter.ts 读设置失败时回到「按没有预算开始」，available 是 true、begin 放行，这条红。
  it('settings.json 读不出（不是 JSON、预算里有一条不合法）：和账本坏了一样，停用、拒绝', () => {
    for (const content of [
      '{not json',
      JSON.stringify({
        budgets: [
          { caller: 'ui', period: 'day', limit: 1 },
          { caller: 'x y', period: 'day', limit: 1 },
        ],
      }),
    ]) {
      const dir = mkdtempSync(join(tmpdir(), 'billing-'))
      writeFileSync(join(dir, 'settings.json'), content)
      const meter = meterAt(clock(), dir)
      expect(meter.view([]).available).toBe(false)
      expect(meter.view([]).unavailable).toMatchObject({
        reason: 'settings',
        files: [join(dir, 'settings.json')],
        recoverable: true,
      })
      expect(begin(meter)).toEqual({ ok: false, denial: { reason: 'unavailable', model: 'fixture/fixture-1' } })
      meter.close()
    }
  })

  it('账本中间坏了或版本不认识：停用，kind 说清楚；本机模型不花钱照放，不记账', () => {
    for (const [content, kind] of [
      ['{"type":"ledger","version":1}\n{"type":"released","key":"x","at":1}\n', 'corrupt'],
      ['{"type":"ledger","version":1}\nnot json\n{"type":"ledger","version":1}\n', 'corrupt'],
      ['{"type":"ledger","version":99}\n{"type":"whatever"}\n', 'unsupported_version'],
      ['{"type":"released","key":"x","at":1}\n', 'corrupt'],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'billing-'))
      writeFileSync(join(dir, 'events.jsonl'), content)
      const meter = meterAt(clock(), dir)
      expect(meter.view([]).unavailable).toMatchObject({ reason: 'ledger', kind, files: [join(dir, 'events.jsonl')] })
      expect(begin(meter).ok).toBe(false)
      expect(begin(meter, 'ollama', 'qwen3')).toEqual({ ok: true, key: null, maxOutput: 1 })
      expect(meter.settle(null, USAGE)).toBeNull()
      meter.close()
    }
  })

  // 关掉：meter.ts 的 recover 不改名而是直接删（或不重新开始），账本文件没了（或仍不可用），这条红。
  it('recover：坏的账本改名保留（不删），从头记；设置坏了也一样', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const broken = '{"type":"ledger","version":1}\nnot json\n{"type":"x"}\n'
    writeFileSync(join(dir, 'events.jsonl'), broken)
    const meter = meterAt(clock(), dir)
    const moved = meter.recover()
    expect(moved).toHaveLength(1)
    expect(readFileSync(moved![0]!, 'utf8')).toBe(broken)
    expect(basename(moved![0]!)).toMatch(/^events\.broken-.*\.jsonl$/)
    expect(meter.view([]).available).toBe(true)
    expect(begin(meter).ok).toBe(true)
    expect(readFileSync(join(dir, 'events.jsonl'), 'utf8').split('\n')[0]).toBe('{"type":"ledger","version":1}')
    expect(meter.recover()).toBeNull()
    meter.close()

    writeFileSync(join(dir, 'settings.json'), '{oops')
    const again = meterAt(clock(), dir)
    expect(again.view([]).unavailable?.reason).toBe('settings')
    expect(again.recover()).toHaveLength(1)
    expect(files(dir).filter((name) => name.startsWith('settings'))).toHaveLength(1)
    expect(again.view([]).available).toBe(true)
    expect(again.settings().budgets).toEqual([])
    again.close()
  })

  it('没有可挪的（可用、没有数据目录）recover 回 null，不动任何东西', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const meter = meterAt(clock(), dir)
    const before = files(dir)
    expect(meter.recover()).toBeNull()
    expect(files(dir)).toEqual(before)
    expect(meterAt(clock()).recover()).toBeNull()
  })

  // 关掉：meter.ts 停用时只看供应商是不是本机（不看价），填了价的 Ollama 在设置坏、锁被占时照放，这条红。
  it('停用时只放价目表里记 0 的模型：账本坏、设置坏、锁被占三种状态一样，填了价的 Ollama 也拒', () => {
    const paid = {
      input: 1_000_000,
      output: 2_000_000,
      cacheRead: null,
      cacheWrite: null,
      cacheWrite1h: null,
      maxOutput: 8192,
    }
    const zero = { ...paid, input: 0, output: 0 }
    const seed = () => {
      const dir = mkdtempSync(join(tmpdir(), 'billing-'))
      const first = meterAt(clock(), dir)
      first.setPrice('ollama/paid', paid)
      first.setPrice('ollama/zero', zero)
      first.close()
      return dir
    }
    const verdicts = (meter: Meter) =>
      Object.fromEntries(
        [
          ['ollama', 'plain'],
          ['ollama', 'paid'],
          ['ollama', 'zero'],
          ['fixture', 'fixture-1'],
        ].map(([provider, model]) => [`${provider}/${model}`, begin(meter, provider, model).ok]),
      )
    const open = { 'ollama/plain': true, 'ollama/paid': false, 'ollama/zero': true, 'fixture/fixture-1': false }

    const ledger = seed()
    appendFileSync(join(ledger, 'events.jsonl'), 'garbage\n{"type":"released","key":"x","at":0}\n')
    const ledgerBad = meterAt(clock(), ledger)
    expect(ledgerBad.view([]).unavailable?.reason).toBe('ledger')
    expect(verdicts(ledgerBad)).toEqual(open)

    const settings = seed()
    writeFileSync(join(settings, 'settings.json'), '{not json')
    const settingsBad = meterAt(clock(), settings)
    expect(settingsBad.view([]).unavailable?.reason).toBe('settings')
    expect(verdicts(settingsBad)).toEqual({
      'ollama/plain': false,
      'ollama/paid': false,
      'ollama/zero': false,
      'fixture/fixture-1': false,
    })

    const locked = seed()
    const holder = meterAt(clock(), locked)
    const second = meterAt(clock(), locked)
    expect(second.view([]).unavailable?.reason).toBe('locked')
    expect(verdicts(second)).toEqual(open)
    for (const meter of [ledgerBad, settingsBad, second, holder]) meter.close()
  })

  it('新账本第一行是版本头', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    meterAt(clock(), dir).close()
    expect(readFileSync(join(dir, 'events.jsonl'), 'utf8').split('\n')[0]).toBe('{"type":"ledger","version":1}')
  })

  // 关掉：meter.ts 不拿 .lock，第二个 meter 照样可用，这条红。
  it('同一数据目录第二个进程拿不到锁：计量停用、拒绝；第一个关掉后能拿到', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billing-'))
    const first = meterAt(clock(), dir)
    const second = meterAt(clock(), dir)
    expect(second.view([]).unavailable).toMatchObject({ reason: 'locked', recoverable: false })
    expect(begin(second).ok).toBe(false)
    expect(begin(first).ok).toBe(true)
    expect(second.recover()).toBeNull()
    second.close()
    first.close()
    const third = meterAt(clock(), dir)
    expect(third.view([]).available).toBe(true)
    third.close()
  })
})
