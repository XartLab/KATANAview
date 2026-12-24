// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createChatService } from '../chat/route.ts'
import { fakeChatAdapter, FIXTURE_TURN_TOKENS } from '../dev/fake-chat-model.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { createInboxService } from '../inbox/route.ts'
import { createInboxStore } from '../inbox/store.ts'
import { createPageCallQueue, createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import { goldenScope, goldenSnapshot, goodHeaders, send } from '../test-support.ts'
import { createFiredMarkers } from './fired-marker.ts'
import { createRuns, tokensOf, type Run } from './runs.ts'
import { createDatasetSourcesStore, createServiceTools } from './service-tools.ts'
import { ON_TIME_MS, createScanner, dueDecision } from './scheduler.ts'
import { createTasksService } from './route.ts'
import { parseTask, type Task } from './task.ts'

// 无人值守任务（#1915 第五刀）：到点判断（时钟可注入）、错过策略、运行的上限与停、报告进收件箱、HTTP 接口。

const THURSDAY = Date.UTC(2026, 9, 8, 3, 0, 0) // 2026-10-08 11:00 上海
const AT_1530 = Date.UTC(2026, 9, 8, 7, 30, 0) // 2026-10-08 15:30 上海

const caps = { maxSteps: 5, maxTokens: 1000, maxDurationSec: 30 }
const task = (patch: Partial<Task> = {}): Task => ({
  id: 't1',
  name: '复盘',
  prompt: 'reply:收盘了[^dataset:sim.movers]',
  credential: null,
  tools: [{ name: 'state_probe', description: 'probe', inputSchema: { type: 'object', properties: {} } }],
  writes: false,
  trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' },
  missed: 'skip',
  caps,
  push: { mode: 'off', channels: [] },
  enabled: true,
  createdAt: THURSDAY,
  ...patch,
})

describe('到点判断', () => {
  const t = task()
  it('没到点等；到点（按上海时区的 15:30）触发', () => {
    expect(dueDecision(t, THURSDAY, AT_1530 - 1)).toBe('wait')
    expect(dueDecision(t, THURSDAY, AT_1530)).toBe('fire')
    expect(dueDecision(t, THURSDAY, AT_1530 + ON_TIME_MS)).toBe('fire')
  })
  it('错过了：跳过的任务不补，补跑的任务补一次', () => {
    const late = AT_1530 + ON_TIME_MS + 1
    expect(dueDecision(task({ missed: 'skip' }), THURSDAY, late)).toBe('skip')
    expect(dueDecision(task({ missed: 'catchUp' }), THURSDAY, late)).toBe('fire')
  })
  it('手动与事件触发的任务没有日程，永远是等', () => {
    expect(dueDecision(task({ trigger: { kind: 'manual' } }), THURSDAY, AT_1530)).toBe('wait')
    expect(dueDecision(task({ trigger: { kind: 'backfillDone' } }), THURSDAY, AT_1530)).toBe('wait')
  })
  it('收盘后 = 工作日 15:05 上海', () => {
    const after = Date.UTC(2026, 9, 8, 7, 5, 0)
    expect(dueDecision(task({ trigger: { kind: 'afterClose' } }), THURSDAY, after - 1)).toBe('wait')
    expect(dueDecision(task({ trigger: { kind: 'afterClose' } }), THURSDAY, after)).toBe('fire')
  })
})

describe('休市日不跑', () => {
  // 2026-10-02（周五）国庆休市，沪深休市日历里有；2026-10-08 是节后第一个交易日。
  const HOLIDAY = Date.UTC(2026, 9, 2, 3, 0, 0)
  const HOLIDAY_1530 = Date.UTC(2026, 9, 2, 7, 30, 0)
  const HOLIDAY_1505 = Date.UTC(2026, 9, 2, 7, 5, 0)
  it('收盘后：休市日跳过（不补），交易日照常', () => {
    const t = task({ trigger: { kind: 'afterClose' }, missed: 'catchUp' })
    expect(dueDecision(t, HOLIDAY, HOLIDAY_1505)).toBe('skip')
    expect(dueDecision(t, THURSDAY, Date.UTC(2026, 9, 8, 7, 5, 0))).toBe('fire')
  })
  it('cron 带 tradingDays: cn 才认休市日；不带的照旧每个工作日都跑', () => {
    const gated = task({
      trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai', tradingDays: 'cn' },
    })
    expect(dueDecision(gated, HOLIDAY, HOLIDAY_1530)).toBe('skip')
    expect(dueDecision(gated, THURSDAY, AT_1530)).toBe('fire')
    expect(dueDecision(task(), HOLIDAY, HOLIDAY_1530)).toBe('fire')
  })
  it('请求体：tradingDays 只认 cn', () => {
    const body = (tradingDays: unknown) => ({
      name: '复盘',
      prompt: 'x',
      trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai', tradingDays },
      missed: 'skip',
      caps,
      push: { mode: 'off', channels: [] },
    })
    expect(parseTask(body('cn'))).toMatchObject({ ok: true, task: { trigger: { tradingDays: 'cn' } } })
    expect(parseTask(body('us'))).toEqual({ ok: false, field: 'trigger' })
  })
})

describe('扫描器', () => {
  it('手动时钟拨到点触发一次，同一个到点不会触发两次；marker 记着，换一个扫描器接着用也不重复', () => {
    const clock = createManualClock(THURSDAY)
    const started: string[] = []
    const markers = createFiredMarkers()
    const scanner = createScanner({
      now: clock.now,
      tasks: () => [task()],
      markers,
      start: (item) => {
        started.push(item.id)
        return true
      },
    })
    scanner.scan()
    expect(started).toEqual([])
    clock.set(AT_1530)
    scanner.scan()
    scanner.scan()
    expect(started).toEqual(['t1'])
    const again = createScanner({
      now: clock.now,
      tasks: () => [task()],
      markers,
      start: (item) => {
        started.push(item.id)
        return true
      },
    })
    again.scan()
    expect(started).toEqual(['t1'])
    clock.set(AT_1530 + 24 * 3600_000)
    again.scan()
    expect(started).toEqual(['t1', 't1'])
  })

  it('错过了：skip 不触发但把窗口记成已处理，catchUp 触发一次', () => {
    const clock = createManualClock(THURSDAY + 10 * 3600_000)
    const started: string[] = []
    const scanner = createScanner({
      now: clock.now,
      tasks: () => [task({ id: 'skip', missed: 'skip' }), task({ id: 'catch', missed: 'catchUp' })],
      markers: createFiredMarkers(),
      start: (item) => {
        started.push(item.id)
        return true
      },
    })
    scanner.scan()
    scanner.scan()
    expect(started).toEqual(['catch'])
  })

  it('没起来（并发满）：不记已处理，空出来后下一遍补上，不悄悄丢', () => {
    const clock = createManualClock(AT_1530)
    const started: string[] = []
    let full = true
    const markers = createFiredMarkers()
    const scanner = createScanner({
      now: clock.now,
      tasks: () => [task()],
      markers,
      start: (item) => {
        if (full) return false
        started.push(item.id)
        return true
      },
    })
    expect(scanner.scan()).toEqual([])
    expect(markers.get('t1')).toBeUndefined()
    full = false
    clock.set(AT_1530 + 5_000)
    expect(scanner.scan().map((item) => item.id)).toEqual(['t1'])
    expect(started).toEqual(['t1'])
  })

  it('停用的任务不触发', () => {
    const clock = createManualClock(AT_1530)
    const started: string[] = []
    createScanner({
      now: clock.now,
      tasks: () => [task({ enabled: false })],
      markers: createFiredMarkers(),
      start: (item) => {
        started.push(item.id)
        return true
      },
    }).scan()
    expect(started).toEqual([])
  })
})

describe('任务的请求体', () => {
  const body = {
    name: '复盘',
    prompt: 'p',
    trigger: { kind: 'manual' },
    missed: 'skip',
    caps: { maxSteps: 3, maxTokens: 100, maxDurationSec: 10 },
    push: { mode: 'off', channels: [] },
  }
  it('完成后推送必填：关或自动推，自动推至少一个渠道、不重复', () => {
    expect(parseTask({ ...body, push: undefined })).toEqual({ ok: false, field: 'push' })
    expect(parseTask({ ...body, push: { mode: 'auto', channels: [] } })).toEqual({ ok: false, field: 'push' })
    expect(parseTask({ ...body, push: { mode: 'auto', channels: ['d1', 'd1'] } })).toEqual({ ok: false, field: 'push' })
    expect(parseTask({ ...body, push: { mode: 'sometimes', channels: ['d1'] } })).toEqual({ ok: false, field: 'push' })
    expect(parseTask({ ...body, push: { mode: 'auto', channels: ['d1', 'd2'] } })).toMatchObject({
      ok: true,
      task: { push: { mode: 'auto', channels: ['d1', 'd2'] } },
    })
    // 关掉时选过的渠道留着
    expect(parseTask({ ...body, push: { mode: 'off', channels: ['d1'] } })).toMatchObject({
      ok: true,
      task: { push: { mode: 'off', channels: ['d1'] } },
    })
  })
  it('上限三项必填，没有默认值', () => {
    expect(parseTask(body)).toMatchObject({ ok: true })
    for (const key of ['maxSteps', 'maxTokens', 'maxDurationSec'])
      expect(parseTask({ ...body, caps: { ...body.caps, [key]: undefined } })).toEqual({
        ok: false,
        field: `caps.${key}`,
      })
    expect(parseTask({ ...body, caps: { ...body.caps, maxSteps: 0 } })).toEqual({ ok: false, field: 'caps.maxSteps' })
    expect(parseTask({ ...body, caps: undefined })).toEqual({ ok: false, field: 'caps' })
  })
  it('cron 写错、错过策略缺、触发方式不认，都指出字段', () => {
    expect(parseTask({ ...body, trigger: { kind: 'cron', cron: '0 9 * *' } })).toEqual({ ok: false, field: 'trigger' })
    expect(parseTask({ ...body, trigger: { kind: 'soon' } })).toEqual({ ok: false, field: 'trigger' })
    expect(parseTask({ ...body, missed: undefined })).toEqual({ ok: false, field: 'missed' })
  })
})

describe('一次运行', () => {
  const chatService = () =>
    createChatService({
      ok: true,
      model: { provider: 'fixture', model: 'fixture-1', adapter: fakeChatAdapter({ stepMs: 1 }) },
    })
  const setup = () => {
    const inbox = createInboxStore({ now: () => THURSDAY })
    const calls = createPageCallQueue()
    const runs = createRuns({ clock: { now: () => THURSDAY }, chat: chatService(), inbox, calls })
    return { inbox, runs, calls }
  }
  const settled = async (calls: ReturnType<typeof createPageCallQueue>, run: Run) => {
    for (let waited = 0; run.status === 'running' && waited < 3000; waited += 5) {
      // 页面那头：把等着的工具调用取走执行掉，结果交回
      for (const call of calls.take()) calls.deliver(call.callId, { text: '{"ok":true}', isError: false })
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return run
  }

  it('调工具、写报告：报告进收件箱，出处 headless 带运行 id，每步有工具名、耗时、轮次与 token', async () => {
    const { inbox, runs, calls } = setup()
    const run = runs.start(task({ prompt: 'tool:state_probe reply:领涨 3 只[^dataset:sim.movers]' }), 'manual')!
    await settled(calls, run)
    expect(run).toMatchObject({
      status: 'done',
      stop: null,
      agent: 'fixture/fixture-1',
      report: '领涨 3 只[^dataset:sim.movers]',
    })
    expect(run.steps).toHaveLength(1)
    expect(run.steps[0]).toMatchObject({ tool: 'state_probe', turn: 0, isError: false })
    expect(run.steps[0]!.ms).toBeGreaterThanOrEqual(0)
    expect(run.tokens).toBe(FIXTURE_TURN_TOKENS * 2)
    const [entry] = inbox.read().entries
    expect(entry).toMatchObject({
      source: 'tasks',
      title: '复盘',
      body: '领涨 3 只[^dataset:sim.movers]',
      origin: { kind: 'headless', runId: run.id },
    })
    expect(run.inboxId).toBe(entry!.id)
  })

  it('步数超限：停下记原因，不出报告，超出的那次工具调用没有执行', async () => {
    const { inbox, runs, calls } = setup()
    const run = runs.start(task({ prompt: 'tool:state_probe times:5', caps: { ...caps, maxSteps: 2 } }), 'manual')!
    await settled(calls, run)
    expect(run).toMatchObject({ status: 'stopped', stop: { code: 'maxSteps' }, report: null })
    expect(run.steps).toHaveLength(2)
    expect(inbox.read().entries).toEqual([])
  })

  it('token 超限：停下记原因', async () => {
    const { inbox, runs, calls } = setup()
    const run = runs.start(
      task({ prompt: 'tool:state_probe times:3', caps: { ...caps, maxTokens: FIXTURE_TURN_TOKENS } }),
      'manual',
    )!
    await settled(calls, run)
    expect(run).toMatchObject({ status: 'stopped', stop: { code: 'maxTokens' } })
    expect(inbox.read().entries).toEqual([])
  })

  it('时长超限：没人执行工具调用时，到时间停下记原因', async () => {
    const { runs, calls } = setup()
    const run = runs.start(task({ prompt: 'tool:state_probe', caps: { ...caps, maxDurationSec: 1 } }), 'manual')!
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(run).toMatchObject({ status: 'stopped', stop: { code: 'maxDuration' } })
    expect(calls.size()).toBe(0)
  })

  it('中途停：等工具时点停，原因是 user；已经结束的再停没有用', async () => {
    const { runs, calls } = setup()
    const run = runs.start(task({ prompt: 'tool:state_probe' }), 'manual')!
    for (let waited = 0; calls.size() === 0 && waited < 1000; waited += 5)
      await new Promise((resolve) => setTimeout(resolve, 5))
    expect(calls.size()).toBe(1)
    expect(runs.stop(run.id)).toBe(true)
    expect(run).toMatchObject({ status: 'stopped', stop: { code: 'user' } })
    expect(calls.size()).toBe(0)
    expect(runs.stop(run.id)).toBe(false)
  })

  it('同一个任务已经在跑时不再开第二个；没配模型记 noModel', async () => {
    const { runs } = setup()
    const first = runs.start(task({ prompt: 'tool:state_probe' }), 'manual')!
    expect(runs.start(task(), 'manual')).toBeNull()
    runs.stop(first.id)
    const off = createRuns({
      clock: { now: () => THURSDAY },
      chat: createChatService({ ok: false, reason: { id: 'x', message: '没配' } }),
      inbox: createInboxStore(),
      calls: createPageCallQueue(),
    })
    const failed = off.start(task(), 'manual')!
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(failed).toMatchObject({ status: 'failed', stop: { code: 'noModel' } })
  })

  it('token 数两种 usage 形状都认', () => {
    expect(tokensOf({ promptTokens: 3, completionTokens: 4, totalTokens: 9 })).toBe(9)
    expect(
      tokensOf([
        { inputTokens: 3, outputTokens: 4 },
        { inputTokens: 1, outputTokens: 1 },
      ]),
    ).toBe(9)
    expect(tokensOf(undefined)).toBe(0)
  })
})

// 无人值守任务不等页面（#3035，TSP R05，决策记录 0064）：四个只读数据集工具由服务直接执行，写操作照旧进页面队列。
// 修之前「只调 datasets_read、没开页面」的任务停在等工具，到时长上限被停下（stopped / maxDuration，PR 里贴了修之前的红）。
describe('不开页面：只读数据集工具由本机服务执行', () => {
  const chatService = () =>
    createChatService({
      ok: true,
      model: { provider: 'fixture', model: 'fixture-1', adapter: fakeChatAdapter({ stepMs: 1 }) },
    })
  const readTool = { name: 'datasets_read', description: 'read', inputSchema: { type: 'object', properties: {} } }
  const until = async (done: () => boolean, ms = 3000) => {
    for (let waited = 0; !done() && waited < ms; waited += 5) await new Promise((resolve) => setTimeout(resolve, 5))
  }

  it('只调 datasets_read 的任务：没人取页面队列也跑完，报告进收件箱，这一步记成服务执行、按服务默认取数', async () => {
    const inbox = createInboxStore({ now: () => THURSDAY })
    const calls = createPageCallQueue()
    const runs = createRuns({
      clock: { now: () => THURSDAY },
      chat: chatService(),
      inbox,
      calls,
      tools: createServiceTools(() => goldenScope(), createDatasetSourcesStore()),
    })
    const run = runs.start(
      task({
        prompt: 'reply:指数收红 tool:datasets_read args:["cn.indices"]',
        tools: [readTool],
        caps: { ...caps, maxDurationSec: 2 },
      }),
      'manual',
    )!
    await until(() => run.status !== 'running')
    expect(run).toMatchObject({ status: 'done', stop: null, report: '指数收红 tool:datasets_read args:["cn.indices"]' })
    expect(calls.size()).toBe(0)
    expect(run.steps).toEqual([
      expect.objectContaining({
        tool: 'datasets_read',
        args: { args: ['cn.indices'] },
        executedBy: 'service',
        sources: { kind: 'default' },
        isError: false,
      }),
    ])
    expect(inbox.read().entries[0]).toMatchObject({ source: 'tasks', origin: { kind: 'headless', runId: run.id } })
  })

  it('写操作照旧进页面队列（无人值守，页面压成待确认），这一步记成页面执行；页面交回后才往下走', async () => {
    const inbox = createInboxStore({ now: () => THURSDAY })
    const calls = createPageCallQueue()
    const runs = createRuns({
      clock: { now: () => THURSDAY },
      chat: chatService(),
      inbox,
      calls,
      tools: createServiceTools(() => goldenScope(), createDatasetSourcesStore()),
    })
    const write = { name: 'watchlist', description: 'write', inputSchema: { type: 'object', properties: {} } }
    const run = runs.start(
      task({ prompt: 'tool:watchlist args:["add","600519"] reply:提了一条', tools: [readTool, write], writes: true }),
      'manual',
    )!
    await until(() => calls.size() > 0)
    const [pending] = calls.take()
    expect(pending).toMatchObject({ name: 'watchlist', unattended: true, arguments: { args: ['add', '600519'] } })
    expect(run.steps).toEqual([expect.objectContaining({ tool: 'watchlist', executedBy: 'page', ms: null })])
    expect(run.status).toBe('running')
    calls.deliver(pending!.callId, { text: '{"ok":true,"status":"pending"}', isError: false })
    await until(() => run.status !== 'running')
    expect(run).toMatchObject({ status: 'done' })
    expect(run.steps[0]).toMatchObject({ executedBy: 'page', isError: false })
  })

  it('停在服务执行的那一步时人点停：停下，步骤收成 0 毫秒，迟到的结果不要', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const scope = goldenScope()
    const slow = {
      ...scope,
      resolve: (id: string, clock: typeof scope.clock) => {
        const source = scope.resolve(id, clock)
        return source
          ? ({
              ...source,
              query: async (...args: Parameters<NonNullable<typeof source.query>>) => (
                await gate,
                source.query!(...args)
              ),
            } as typeof source)
          : null
      },
    }
    const runs = createRuns({
      clock: { now: () => THURSDAY },
      chat: chatService(),
      inbox: createInboxStore(),
      calls: createPageCallQueue(),
      tools: createServiceTools(() => slow, createDatasetSourcesStore()),
    })
    const run = runs.start(
      task({ prompt: 'reply:x tool:datasets_read args:["cn.indices"]', tools: [readTool] }),
      'manual',
    )!
    await until(() => run.steps.length > 0)
    expect(runs.stop(run.id)).toBe(true)
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(run).toMatchObject({ status: 'stopped', stop: { code: 'user' } })
    expect(run.steps[0]).toMatchObject({ executedBy: 'service', ms: 0, isError: null })
  })
})

describe('HTTP 接口', () => {
  const origin = 'http://127.0.0.1:5173'
  const token = generateToken()
  const running: Service[] = []
  afterEach(async () => {
    await Promise.all(running.splice(0).map((service) => service.close()))
  })

  async function boot(sources?: Parameters<typeof createTasksService>[0]['sources']) {
    const chat = createChatService({
      ok: true,
      model: { provider: 'fixture', model: 'fixture-1', adapter: fakeChatAdapter({ stepMs: 1 }) },
    })
    const inbox = createInboxService()
    const pageCalls = createPageCallsService()
    const tasks = createTasksService({ chat, inbox, calls: pageCalls, ...(sources ? { sources } : {}) })
    const service = createService({ token, allowedOrigins: [origin], version: '0', chat, inbox, tasks, pageCalls })
    running.push(service)
    const port = await service.listen(0)
    const call = async (method: string, path: string, body?: unknown, who = token) => {
      const reply = await send({
        port,
        path,
        method,
        headers: {
          ...goodHeaders(port, origin, who),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, body: JSON.parse(reply.body || 'null') as Record<string, any> }
    }
    return { call, inbox, tasks }
  }

  const input = {
    name: '复盘',
    prompt: 'tool:state_probe reply:报告[^dataset:sim.movers]',
    tools: [{ name: 'state_probe', description: 'probe', inputSchema: { type: 'object', properties: {} } }],
    trigger: { kind: 'manual' },
    missed: 'skip',
    caps,
    push: { mode: 'off', channels: [] },
  }

  it('建任务、手动跑、页面取走工具调用并交回结果、报告进收件箱；没填上限 400', async () => {
    const { call, inbox } = await boot()
    expect((await call('POST', '/tasks', { ...input, caps: undefined })).body).toEqual({
      error: 'invalid',
      field: 'caps',
    })
    const made = (await call('POST', '/tasks', input)).body.task as Task
    expect((await call('GET', '/tasks')).body.tasks).toHaveLength(1)
    const started = await call('POST', `/tasks/${made.id}/run`)
    expect(started.status).toBe(200)
    expect((await call('POST', `/tasks/${made.id}/run`)).status).toBe(409)

    let pending: Record<string, any>[] = []
    for (let waited = 0; pending.length === 0 && waited < 2000; waited += 10) {
      pending = (await call('GET', '/page-calls')).body.calls
      if (pending.length === 0) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(pending).toMatchObject([
      { identity: { kind: 'builtin', name: 'fixture/fixture-1' }, name: 'state_probe', unattended: true },
    ])
    // 取走一次就不再列（每个调用只交给一个窗口）
    expect((await call('GET', '/page-calls')).body.calls).toEqual([])
    // 旧的任务专用接口没有了
    expect((await call('GET', '/tasks/pending')).status).toBe(404)
    expect((await call('POST', `/page-calls/nope/result`, { text: 'x', isError: false })).status).toBe(404)
    await call('POST', `/page-calls/${pending[0]!.callId}/result`, { text: '{}', isError: false })

    let run: Record<string, any> = {}
    for (let waited = 0; run.status !== 'done' && waited < 2000; waited += 10) {
      run = (await call('GET', `/tasks/runs/${started.body.run.id}`)).body.run
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(run).toMatchObject({ status: 'done', report: '报告[^dataset:sim.movers]' })
    expect(inbox.of('main').read().entries[0]).toMatchObject({ origin: { kind: 'headless', runId: run.id } })

    // 重跑：按当时的任务再来一次
    expect((await call('POST', `/tasks/runs/${run.id}/rerun`)).status).toBe(200)
    expect((await call('DELETE', `/tasks/${made.id}`)).status).toBe(200)
    expect((await call('GET', '/tasks')).body.tasks).toEqual([])
  })

  it('页面同步来源选择后，服务按它取数：每一步记下按哪一刻同步的；形状不对 400', async () => {
    const { call, tasks } = await boot(() => goldenScope())
    expect((await call('GET', '/tasks/dataset-sources')).body).toEqual({ synced: null })
    expect((await call('PUT', '/tasks/dataset-sources', { open: 'x' })).body).toEqual({
      error: 'invalid',
      field: 'body',
    })
    const synced = await call('PUT', '/tasks/dataset-sources', goldenSnapshot())
    expect(synced.status).toBe(200)
    const syncedAt = synced.body.syncedAt as number
    expect((await call('GET', '/tasks/dataset-sources')).body.synced).toMatchObject({
      choices: { 'cn.indices': 'service:ashare' },
      syncedAt,
    })
    const made = (
      await call('POST', '/tasks', {
        ...input,
        prompt: 'tool:datasets_read args:["cn.indices"]',
        tools: [{ name: 'datasets_read', description: 'read', inputSchema: { type: 'object', properties: {} } }],
      })
    ).body.task as Task
    const started = await call('POST', `/tasks/${made.id}/run`)
    let run: Record<string, any> = {}
    for (let waited = 0; run.status !== 'done' && waited < 2000; waited += 10) {
      run = (await call('GET', `/tasks/runs/${started.body.run.id}`)).body.run
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(run.steps).toEqual([
      expect.objectContaining({ executedBy: 'service', sources: { kind: 'page', syncedAt }, isError: false }),
    ])
    // 页面没来取过（没有页面开着）
    expect((await call('GET', '/page-calls')).body.calls).toEqual([])
    // 按页面选的来源（A 股公开数据），不是服务顺序里第一个的行情源；夹具模型把工具结果原样写进报告
    expect(run.report).toContain('上证指数')
    expect(run.report).not.toContain('行情源')
    expect(tasks.of('main').runs.get(run.id as string)?.steps[0]?.sources).toEqual({ kind: 'page', syncedAt })
  })

  it('没有 token 进不来', async () => {
    const { call } = await boot()
    expect((await call('GET', '/tasks', undefined, 'bad')).status).toBe(401)
  })
})
