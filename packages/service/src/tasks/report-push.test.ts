// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createRouter, type Destination, type Silence } from '../alerts/router.ts'
import type { DestinationView } from '../alerts/store.ts'
import type { WebhookPreset } from '../alerts/webhook.ts'
import { createChatService } from '../chat/route.ts'
import { fakeChatAdapter } from '../dev/fake-chat-model.ts'
import { createInboxService } from '../inbox/route.ts'
import type { ReportChannels } from '../monitor/service.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { DISCLAIMER } from './report-message.ts'
import { explainFailure } from './report-push.ts'
import { createTasksService, TASKS_VERSION } from './route.ts'
import type { Run } from './runs.ts'

// 报告推送（#2774）：自动推 / 关 / 人点推送、静默期里不推、一个渠道失败另一个照推且报告照样归档、预览与测试发送。
// 渠道与发送是真的：通知路由（alerts/router.ts 的点名发送）加 webhook.ts 的重试，只把 fetch 换成假的收件端。

type Received = { url: string; body: Record<string, any> }

function fakeChannels(options: { silences?: Silence[] } = {}) {
  const received: Received[] = []
  const failures: string[] = []
  const destinations: (Destination & { preset: WebhookPreset })[] = [
    { id: 'dfeishu1', name: '飞书群', preset: 'feishu', url: 'https://hooks.test/feishu', enabled: true },
    { id: 'djson001', name: '自建系统', preset: 'json', url: 'https://hooks.test/json', enabled: true },
    { id: 'dbroken1', name: '坏掉的', preset: 'discord', url: 'https://hooks.test/broken', enabled: true },
    { id: 'doff0001', name: '停用的', preset: 'discord', url: 'https://hooks.test/off', enabled: false },
    {
      id: 'dsigned1',
      name: '加签的飞书',
      preset: 'feishu',
      url: 'https://hooks.test/signed',
      secret: 's3cret',
      enabled: true,
    },
    { id: 'dwecom01', name: '企业微信', preset: 'wecom', url: 'https://hooks.test/wecom', enabled: true },
  ]
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/broken')) return new Response('down', { status: 503 })
    received.push({ url, body: JSON.parse(init?.body as string) as Record<string, any> })
    return new Response(JSON.stringify({ code: 0, errcode: 0 }), { status: 200 })
  }) as typeof fetch
  const router = createRouter({
    now: () => Date.UTC(2026, 11, 4, 7, 41),
    after: () => () => {},
    destinations: () => destinations,
    silences: () => options.silences ?? [],
    publish: () => {},
    isOpen: () => false,
    failed: (destination, reason) => failures.push(`${destination}|${reason}`),
    sendOptions: { fetch: fakeFetch, retries: 2, sleep: async () => {} },
  })
  const channels: ReportChannels = {
    list: () =>
      destinations.map(({ url: _url, secret, ...meta }): DestinationView => ({
        ...meta,
        host: 'hooks.test',
        signed: secret !== undefined,
      })),
    push: (message) => router.push(message),
    silenced: (event) => router.silenced(event),
  }
  return { channels, received, failures, router }
}

const origin = 'http://127.0.0.1:5173'
const token = generateToken()
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function boot(options: { silences?: Silence[]; dataDir?: string } = {}) {
  const fake = fakeChannels(options)
  const chat = createChatService({
    ok: true,
    model: { provider: 'fixture', model: 'fixture-1', adapter: fakeChatAdapter({ stepMs: 1 }) },
  })
  const inbox = createInboxService()
  const tasks = createTasksService({
    chat,
    inbox,
    calls: createPageCallsService(),
    channels: () => fake.channels,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
  })
  const service = createService({ token, allowedOrigins: [origin], version: '0', chat, inbox, tasks })
  running.push(service)
  const port = await service.listen(0)
  const call = async (method: string, path: string, body?: unknown) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, origin, token),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: reply.status, body: JSON.parse(reply.body || 'null') as Record<string, any> }
  }
  /** 等到 ok(run) 为真（运行跑完、自动推送记下）。 */
  const until = async (runId: string, ok: (run: Run) => boolean): Promise<Run> => {
    let run = {} as Run
    for (let waited = 0; waited < 3000; waited += 10) {
      run = (await call('GET', `/tasks/runs/${runId}`)).body.run as Run
      if (ok(run)) return run
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return run
  }
  return { ...fake, call, until, inbox }
}

const taskInput = (push: unknown) => ({
  name: 'A 股收盘后复盘',
  prompt: 'reply:涨停 68 家[^dataset:cn.limitUp]',
  trigger: { kind: 'manual' },
  missed: 'skip',
  caps: { maxSteps: 5, maxTokens: 1000, maxDurationSec: 30 },
  push,
})

async function runOnce(env: Awaited<ReturnType<typeof boot>>, push: unknown, settle: (run: Run) => boolean) {
  const made = await env.call('POST', '/tasks', taskInput(push))
  expect(made.status).toBe(200)
  const started = await env.call('POST', `/tasks/${made.body.task.id}/run`)
  return env.until(started.body.run.id, settle)
}

describe('完成后推送', () => {
  it('自动推：报告进收件箱后推到选的渠道；一个渠道失败、另一个照推，失败原因与时刻记在运行上，报告照样归档', async () => {
    const env = await boot()
    const run = await runOnce(env, { mode: 'auto', channels: ['dfeishu1', 'dbroken1'] }, (r) => r.pushes.length === 2)
    expect(run.status).toBe('done')
    expect(run.inboxId).not.toBeNull()
    expect(env.inbox.of('main').read().entries[0]).toMatchObject({ origin: { kind: 'headless', runId: run.id } })
    const byName = Object.fromEntries(run.pushes.map((item) => [item.name, item]))
    expect(byName['飞书群']).toMatchObject({ via: 'auto', status: 'sent', at: expect.any(Number) })
    expect(byName['坏掉的']).toMatchObject({
      via: 'auto',
      status: 'failed',
      reason: '对方服务出错（HTTP 503），重试 2 次仍失败，多半是对方的问题，稍后再推',
    })
    // 飞书收到的是卡片：标题带任务名与 A 股交易日，注脚有来源与合规行
    expect(env.received).toHaveLength(1)
    const card = env.received[0]!.body
    expect(card.msg_type).toBe('interactive')
    expect(card.card.header.title.content).toMatch(/^A 股收盘后复盘｜A 股交易日 \d{4}-\d{2}-\d{2}$/)
    expect(card.card.elements[2].elements.map((item: { content: string }) => item.content)).toEqual([
      '来源：cn.limitUp',
      DISCLAIMER,
    ])
    // 投递记录里也有（监控「最近的推送」看得到）；失败的渠道照通知路由的规矩报一条 channel.failed
    expect(env.router.deliveries().map((item) => [item.code, item.destination, item.ok])).toEqual(
      expect.arrayContaining([
        ['task.report', '飞书群', true],
        ['task.report', '坏掉的', false],
      ]),
    )
    expect(env.failures).toEqual(['坏掉的|坏掉的：HTTP 503'])
  })

  it('关：跑完不推，运行上没有推送记录', async () => {
    const env = await boot()
    const run = await runOnce(env, { mode: 'off', channels: ['dfeishu1'] }, (r) => r.status === 'done')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect((await env.call('GET', `/tasks/runs/${run.id}`)).body.run.pushes).toEqual([])
    expect(env.received).toEqual([])
  })

  it('静默期内自动推不发，记成「静默中」；人点的推送照发', async () => {
    const silence: Silence = { id: 's1', from: 0, to: Number.MAX_SAFE_INTEGER, code: 'task.report', note: '休假' }
    const env = await boot({ silences: [silence] })
    const run = await runOnce(env, { mode: 'auto', channels: ['dfeishu1'] }, (r) => r.pushes.length === 1)
    expect(run.pushes[0]).toMatchObject({ via: 'auto', status: 'silenced', reason: '静默中（休假）' })
    expect(env.received).toEqual([])
    const manual = await env.call('POST', `/tasks/runs/${run.id}/push`, { channels: ['dfeishu1'] })
    expect(manual.body.run.pushes.at(-1)).toMatchObject({ via: 'manual', status: 'sent' })
    expect(env.received).toHaveLength(1)
  })

  it('人点推送：选的渠道各推一次，停用的、删掉的写明原因；渠道没选 400', async () => {
    const env = await boot()
    const run = await runOnce(env, { mode: 'off', channels: [] }, (r) => r.status === 'done')
    const pushed = await env.call('POST', `/tasks/runs/${run.id}/push`, {
      channels: ['djson001', 'doff0001', 'dgone001'],
    })
    expect(pushed.status).toBe(200)
    expect(pushed.body.run.pushes.map((item: Run['pushes'][number]) => [item.name, item.via, item.status])).toEqual([
      ['自建系统', 'manual', 'sent'],
      ['停用的', 'manual', 'disabled'],
      ['dgone001', 'manual', 'missing'],
    ])
    expect(env.received[0]!.body).toMatchObject({ version: 1, event: 'task.report', task: { name: 'A 股收盘后复盘' } })
    expect((await env.call('POST', `/tasks/runs/${run.id}/push`, { channels: [] })).status).toBe(400)
  })

  it('预览不发送；测试发送标【测试】、记成 test', async () => {
    const env = await boot()
    const run = await runOnce(env, { mode: 'off', channels: [] }, (r) => r.status === 'done')
    const preview = await env.call('POST', `/tasks/runs/${run.id}/preview`, {
      channels: ['dfeishu1', 'djson001'],
      taskName: '改过的名字',
    })
    expect(preview.body.messages.map((item: { preset: string }) => item.preset)).toEqual(['feishu', 'json'])
    expect(preview.body.messages[0].body.card.header.title.content).toMatch(/^改过的名字｜A 股交易日 /)
    expect(env.received).toEqual([])
    const tested = await env.call('POST', `/tasks/runs/${run.id}/push`, { channels: ['dfeishu1'], test: true })
    expect(tested.body.run.pushes.at(-1)).toMatchObject({ via: 'test', status: 'sent' })
    expect(env.received[0]!.body.card.header.title.content).toMatch(/^【测试】A 股收盘后复盘｜/)
  })

  it('加签的飞书卡片带 timestamp 与 sign，企业微信发 markdown；预览里不带签名', async () => {
    const env = await boot()
    const run = await runOnce(env, { mode: 'off', channels: [] }, (r) => r.status === 'done')
    await env.call('POST', `/tasks/runs/${run.id}/push`, { channels: ['dsigned1', 'dwecom01'] })
    const [signed, wecom] = env.received
    expect(signed!.body).toMatchObject({
      msg_type: 'interactive',
      timestamp: expect.any(String),
      sign: expect.any(String),
    })
    expect(wecom!.body).toMatchObject({
      msgtype: 'markdown',
      markdown: { content: expect.stringContaining('A 股收盘后复盘') },
    })
    const preview = await env.call('POST', `/tasks/runs/${run.id}/preview`, { channels: ['dsigned1'] })
    expect(preview.body.messages[0].body.sign).toBeUndefined()
    expect(JSON.stringify(preview.body)).not.toContain('s3cret')
  })

  it('GET /tasks 带上可选的渠道（不含地址）', async () => {
    const env = await boot()
    const view = (await env.call('GET', '/tasks')).body
    expect(view.pushAvailable).toBe(true)
    expect(view.channels.map((item: DestinationView) => item.name)).toEqual([
      '飞书群',
      '自建系统',
      '坏掉的',
      '停用的',
      '加签的飞书',
      '企业微信',
    ])
    expect(JSON.stringify(view.channels)).not.toContain('https://')
  })

  it('旧版本的任务文件不读（不写迁移）', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'katana-tasks-'))
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dataDir, 'tasks'))
    writeFileSync(
      join(dataDir, 'tasks', 'tasks.json'),
      JSON.stringify({ version: TASKS_VERSION - 1, tasks: [{ id: 'old' }] }),
    )
    const env = await boot({ dataDir })
    expect((await env.call('GET', '/tasks')).body.tasks).toEqual([])
  })
})

describe('失败原因写成能判断下一步的话', () => {
  it('5xx 写重试了几次，4xx 说查地址，超时与连不上分开说，飞书 code 指到机器人设置', () => {
    expect(explainFailure('HTTP 502', 3)).toBe('对方服务出错（HTTP 502），重试 2 次仍失败，多半是对方的问题，稍后再推')
    expect(explainFailure('HTTP 404', 1)).toBe('地址不对或没有权限（HTTP 404），检查这个渠道的 Webhook 地址')
    expect(explainFailure('HTTP 400', 1)).toBe('对方拒收（HTTP 400），检查这个渠道的 Webhook 地址与设置')
    expect(explainFailure('请求失败（TimeoutError）', 3)).toBe('5 秒内没有回应，重试 2 次仍失败，检查网络或对方服务')
    expect(explainFailure('请求失败（TypeError）', 3)).toBe('连不上对方（TypeError），重试 2 次仍失败，检查网络与地址')
    expect(explainFailure('飞书返回 code 19024', 1)).toBe(
      '飞书拒收（code 19024），检查机器人的关键词、IP 白名单或签名设置',
    )
    expect(explainFailure('HTTP 429（被限流）', 3)).toBe('对方限流（HTTP 429），重试 2 次仍失败，过一会再推')
  })
})
