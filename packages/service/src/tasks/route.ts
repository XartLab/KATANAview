// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守任务的 HTTP 接口（#1915 第五刀），只给 ui 角色（agent 角色一律 403：任务是界面的事）：
//   GET    /tasks                          {tasks: [...], runs: [...摘要，新的在前], zone}；每个任务带 schedule: {zone, source, unset} | null：日程实际按哪个时区算（#2220）；zone 是服务收到的用户显示时区，没收到过是 null
//   PUT    /tasks/zone                     页面把用户的显示时区交给服务 {zone: IANA 名} → {zone}（换成规范写法）；不是时区或写 local 400 {error: 'invalid', field: 'zone'}。没写时区的非交易所定时任务按它算，交易所任务不受影响
//   POST   /tasks                          {name, prompt, credential?, tools?, writes?, trigger, missed, caps: {maxSteps, maxTokens, maxDurationSec}, enabled?} → {task}；上限三项必填、没有默认值；400 {error: 'invalid', field}
//   PUT    /tasks/<id>                     同上，整个替换 → {task}
//   DELETE /tasks/<id>                     → {ok: true}（运行记录留着）
//   POST   /tasks/<id>/run                 手动跑一次 → {run}；这个任务已经在跑 409
//   GET    /tasks/runs/<id>                {run}（带每一步）
//   POST   /tasks/runs/<id>/stop           人点停 → {run}
//   POST   /tasks/runs/<id>/rerun          按当时的任务再跑一次 → {run}
//   GET    /tasks/pending                  等页面执行的工具调用 {pending: [{runId, callId, agent, name, arguments}]}
//   POST   /tasks/runs/<id>/tool-result    {callId, text, isError} → {ok: true}；没有这个等待中的调用 404
// 服务没开时不跑：任务只在这个进程里被调度；开服务时错过的定时按任务的策略补一次或跳过（scheduler.ts）。过的关同别的接口：Host、Origin、Bearer token。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Role, ServiceClock } from '@katanaview/market/wire'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { ChatService } from '../chat/route.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { InboxService } from '../inbox/route.ts'
import { systemClock } from '../sources.ts'
import { createFiredMarkers } from './fired-marker.ts'
import { createRuns, type Run, type RunVia } from './runs.ts'
import { createScanner } from './scheduler.ts'
import { isValidScheduleTimezone } from './schedule-expr.ts'
import { MAX_PROMPT, MAX_TASKS, MAX_TOOLS, parseTask, taskZone, type Task } from './task.ts'

export const TASKS_PATH = '/tasks'
/** 请求体上限：提示词与工具声明，起步值（待定，#1981）。 */
const MAX_REQUEST = MAX_PROMPT + MAX_TOOLS * 8192 + 16 * 1024
/** 扫描间隔：每秒一次（起步值，待定，#1981；比一分钟的「按时」窗口小得多）。 */
export const SCAN_MS = 1000
/** PUT /tasks/zone 的请求体上限：只有一个 IANA 名（最长的不到 40 个字符），留足余量。 */
const MAX_ZONE_REQUEST = 1024

/** 事件触发：来自服务里别的东西（仓库回补跑完）。 */
export type TaskEvent = 'backfillDone'

type Scope = {
  /** 用户的显示时区（IANA 名），页面经 PUT /tasks/zone 交来；没收到过是 null。 */
  zone: () => string | null
  setZone: (zone: string) => void
  tasks: Task[]
  runs: ReturnType<typeof createRuns>
  clock: ServiceClock
  stop: () => void
  save: () => void
  start: (task: Task, via: RunVia) => Run | null
}

export type TasksService = {
  of(principal: Principal): Scope
  /** 这个范围用这个时钟（测试车道的手动时钟）调度；不调就用系统时钟。 */
  attach(principal: Principal, clock: ServiceClock): void
  /** 范围没了（测试车道清理）：停掉它的扫描与运行。 */
  detach(principal: Principal): void
  emit(principal: Principal, event: TaskEvent): void
  close(): void
}

export function createTasksService(options: {
  dataDir?: string
  chat: ChatService
  inbox: InboxService
}): TasksService {
  const scopes = new Map<Principal, Scope>()
  const clocks = new Map<Principal, ServiceClock>()

  function open(principal: Principal): Scope {
    const clock = clocks.get(principal) ?? systemClock
    const dir = principal === MAIN_PRINCIPAL && options.dataDir ? join(options.dataDir, 'tasks') : undefined
    const tasksPath = dir ? join(dir, 'tasks.json') : undefined
    const zonePath = dir ? join(dir, 'zone.json') : undefined
    // 用户的显示时区存盘：重启后页面还没连上时，定时任务也按它算，不落回兜底。
    let zone: string | null = null
    if (zonePath && existsSync(zonePath)) {
      try {
        const saved = (JSON.parse(readFileSync(zonePath, 'utf8')) as { zone?: unknown }).zone
        if (typeof saved === 'string' && isValidScheduleTimezone(saved) && saved !== 'local') zone = saved
      } catch {
        // 读不出来：当作没收到过
      }
    }
    const tasks: Task[] = []
    if (tasksPath && existsSync(tasksPath)) {
      try {
        const parsed = JSON.parse(readFileSync(tasksPath, 'utf8')) as { tasks?: Task[] }
        tasks.push(...(parsed.tasks ?? []))
      } catch {
        // 读不出来：从空开始
      }
    }
    const runs = createRuns({
      clock,
      chat: options.chat,
      inbox: options.inbox.of(principal),
      ...(dir ? { path: join(dir, 'runs.json') } : {}),
    })
    const save = () => {
      if (!tasksPath) return
      mkdirSync(dirname(tasksPath), { recursive: true })
      const tmp = `${tasksPath}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: 1, tasks }, null, 2), 'utf8')
      renameSync(tmp, tasksPath)
    }
    const setZone = (next: string) => {
      zone = next
      if (!zonePath) return
      mkdirSync(dirname(zonePath), { recursive: true })
      const tmp = `${zonePath}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: 1, zone }, null, 2), 'utf8')
      renameSync(tmp, zonePath)
    }
    const start = (task: Task, via: RunVia) => runs.start(task, via)
    const scanner = createScanner({
      now: () => clock.now(),
      tasks: () => tasks,
      markers: createFiredMarkers(dir ? join(dir, 'fired.json') : undefined),
      zone: () => zone,
      start: (task) => start(task, 'schedule') !== null,
    })
    const stopScan = clock.every(SCAN_MS, () => scanner.scan())
    const scope: Scope = {
      zone: () => zone,
      setZone,
      tasks,
      runs,
      clock,
      save,
      start,
      stop: () => {
        stopScan()
        runs.close()
      },
    }
    scopes.set(principal, scope)
    return scope
  }

  return {
    of: (principal) => scopes.get(principal) ?? open(principal),
    attach(principal, clock) {
      clocks.set(principal, clock)
      const existing = scopes.get(principal)
      if (existing) {
        existing.stop()
        scopes.delete(principal)
      }
    },
    detach(principal) {
      scopes.get(principal)?.stop()
      scopes.delete(principal)
      clocks.delete(principal)
    },
    emit(principal, event) {
      if (event !== 'backfillDone') return
      const scope = scopes.get(principal)
      if (!scope) return
      for (const task of scope.tasks)
        if (task.enabled && task.trigger.kind === 'backfillDone') scope.start(task, 'event')
    },
    close() {
      for (const scope of scopes.values()) scope.stop()
      scopes.clear()
    },
  }
}

/** 列表里的运行摘要：不带每一步的参数（可能很大），带步数。 */
const summary = (run: Run) => {
  const { steps, report: _report, ...rest } = run
  return { ...rest, stepCount: steps.length }
}

/** 回给界面的任务：带日程实际按哪个时区算、这个时区哪来的；unset 是服务没收到过用户的显示时区、用了兜底（界面标「时区未设」，#2220）。 */
const present = (task: Task, userZone: string | null) => {
  const found = taskZone(task, userZone)
  return { ...task, schedule: found ? { ...found, unset: found.source === 'fallback' } : null }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export async function routeTasks(
  service: TasksService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== TASKS_PATH && !pathname.startsWith(`${TASKS_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!service) return reply(404, { error: 'not_found' })
  const scope = service.of(principal)
  const method = request.method
  try {
    if (pathname === TASKS_PATH) {
      if (method === 'GET')
        return reply(200, {
          tasks: scope.tasks.map((task) => present(task, scope.zone())),
          runs: scope.runs.list().map(summary),
          zone: scope.zone(),
        })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const parsed = parseTask(await readJson(request, MAX_REQUEST))
      if (!parsed.ok) return reply(400, { error: 'invalid', field: parsed.field })
      if (scope.tasks.length >= MAX_TASKS) return reply(409, { error: 'too_many' })
      const task: Task = { id: randomUUID(), createdAt: scope.clock.now(), ...parsed.task }
      scope.tasks.push(task)
      scope.save()
      return reply(200, { task: present(task, scope.zone()) })
    }
    if (pathname === `${TASKS_PATH}/zone`) {
      if (method === 'GET') return reply(200, { zone: scope.zone() })
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_ZONE_REQUEST)
      const zone = isRecord(body) ? body.zone : undefined
      if (typeof zone !== 'string' || zone === 'local' || !isValidScheduleTimezone(zone))
        return reply(400, { error: 'invalid', field: 'zone' })
      const canonical = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
      scope.setZone(canonical)
      return reply(200, { zone: canonical })
    }
    if (pathname === `${TASKS_PATH}/pending`) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      return reply(200, { pending: scope.runs.pending() })
    }
    const runMatch = /^\/tasks\/runs\/([^/]+)(?:\/(stop|rerun|tool-result))?$/.exec(pathname)
    if (runMatch) {
      const run = scope.runs.get(decodeURIComponent(runMatch[1]!))
      if (!run) return reply(404, { error: 'not_found' })
      const action = runMatch[2]
      if (action === undefined)
        return method === 'GET' ? reply(200, { run }) : reply(405, { error: 'method_not_allowed' })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      if (action === 'stop') {
        scope.runs.stop(run.id)
        return reply(200, { run })
      }
      if (action === 'rerun') {
        const task = scope.tasks.find((item) => item.id === run.taskId)
        if (!task) return reply(404, { error: 'task_gone' })
        const started = scope.start(task, 'rerun')
        return started ? reply(200, { run: started }) : reply(409, { error: 'busy' })
      }
      const body = await readJson(request, MAX_REQUEST)
      if (
        !isRecord(body) ||
        typeof body.callId !== 'string' ||
        typeof body.text !== 'string' ||
        typeof body.isError !== 'boolean'
      )
        return reply(400, { error: 'invalid' })
      return scope.runs.toolResult(run.id, body.callId, { text: body.text, isError: body.isError })
        ? reply(200, { ok: true })
        : reply(404, { error: 'not_found' })
    }
    const taskMatch = /^\/tasks\/([^/]+)(?:\/(run))?$/.exec(pathname)
    if (!taskMatch) return reply(404, { error: 'not_found' })
    const at = scope.tasks.findIndex((item) => item.id === decodeURIComponent(taskMatch[1]!))
    if (at < 0) return reply(404, { error: 'not_found' })
    const task = scope.tasks[at]!
    if (taskMatch[2] === 'run') {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const started = scope.start(task, 'manual')
      return started ? reply(200, { run: started }) : reply(409, { error: 'busy' })
    }
    if (method === 'DELETE') {
      scope.tasks.splice(at, 1)
      scope.save()
      return reply(200, { ok: true })
    }
    if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
    const parsed = parseTask(await readJson(request, MAX_REQUEST))
    if (!parsed.ok) return reply(400, { error: 'invalid', field: parsed.field })
    const next: Task = { ...parsed.task, id: task.id, createdAt: task.createdAt }
    scope.tasks[at] = next
    scope.save()
    return reply(200, { task: present(next, scope.zone()) })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
