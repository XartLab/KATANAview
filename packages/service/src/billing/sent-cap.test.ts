// SPDX-License-Identifier: AGPL-3.0-only
import { chat } from '@tanstack/ai'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { chatModelFromCredential } from '../chat/config.ts'
import { createChatService } from '../chat/route.ts'
import type { CredentialRecord } from '../chat/credentials.ts'
import { createInboxStore } from '../inbox/store.ts'
import { createPageCallQueue } from '../page-calls/queue.ts'
import { createRuns } from '../tasks/runs.ts'
import { parseTask } from '../tasks/task.ts'
import { createMeter, DEFAULT_CHAT_MAX_OUTPUT, type Admission, type Meter } from './meter.ts'
import { meteredAdapter } from './metered-adapter.ts'

// 「发什么占什么」的验收，走真实的适配器（Anthropic、OpenAI 两种接口、Ollama），假 fetch 记下请求体里真正发出去的输出上限，
// 和计量放行时回的占用用的那个数比；再看它不超过模型的最大输出。假 fetch 回 400（上游拒绝、没出内容），所以不碰网络。
// 关掉：metered-adapter.ts 的 withOutputCap 不写字段、或 tasks/runs.ts 把整次运行的总额当单次上限，这些条目红。

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

type Wire = 'anthropic' | 'openai-chat' | 'openai-responses' | 'ollama'
const FIELD: Record<Wire, (body: Record<string, unknown>) => unknown> = {
  anthropic: (body) => body.max_tokens,
  'openai-chat': (body) => body.max_completion_tokens,
  'openai-responses': (body) => body.max_output_tokens,
  ollama: (body) => (body.options as { num_predict?: unknown } | undefined)?.num_predict,
}

function recorder() {
  const seen: { body: Record<string, unknown> }[] = []
  const fake = (async (_url: unknown, init?: { body?: unknown }) => {
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>
    } catch {
      // 不是 JSON 的请求体不关心
    }
    seen.push({ body })
    return new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'no' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
  globalThis.fetch = fake
  return { seen, fake }
}

function spied(meter: Meter) {
  const admissions: Admission[] = []
  const spy: Meter = {
    ...meter,
    begin: (request) => {
      const admission = meter.begin(request)
      admissions.push(admission)
      return admission
    },
  }
  return { spy, admissions }
}

const credential = (preset: string, wire: Wire, model: string): CredentialRecord =>
  ({
    preset,
    label: 'x',
    model,
    wire,
    endpoint: wire === 'ollama' ? 'http://127.0.0.1:9' : '',
    apiKey: 'sk-test',
  }) as CredentialRecord

const priced = (maxOutput: number) => ({
  input: 1_000_000,
  output: 10_000_000,
  cacheRead: null,
  cacheWrite: null,
  cacheWrite1h: null,
  maxOutput,
})

async function sentAndReserved(meter: Meter, preset: string, wire: Wire, model: string, asked: number) {
  const { seen, fake } = recorder()
  const { spy, admissions } = spied(meter)
  const chosen = chatModelFromCredential(credential(preset, wire, model), { fetch: fake })
  const adapter = meteredAdapter(chosen.adapter, {
    meter: spy,
    caller: 'ui',
    provider: preset,
    model,
    wire: chosen.wire,
    maxOutput: () => asked,
  })
  try {
    const stream = chat({ adapter, messages: [{ role: 'user', content: 'hi' }], threadId: 't' })[Symbol.asyncIterator]()
    while (!(await stream.next()).done) {
      // 读完
    }
  } catch {
    // 400：计量在 finally 里已经处理
  }
  const admission = admissions[0]!
  if (!admission.ok) throw new Error('should be admitted')
  return { sent: FIELD[wire](seen[0]!.body), reserved: admission.maxOutput }
}

describe('真实适配器发出的上限就是占用的数，且不超过模型最大输出', () => {
  it.each([
    ['anthropic', 'anthropic', 'claude-sonnet-5-5', 16_384, 16_384],
    ['anthropic', 'anthropic', 'claude-sonnet-5-5', 1_000_000, 128_000],
    ['openai', 'openai-chat', 'gpt-x', 16_384, 4096],
    ['openai', 'openai-responses', 'gpt-x', 16_384, 4096],
    ['ollama', 'ollama', 'llama3', 16_384, 16_384],
  ] as const)('%s / %s / %s：要 %i，发 %i', async (preset, wire, model, asked, expected) => {
    const meter = createMeter({ timer: false })
    meter.setPrice('openai/gpt-x', priced(4096))
    const { sent, reserved } = await sentAndReserved(meter, preset, wire, model, asked)
    expect(sent).toBe(expected)
    expect(reserved).toBe(expected)
  })

  it.each([
    ['anthropic', 'anthropic', 'claude-haiku-5-5'],
    ['openai', 'openai-chat', 'gpt-y'],
    ['openai', 'openai-responses', 'gpt-y'],
  ] as const)('没定价的 %s / %s：上限按对话上限截，不原样发几百万', async (preset, wire, model) => {
    const meter = createMeter({ timer: false })
    const { sent, reserved } = await sentAndReserved(meter, preset, wire, model, 20_000_000)
    expect(sent).toBe(DEFAULT_CHAT_MAX_OUTPUT)
    expect(reserved).toBe(DEFAULT_CHAT_MAX_OUTPUT)
  })

  it('没定价的模型跟着用户调大的对话上限走，不卡在起步值', async () => {
    const meter = createMeter({ timer: false })
    meter.setChatMaxOutput(32_768)
    const { sent, reserved } = await sentAndReserved(meter, 'anthropic', 'anthropic', 'claude-haiku-5-5', 20_000_000)
    expect(sent).toBe(32_768)
    expect(reserved).toBe(32_768)
  })
})

describe('任务路径：每次调用的上限是剩余额度与对话上限的较小者', () => {
  async function runTask(maxTokens: number, preset: string, wire: Wire, model: string, meter: Meter) {
    const { seen, fake } = recorder()
    const { spy, admissions } = spied(meter)
    const service = createChatService(
      { ok: true, model: chatModelFromCredential(credential(preset, wire, model), { fetch: fake }) },
      { meter: spy },
    )
    const parsed = parseTask({
      name: 't',
      prompt: 'go',
      credential: null,
      tools: [],
      writes: false,
      trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' },
      missed: 'skip',
      caps: { maxSteps: 3, maxTokens, maxDurationSec: 30 },
    })
    if (!parsed.ok) throw new Error(`bad task ${parsed.field}`)
    const now = Date.UTC(2026, 9, 8, 3, 0, 0)
    const runs = createRuns({
      clock: { now: () => now },
      chat: service,
      inbox: createInboxStore({ now: () => now }),
      calls: createPageCallQueue(),
    })
    const run = runs.start({ ...parsed.task, id: 't1', enabled: true, createdAt: now }, 'manual')!
    for (let waited = 0; run.status === 'running' && waited < 3000; waited += 5)
      await new Promise((resolve) => setTimeout(resolve, 5))
    const admission = admissions[0]!
    if (!admission.ok) throw new Error('should be admitted')
    return { sent: FIELD[wire](seen[0]!.body), reserved: admission.maxOutput }
  }

  it('总额很大的任务：没定价的模型发的不超过对话上限，也不超过起步值', async () => {
    const meter = createMeter({ timer: false })
    const { sent, reserved } = await runTask(20_000_000, 'anthropic', 'anthropic', 'claude-haiku-5-5', meter)
    expect(sent).toBe(DEFAULT_CHAT_MAX_OUTPUT)
    expect(reserved).toBe(sent)
  })

  it('有价的模型：总额大于对话上限时发对话上限，占用同一个数', async () => {
    const meter = createMeter({ timer: false })
    meter.setChatMaxOutput(3000)
    const { sent, reserved } = await runTask(2_000_000, 'anthropic', 'anthropic', 'claude-sonnet-5-5', meter)
    expect(sent).toBe(3000)
    expect(reserved).toBe(3000)
  })

  it('总额比对话上限小：发总额的剩余额度（第一次就是总额），占用同一个数', async () => {
    const meter = createMeter({ timer: false })
    const { sent, reserved } = await runTask(5000, 'anthropic', 'anthropic', 'claude-sonnet-5-5', meter)
    expect(sent).toBe(5000)
    expect(reserved).toBe(5000)
  })

  it('OpenAI 两种接口、Ollama 上同样成立', async () => {
    for (const wire of ['openai-chat', 'openai-responses', 'ollama'] as const) {
      const meter = createMeter({ timer: false })
      meter.setPrice('openai/gpt-x', priced(4096))
      const preset = wire === 'ollama' ? 'ollama' : 'openai'
      const model = wire === 'ollama' ? 'llama3' : 'gpt-x'
      const { sent, reserved } = await runTask(50_000, preset, wire, model, meter)
      const expected = wire === 'ollama' ? 16_384 : 4096
      expect([wire, sent, reserved]).toEqual([wire, Math.min(50_000, expected), Math.min(50_000, expected)])
    }
  })
})
