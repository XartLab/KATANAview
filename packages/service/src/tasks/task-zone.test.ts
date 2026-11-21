// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL, generateToken } from '../access.ts'
import { createChatService } from '../chat/route.ts'
import { createManualClock } from '../dev/manual-clock.ts'
import { createInboxService } from '../inbox/route.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createFiredMarkers } from './fired-marker.ts'
import { computeNextRun } from './schedule-expr.ts'
import { createTasksService } from './route.ts'
import { createScanner, dueDecision } from './scheduler.ts'
import { FALLBACK_USER_ZONE, scheduleOf, taskZone, type Task } from './task.ts'

// 定时任务的时区按用户自适应（#2220）：跟市场日历走的存交易所时区，其余按用户的显示时区；没写时区不再落到服务所在机器的时区。
// 用户 2026-11-21：默认上海「没问题，但我建议使用适应用户时区」。

const caps = { maxSteps: 5, maxTokens: 1000, maxDurationSec: 30 }
const task = (trigger: Task['trigger'], patch: Partial<Task> = {}): Task => ({
  id: 't1',
  name: '任务',
  prompt: 'reply:x',
  credential: null,
  tools: [],
  writes: false,
  trigger,
  missed: 'skip',
  caps,
  enabled: true,
  createdAt: 0,
  ...patch,
})

/** 把「服务所在机器的时区」临时换成 zone 跑一段：Node 在改 process.env.TZ 时重读时区。换完要证明真换成了，不然下面的断言什么也证明不了。 */
function onMachineZone<T>(zone: string, run: () => T): T {
  const was = process.env.TZ
  process.env.TZ = zone
  try {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    return run()
  } finally {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  }
}

const THU_WINTER = Date.UTC(2026, 0, 8) // 2026-01-08 周四，伦敦是 GMT（UTC+0）
const THU_SUMMER = Date.UTC(2026, 6, 9) // 2026-07-09 周四，伦敦是 BST（UTC+1）
const THU_OCT = Date.UTC(2026, 9, 8) // 2026-10-08 周四，纽约是 EDT（UTC-4）
const HOUR = 3600_000
const MIN = 60_000

/** 这天的 at 时刻到点就触发、差一毫秒还在等（上次触发取前一天 22:00 UTC，早于这天所有要测的到点时刻）。 */
function firesExactlyAt(item: Task, dayStart: number, at: number, userZone: string | null) {
  const last = dayStart - 2 * HOUR
  expect(dueDecision(item, last, at - 1, userZone)).toBe('wait')
  expect(dueDecision(item, last, at, userZone)).toBe('fire')
}

describe('没写时区的 A 股交易日任务：按交易所时区，不看机器、不看用户', () => {
  const cn = task({ kind: 'cron', cron: '30 15 * * 1-5', tradingDays: 'cn' })
  // 15:30 上海 = 07:30 UTC。
  it.each(['UTC', 'America/Los_Angeles'])('服务机器的时区是 %s：照样是上海 15:30 触发', (machine) => {
    onMachineZone(machine, () => {
      firesExactlyAt(cn, THU_OCT, THU_OCT + 7 * HOUR + 30 * MIN, null)
      // 旧行为在 UTC 机器上是 15:30 UTC（= 北京 23:30）：下一个到点是 07:30 UTC，不是 15:30 UTC。
      expect(computeNextRun(scheduleOf(cn, null)!, THU_OCT - 2 * HOUR)).toBe(THU_OCT + 7 * HOUR + 30 * MIN)
      expect(taskZone(cn, null)).toEqual({ zone: 'Asia/Shanghai', source: 'exchange' })
    })
  })
  it('收盘后也是交易所的钟', () => {
    onMachineZone('UTC', () => {
      firesExactlyAt(task({ kind: 'afterClose' }), THU_OCT, THU_OCT + 7 * HOUR + 5 * MIN, 'America/New_York')
    })
  })
})

describe('没写时区的普通任务：按用户的显示时区', () => {
  const morning = task({ kind: 'cron', cron: '0 8 * * *' })
  it('纽约（EDT）的 08:00 是 12:00 UTC，跟机器的时区无关', () => {
    for (const machine of ['UTC', 'Asia/Tokyo'])
      onMachineZone(machine, () => {
        firesExactlyAt(morning, THU_OCT, THU_OCT + 12 * HOUR, 'America/New_York')
        expect(taskZone(morning, 'America/New_York')).toEqual({ zone: 'America/New_York', source: 'user' })
      })
  })
  it('显示时区换了，下一遍扫描就按新的算', () => {
    const clock = createManualClock(THU_OCT)
    let zone: string | null = 'America/New_York'
    const started: number[] = []
    const scanner = createScanner({
      now: clock.now,
      tasks: () => [morning],
      markers: createFiredMarkers(),
      zone: () => zone,
      start: () => {
        started.push(clock.now())
        return true
      },
    })
    clock.set(THU_OCT + 12 * HOUR - MIN)
    scanner.scan()
    expect(started).toEqual([])
    clock.set(THU_OCT + 12 * HOUR)
    scanner.scan()
    expect(started).toEqual([THU_OCT + 12 * HOUR])
    // 换成东京（UTC+9）：次日 08:00 东京 = 前一天 23:00 UTC，到点才触发。
    zone = 'Asia/Tokyo'
    clock.set(THU_OCT + 24 * HOUR + 23 * HOUR - MIN)
    scanner.scan()
    expect(started).toHaveLength(1)
    clock.set(THU_OCT + 24 * HOUR + 23 * HOUR)
    scanner.scan()
    expect(started).toHaveLength(2)
  })
  it('服务没收到过显示时区：兜底上海，并标「时区未设」；收到了就不标', () => {
    firesExactlyAt(morning, THU_OCT, THU_OCT + 0, null) // 08:00 上海 = 00:00 UTC
    expect(taskZone(morning, null)).toEqual({ zone: FALLBACK_USER_ZONE, source: 'fallback' })
    expect(taskZone(morning, 'Europe/London')?.source).toBe('user')
  })
  it('明写的时区优先；local 才是机器的时区', () => {
    const shanghai = task({ kind: 'cron', cron: '0 8 * * *', timezone: 'Asia/Shanghai' })
    firesExactlyAt(shanghai, THU_OCT, THU_OCT, 'America/New_York')
    expect(taskZone(shanghai, 'America/New_York')).toEqual({ zone: 'Asia/Shanghai', source: 'explicit' })
    onMachineZone('America/Los_Angeles', () => {
      // 洛杉矶 10 月是 PDT（UTC-7）：08:00 = 15:00 UTC。
      firesExactlyAt(
        task({ kind: 'cron', cron: '0 8 * * *', timezone: 'local' }),
        THU_OCT,
        THU_OCT + 15 * HOUR,
        'Asia/Tokyo',
      )
    })
  })
})

describe('显示时区有夏令时（Europe/London）：A 股任务全年对着上海 15:30', () => {
  const cn = task({ kind: 'cron', cron: '30 15 * * 1-5', tradingDays: 'cn' })
  const ordinary = task({ kind: 'cron', cron: '30 15 * * 1-5' })
  it('冬令（GMT）与夏令（BST）里 A 股任务都是 07:30 UTC', () => {
    onMachineZone('UTC', () => {
      firesExactlyAt(cn, THU_WINTER, THU_WINTER + 7 * HOUR + 30 * MIN, 'Europe/London')
      firesExactlyAt(cn, THU_SUMMER, THU_SUMMER + 7 * HOUR + 30 * MIN, 'Europe/London')
    })
  })
  it('对照：同样的 cron 不带 tradingDays，跟着伦敦的钟走，夏令时挪一小时', () => {
    onMachineZone('UTC', () => {
      firesExactlyAt(ordinary, THU_WINTER, THU_WINTER + 15 * HOUR + 30 * MIN, 'Europe/London')
      firesExactlyAt(ordinary, THU_SUMMER, THU_SUMMER + 14 * HOUR + 30 * MIN, 'Europe/London')
    })
  })
})

describe('HTTP 接口：显示时区由页面交给服务', () => {
  const origin = 'http://127.0.0.1:5173'
  const token = generateToken()
  const running: Service[] = []
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(running.splice(0).map((service) => service.close()))
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  async function boot(dataDir?: string) {
    const chat = createChatService({ ok: false, reason: { id: 'x', message: '没配' } })
    const inbox = createInboxService()
    const tasks = createTasksService({ chat, inbox, ...(dataDir ? { dataDir } : {}) })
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
    return { call, service, tasks }
  }

  const base = { name: '晨报', prompt: 'reply:x', missed: 'skip', caps }

  it('没交过显示时区：任务按上海兜底并标时区未设；PUT /tasks/zone 之后不再标，换成规范写法', async () => {
    const { call } = await boot()
    const made = await call('POST', '/tasks', { ...base, trigger: { kind: 'cron', cron: '0 8 * * *' } })
    // 任务里不写死时区：用户之后改显示时区，没写时区的任务跟着走。
    expect(made.body.task.trigger).toEqual({ kind: 'cron', cron: '0 8 * * *' })
    expect(made.body.task.schedule).toEqual({ zone: 'Asia/Shanghai', source: 'fallback', unset: true })
    expect((await call('GET', '/tasks')).body.zone).toBeNull()

    expect((await call('PUT', '/tasks/zone', { zone: 'europe/london' })).body).toEqual({ zone: 'Europe/London' })
    const listed = (await call('GET', '/tasks')).body
    expect(listed.zone).toBe('Europe/London')
    expect(listed.tasks[0].schedule).toEqual({ zone: 'Europe/London', source: 'user', unset: false })
  })

  it('交易所任务与手动任务：时区不随用户走；手动没有日程', async () => {
    const { call } = await boot()
    await call('PUT', '/tasks/zone', { zone: 'America/New_York' })
    const cn = await call('POST', '/tasks', {
      ...base,
      trigger: { kind: 'cron', cron: '30 15 * * 1-5', tradingDays: 'cn' },
    })
    expect(cn.body.task.schedule).toEqual({ zone: 'Asia/Shanghai', source: 'exchange', unset: false })
    const manual = await call('POST', '/tasks', { ...base, trigger: { kind: 'manual' } })
    expect(manual.body.task.schedule).toBeNull()
  })

  it('服务自己的扫描用页面交来的显示时区：纽约的 08:00 触发，不是上海的 08:00', async () => {
    const { call, tasks } = await boot()
    const clock = createManualClock(THU_OCT - HOUR)
    tasks.attach(MAIN_PRINCIPAL, clock)
    await call('PUT', '/tasks/zone', { zone: 'America/New_York' })
    await call('POST', '/tasks', { ...base, trigger: { kind: 'cron', cron: '0 8 * * *' } })
    // 08:00 上海 = THU_OCT 00:00 UTC：用户在纽约，这一刻不该触发。
    clock.set(THU_OCT)
    clock.set(THU_OCT + 12 * HOUR - MIN)
    expect((await call('GET', '/tasks')).body.runs).toHaveLength(0)
    clock.set(THU_OCT + 12 * HOUR)
    expect((await call('GET', '/tasks')).body.runs).toMatchObject([{ via: 'schedule' }])
  })

  it('不是时区、写 local、没写：400', async () => {
    const { call } = await boot()
    for (const zone of ['Mars/Olympus', 'local', '', 8, undefined])
      expect(await call('PUT', '/tasks/zone', { zone })).toMatchObject({ status: 400, body: { field: 'zone' } })
    expect((await call('PUT', '/tasks/zone', {})).status).toBe(400)
    expect((await call('POST', '/tasks/zone', { zone: 'UTC' })).status).toBe(405)
  })

  it('显示时区存盘：服务重启后页面还没连上，也不落回兜底', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-task-zone-'))
    dirs.push(dir)
    const first = await boot(dir)
    await first.call('PUT', '/tasks/zone', { zone: 'Asia/Tokyo' })
    await first.service.close()
    running.pop()
    const second = await boot(dir)
    expect((await second.call('GET', '/tasks')).body.zone).toBe('Asia/Tokyo')
  })
})
