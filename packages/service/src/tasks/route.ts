// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守任务的 HTTP 接口（#1915 第五刀），只给 ui 角色（agent 角色一律 403：任务是界面的事）：
//   GET    /tasks                          {tasks: [...], runs: [...摘要，新的在前]}
//   POST   /tasks                          {name, prompt, credential?, tools?, writes?, trigger, missed, caps: {maxSteps, maxTokens, maxDurationSec}, enabled?} → {task}；上限三项必填、没有默认值；400 {error: 'invalid', field}
//   PUT    /tasks/<id>                     同上，整个替换 → {task}
//   DELETE /tasks/<id>                     → {ok: true}（运行记录留着）
//   POST   /tasks/<id>/run                 手动跑一次 → {run}；这个任务已经在跑 409
//   GET    /tasks/runs/<id>                {run}（带每一步）
//   POST   /tasks/runs/<id>/stop           人点停 → {run}
//   POST   /tasks/runs/<id>/rerun          按当时的任务再跑一次 → {run}
//   POST   /tasks/runs/<id>/push           {channels: [渠道 id], test?: true} 把这次的报告推一次（人点的推送 / 表单里的测试发送），等各渠道有结果 → {run}（结果在 run.pushes）
//   POST   /tasks/runs/<id>/preview        {channels: [渠道 id], taskName?} 按渠道排好的消息，不发 → {messages: [{id, name, preset, body, truncated}]}
//   PUT    /tasks/dataset-sources          页面同步来源选择（service-tools.ts 的 DatasetSourcesSnapshot）→ {syncedAt}；形状不对 400 {error: 'invalid', field: 'body'}
//   GET    /tasks/dataset-sources          {synced}：最近一次同步，从没同步过是 null
//   两个推送接口：这次没有报告 409 no_report；没有通知渠道（测试车道）503 no_channels。GET /tasks 另带 channels（可选的通知渠道，不含地址）与 pushAvailable。
// 完成后推送（#2774）：任务的 push.mode 为 auto 时，报告进收件箱之后经通知路由推到 push.channels（report-push.ts），结果记在运行上。
// 运行里的四个只读数据集工具由服务直接执行，按页面最近一次同步的来源选择取数（service-tools.ts，决策记录 0064）；
// 别的工具调用放进页面待执行队列，页面经 /page-calls 取走与交回（page-calls/route.ts）。
// 服务没开时不跑：任务只在这个进程里被调度；开服务时错过的定时按任务的策略补一次或跳过（scheduler.ts）。过的关同别的接口：Host、Origin、Bearer token。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Role } from '@katanaview/market/wire/trading'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { ChatService } from '../chat/route.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { InboxService } from '../inbox/route.ts'
import type { PageCallsService } from '../page-calls/queue.ts'
import { systemClock, type SourceScope } from '../sources.ts'
import { createFiredMarkers } from './fired-marker.ts'
import type { ReportChannels } from '../monitor/service.ts'
import { createReportPusher, type ReportPusher } from './report-push.ts'
import { createRuns, type Run, type RunVia } from './runs.ts'
import { createScanner } from './scheduler.ts'
import {
  createDatasetSourcesStore,
  createServiceTools,
  parseDatasetSources,
  type DatasetSourcesStore,
} from './service-tools.ts'
import { MAX_NAME, MAX_PROMPT, MAX_TASKS, MAX_TOOLS, parsePush, parseTask, type Task } from './task.ts'

export const TASKS_PATH = '/tasks'
/** 请求体上限：提示词与工具声明，起步值（待定，#1981）。 */
const MAX_REQUEST = MAX_PROMPT + MAX_TOOLS * 8192 + 16 * 1024
/** 扫描间隔：每秒一次（起步值，待定，#1981；比一分钟的「按时」窗口小得多）。 */
export const SCAN_MS = 1000
/** 任务文件的版本：Task 的形状变了就加一，旧文件不读（不写迁移，见 AGENTS.md「不保留兼容层」）。2：加了 push（#2774）。 */
export const TASKS_VERSION = 2
const MAX_PUSH_REQUEST = 4096
/** 来源选择的请求体上限：几张表（可信度按数据集一条、组件按形状一张），实际几 KB；起步值，待定（#1981）。 */
const MAX_SOURCES_REQUEST = 256 * 1024
export const DATASET_SOURCES_PATH = `${TASKS_PATH}/dataset-sources`

/** 事件触发：来自服务里别的东西（仓库回补跑完）。 */
export type TaskEvent = 'backfillDone'

type Scope = {
  tasks: Task[]
  runs: ReturnType<typeof createRuns>
  clock: ServiceClock
  stop: () => void
  save: () => void
  start: (task: Task, via: RunVia) => Run | null
  pusher: ReportPusher
  datasetSources: DatasetSourcesStore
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
  /** 运行里的工具调用停在这里等页面执行（与 MCP 共用）。 */
  calls: PageCallsService
  /** 报告推送用的通知渠道（监控服务的 reports）；没有（测试车道、没起监控）就不能推。在调用时才取：监控服务比任务服务晚造。 */
  channels?: (principal: Principal) => ReportChannels | null
  /** 这个范围的数据源（四个只读数据集工具由服务直接执行时取数用）；不给就全部工具都等页面。在调用时才取：数据源中心可能比任务服务晚造。 */
  sources?: (principal: Principal) => SourceScope | null
}): TasksService {
  const scopes = new Map<Principal, Scope>()
  const clocks = new Map<Principal, ServiceClock>()

  function open(principal: Principal): Scope {
    const clock = clocks.get(principal) ?? systemClock
    const dir = principal === MAIN_PRINCIPAL && options.dataDir ? join(options.dataDir, 'tasks') : undefined
    const tasksPath = dir ? join(dir, 'tasks.json') : undefined
    const tasks: Task[] = []
    if (tasksPath && existsSync(tasksPath)) {
      try {
        const parsed = JSON.parse(readFileSync(tasksPath, 'utf8')) as { version?: number; tasks?: Task[] }
        if (parsed.version === TASKS_VERSION) tasks.push(...(parsed.tasks ?? []))
      } catch {
        // 读不出来：从空开始
      }
    }
    const pusher = createReportPusher(() => options.channels?.(principal) ?? null)
    const datasetSources = createDatasetSourcesStore(dir ? join(dir, 'dataset-sources.json') : undefined)
    const sources = options.sources
    const runs = createRuns({
      clock,
      chat: options.chat,
      inbox: options.inbox.of(principal),
      calls: options.calls.of(principal),
      ...(sources ? { tools: createServiceTools(() => sources(principal), datasetSources) } : {}),
      ...(dir ? { path: join(dir, 'runs.json') } : {}),
      // 报告已经进了收件箱：按任务的设置自动推，结果记在运行上；推送失败不影响归档。
      onDone: (run, task) => {
        if (task.push.mode !== 'auto') return
        void pusher
          .push(run, task.name, task.push.channels, 'auto')
          .then((records) => {
            if (records) runs.record(run.id, records)
          })
          .catch(() => {})
      },
    })
    const save = () => {
      if (!tasksPath) return
      mkdirSync(dirname(tasksPath), { recursive: true })
      const tmp = `${tasksPath}.tmp`
      writeFileSync(tmp, JSON.stringify({ version: TASKS_VERSION, tasks }, null, 2), 'utf8')
      renameSync(tmp, tasksPath)
    }
    const start = (task: Task, via: RunVia) => runs.start(task, via)
    const scanner = createScanner({
      now: () => clock.now(),
      tasks: () => tasks,
      markers: createFiredMarkers(dir ? join(dir, 'fired.json') : undefined),
      start: (task) => start(task, 'schedule') !== null,
    })
    const stopScan = clock.every(SCAN_MS, () => scanner.scan())
    const scope: Scope = {
      tasks,
      runs,
      clock,
      save,
      start,
      pusher,
      datasetSources,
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
  return { ...rest, stepCount: steps.length, hasReport: run.report !== null }
}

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
          tasks: scope.tasks,
          runs: scope.runs.list().map(summary),
          channels: scope.pusher.channels(),
          pushAvailable: scope.pusher.available(),
        })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const parsed = parseTask(await readJson(request, MAX_REQUEST))
      if (!parsed.ok) return reply(400, { error: 'invalid', field: parsed.field })
      if (scope.tasks.length >= MAX_TASKS) return reply(409, { error: 'too_many' })
      const task: Task = { id: randomUUID(), createdAt: scope.clock.now(), ...parsed.task }
      scope.tasks.push(task)
      scope.save()
      return reply(200, { task })
    }
    if (pathname === DATASET_SOURCES_PATH) {
      if (method === 'GET') return reply(200, { synced: scope.datasetSources.get() })
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const snapshot = parseDatasetSources(await readJson(request, MAX_SOURCES_REQUEST))
      if (!snapshot) return reply(400, { error: 'invalid', field: 'body' })
      return reply(200, { syncedAt: scope.datasetSources.set(snapshot, scope.clock.now()).syncedAt })
    }
    const runMatch = /^\/tasks\/runs\/([^/]+)(?:\/(stop|rerun|push|preview))?$/.exec(pathname)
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
      if (action === 'push' || action === 'preview') {
        const body = await readJson(request, MAX_PUSH_REQUEST)
        const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
        // 渠道清单的检查同任务的推送设置（parsePush）：不重复、不超过上限、至少一个。
        const push = parsePush({ mode: 'auto', channels: raw.channels })
        if (!push) return reply(400, { error: 'invalid', field: 'channels' })
        if (run.report === null) return reply(409, { error: 'no_report' })
        if (!scope.pusher.available()) return reply(503, { error: 'no_channels' })
        const taskName =
          typeof raw.taskName === 'string' && raw.taskName.trim() !== ''
            ? raw.taskName.trim().slice(0, MAX_NAME)
            : run.taskName
        if (action === 'preview')
          return reply(200, { messages: scope.pusher.preview(run, taskName, push.channels) ?? [] })
        const records = await scope.pusher.push(run, taskName, push.channels, raw.test === true ? 'test' : 'manual')
        return reply(200, { run: (records && scope.runs.record(run.id, records)) ?? run })
      }
      const task = scope.tasks.find((item) => item.id === run.taskId)
      if (!task) return reply(404, { error: 'task_gone' })
      const started = scope.start(task, 'rerun')
      return started ? reply(200, { run: started }) : reply(409, { error: 'busy' })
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
    return reply(200, { task: next })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
