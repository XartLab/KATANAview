// SPDX-License-Identifier: AGPL-3.0-only
import { getBuiltinToolHost, sharedEndpoint } from './builtin-chat'
import { localService, type ServiceEndpoint } from './local-service'
import { log } from '../logging/log'
import { displayZone } from '../time/current'
import { ianaZoneName } from '../time/zone-core'

// 无人值守任务（#1915 第五刀）：任务与运行存在本机服务里（packages/service/src/tasks/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验）。到点由服务触发，模型循环也在服务里跑；
// 工具要用页面里的状态（工作区、台账），所以页面开着时由这里的「运行宿主」把服务等着的工具调用取走、经 0018 的 guard 执行（写一律先问）、结果交回。
// 页面没开着：工具调用等到这次运行的时长上限，运行停下并记原因（服务没开同理：不跑）。

export type TaskTrigger =
  | { kind: 'cron'; cron: string; timezone?: string; tradingDays?: 'cn' }
  | { kind: 'manual' }
  | { kind: 'afterClose' }
  | { kind: 'backfillDone' }

export type TaskCaps = { maxSteps: number; maxTokens: number; maxDurationSec: number }

export type ToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

export type TaskInput = {
  name: string
  prompt: string
  credential: string | null
  tools: ToolSpec[]
  writes: boolean
  trigger: TaskTrigger
  missed: 'catchUp' | 'skip'
  caps: TaskCaps
  enabled: boolean
}

/** 服务算出来的：这个任务的日程实际按哪个时区算、这个时区哪来的（#2220）。unset：服务没收到过用户的显示时区，用了兜底的上海。 */
export type TaskSchedule = {
  zone: string
  source: 'explicit' | 'exchange' | 'user' | 'fallback'
  unset: boolean
}

export type Task = TaskInput & { id: string; createdAt: number; schedule: TaskSchedule | null }

export type StopCode = 'maxSteps' | 'maxTokens' | 'maxDuration' | 'user' | 'noModel' | 'error' | 'restart'

export type RunStep = {
  callId: string
  tool: string
  args: unknown
  turn: number
  startedAt: number
  ms: number | null
  isError: boolean | null
}

export type Run = {
  id: string
  taskId: string
  taskName: string
  via: 'schedule' | 'manual' | 'event' | 'rerun'
  status: 'running' | 'done' | 'stopped' | 'failed'
  stop: { code: StopCode; detail?: unknown } | null
  startedAt: number
  endedAt: number | null
  agent: string | null
  caps: TaskCaps
  tokens: number
  /** 列表里只有步数；单条（get）才带每一步。 */
  stepCount: number
  steps: RunStep[]
  turns: { tokens: number }[]
  inboxId: string | null
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const num = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

function parseCaps(value: unknown): TaskCaps | null {
  if (!isRecord(value)) return null
  const { maxSteps, maxTokens, maxDurationSec } = value
  return typeof maxSteps === 'number' && typeof maxTokens === 'number' && typeof maxDurationSec === 'number'
    ? { maxSteps, maxTokens, maxDurationSec }
    : null
}

const SCHEDULE_SOURCES: readonly TaskSchedule['source'][] = ['explicit', 'exchange', 'user', 'fallback']

function parseSchedule(value: unknown): TaskSchedule | null {
  if (!isRecord(value) || typeof value.zone !== 'string') return null
  const source = SCHEDULE_SOURCES.find((item) => item === value.source)
  return source ? { zone: value.zone, source, unset: value.unset === true } : null
}

export function parseTask(value: unknown): Task | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null
  const caps = parseCaps(value.caps)
  const trigger = value.trigger
  if (!caps || !isRecord(trigger) || typeof trigger.kind !== 'string') return null
  return {
    id: value.id,
    name: value.name,
    prompt: typeof value.prompt === 'string' ? value.prompt : '',
    credential: typeof value.credential === 'string' ? value.credential : null,
    tools: Array.isArray(value.tools) ? (value.tools as ToolSpec[]) : [],
    writes: value.writes === true,
    trigger: trigger as TaskTrigger,
    missed: value.missed === 'catchUp' ? 'catchUp' : 'skip',
    caps,
    enabled: value.enabled !== false,
    createdAt: num(value.createdAt),
    schedule: parseSchedule(value.schedule),
  }
}

export function parseRun(value: unknown): Run | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.taskId !== 'string') return null
  const caps = parseCaps(value.caps)
  if (!caps) return null
  const status = value.status
  if (status !== 'running' && status !== 'done' && status !== 'stopped' && status !== 'failed') return null
  const steps = Array.isArray(value.steps) ? (value.steps as RunStep[]) : []
  const stop = isRecord(value.stop) && typeof value.stop.code === 'string' ? (value.stop as Run['stop']) : null
  return {
    id: value.id,
    taskId: value.taskId,
    taskName: typeof value.taskName === 'string' ? value.taskName : '',
    via: (['schedule', 'manual', 'event', 'rerun'] as const).find((via) => via === value.via) ?? 'manual',
    status,
    stop,
    startedAt: num(value.startedAt),
    endedAt: typeof value.endedAt === 'number' ? value.endedAt : null,
    agent: typeof value.agent === 'string' ? value.agent : null,
    caps,
    tokens: num(value.tokens),
    stepCount: typeof value.stepCount === 'number' ? value.stepCount : steps.length,
    steps,
    turns: Array.isArray(value.turns) ? (value.turns as Run['turns']) : [],
    inboxId: typeof value.inboxId === 'string' ? value.inboxId : null,
  }
}

/** zone：服务收到的用户显示时区（IANA 名），没收到过是 null。 */
export type TasksView = { tasks: Task[]; runs: Run[]; zone: string | null }
export type TaskResult<T> = { ok: true; value: T } | { ok: false; field?: string; status: number }

export function createTasksClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  const json = async (res: Response): Promise<unknown> => res.json().catch(() => null)
  const send = async <T>(
    path: string,
    init: RequestInit,
    read: (data: Record<string, unknown>) => T | null,
  ): Promise<TaskResult<T>> => {
    const res = await call(path, init)
    if (!res) return { ok: false, status: 0 }
    const data = await json(res)
    if (res.ok && isRecord(data)) {
      const value = read(data)
      if (value !== null) return { ok: true, value }
    }
    return {
      ok: false,
      status: res.status,
      ...(isRecord(data) && typeof data.field === 'string' ? { field: data.field } : {}),
    }
  }
  const body = (input: TaskInput) => JSON.stringify(input)
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async list(): Promise<TasksView | null> {
      const res = await call('/tasks')
      const data = res?.ok ? await json(res) : null
      if (!isRecord(data) || !Array.isArray(data.tasks) || !Array.isArray(data.runs)) return null
      return {
        tasks: data.tasks.flatMap((task) => parseTask(task) ?? []),
        runs: data.runs.flatMap((run) => parseRun(run) ?? []),
        zone: typeof data.zone === 'string' ? data.zone : null,
      }
    },
    create: (input: TaskInput) => send('/tasks', { method: 'POST', body: body(input) }, (data) => parseTask(data.task)),
    update: (id: string, input: TaskInput) =>
      send(`/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: body(input) }, (data) => parseTask(data.task)),
    /** 把用户的显示时区（IANA 名）交给服务：没写时区的定时任务按它算（#2220）。 */
    setZone: (zone: string) =>
      send('/tasks/zone', { method: 'PUT', body: JSON.stringify({ zone }) }, (data) =>
        typeof data.zone === 'string' ? data.zone : null,
      ),
    remove: (id: string) =>
      send(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }, (data) => (data.ok === true ? true : null)),
    run: (id: string) =>
      send(`/tasks/${encodeURIComponent(id)}/run`, { method: 'POST', body: '{}' }, (data) => parseRun(data.run)),
    get: (runId: string) =>
      send(`/tasks/runs/${encodeURIComponent(runId)}`, { method: 'GET' }, (data) => parseRun(data.run)),
    stop: (runId: string) =>
      send(`/tasks/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST', body: '{}' }, (data) =>
        parseRun(data.run),
      ),
    rerun: (runId: string) =>
      send(`/tasks/runs/${encodeURIComponent(runId)}/rerun`, { method: 'POST', body: '{}' }, (data) =>
        parseRun(data.run),
      ),
    pending: async () => {
      const res = await call('/tasks/pending')
      const data = res?.ok ? await json(res) : null
      return isRecord(data) && Array.isArray(data.pending)
        ? data.pending.flatMap((item) =>
            isRecord(item) &&
            typeof item.runId === 'string' &&
            typeof item.callId === 'string' &&
            typeof item.agent === 'string' &&
            typeof item.name === 'string'
              ? [{ runId: item.runId, callId: item.callId, agent: item.agent, name: item.name, args: item.arguments }]
              : [],
          )
        : []
    },
    /** 这条凭据（null 是环境变量那条）对应的模型身份 <供应商>/<模型>；没配好是 undefined。写工具要按它的权限列。 */
    async agent(credential: string | null): Promise<string | undefined> {
      const res = await call(credential ? `/chat/status?credential=${encodeURIComponent(credential)}` : '/chat/status')
      const data = res?.ok ? await json(res) : null
      return isRecord(data) && data.available === true && typeof data.provider === 'string'
        ? `${data.provider}/${String(data.model)}`
        : undefined
    },
    toolResult: (runId: string, callId: string, result: { text: string; isError: boolean }) =>
      call(`/tasks/runs/${encodeURIComponent(runId)}/tool-result`, {
        method: 'POST',
        body: JSON.stringify({ callId, ...result }),
      }),
  }
}

export const tasksClient = createTasksClient()

/** 运行宿主每隔多久问一次服务有没有等着的工具调用：起步值（待定，#1981，没有实测），本机往返一两毫秒。 */
export const HOST_POLL_MS = 1000

/**
 * 把用户的显示时区（0023 的全局偏好）交给本机服务，没写时区的定时任务按它算（#2220）。返回一个函数：每次问它，
 * 当前显示时区或服务（地址、token）跟上一次交过的不同就交一遍，相同什么也不做。服务换了（重启、换端口）或时区改了都靠这一个比较跟上，
 * 不另订阅；服务认不得这个时区（400）也记成交过，不每秒重试；没连上（status 0）下一次再试。
 */
export function createZoneSync(client = tasksClient): () => Promise<void> {
  let sent: string | null = null
  return async () => {
    const at = localService.endpoint()
    if (!at) return
    const zone = ianaZoneName(displayZone())
    const key = `${at.url}\n${at.token}\n${zone}`
    if (key === sent) return
    const result = await client.setZone(zone)
    if (result.ok || result.status === 400) sent = key
  }
}

/**
 * 运行宿主：把服务里无人值守运行等着的工具调用取走，经工具宿主（agent/builtin-tools.ts，0018 的 guard）执行，结果交回。
 * 无人值守的调用一律带 unattended：「允许」压成「先问」，写操作只会变成待确认。同一个调用只执行一次。
 */
export function startRunHost(client = tasksClient, interval = HOST_POLL_MS): () => void {
  const handled = new Set<string>()
  const syncZone = createZoneSync(client)
  let busy = false
  const tick = async () => {
    // 没连上服务就不问：这里不去触发服务的发现（别的界面开着它才有）。
    if (busy || !localService.endpoint()) return
    busy = true
    try {
      await syncZone()
      const host = getBuiltinToolHost()
      for (const call of await client.pending()) {
        if (handled.has(call.callId)) continue
        handled.add(call.callId)
        const args = isRecord(call.args) && Array.isArray(call.args.args) ? call.args.args : []
        const result = host
          ? await host.run(call.agent, call.name, args, { unattended: true })
          : { text: 'no tools are available in this page', isError: true }
        await client.toolResult(call.runId, call.callId, result)
      }
    } catch (error) {
      log.warn(
        'connections.agent',
        `无人值守运行的工具调用没处理好：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), interval)
  return () => clearInterval(timer)
}
