// SPDX-License-Identifier: AGPL-3.0-only
import { getBuiltinToolHost, sharedEndpoint, type ToolCaller } from '../agent/builtin-chat'
import { localService, type ServiceEndpoint } from '../service/local-service'
import { log } from '../../logging/log'

// 无人值守任务（#1915 第五刀）：任务与运行存在本机服务里（packages/service/src/tasks/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验）。到点由服务触发，模型循环也在服务里跑；
// 四个只读数据集工具由服务直接执行（决策记录 0064），按页面同步过去的来源选择取数（agent/dataset-sources-sync.ts 经 syncDatasetSources 同步）；
// 别的工具要用页面里的状态（工作区、台账），所以页面开着时由这里的「运行宿主」把服务等着的工具调用取走、经 0018 的 guard 执行（写一律先问）、结果交回。
// 页面没开着：等页面的那一步一直等到这次运行的时长上限，运行停下并记原因（服务没开同理：不跑）。
// 等页面执行的调用在服务的页面待执行队列里（packages/service/src/page-calls/），任务与 MCP 端点（#451，决策记录 0060）共用：GET /page-calls 取走、POST /page-calls/<id>/result 交回；
// 每个调用带身份（自带助手 builtin:<供应商>/<模型>，MCP 来的命令行 Agent cli:<令牌名>）与是否无人值守。

export type TaskTrigger =
  | { kind: 'cron'; cron: string; timezone?: string; tradingDays?: 'cn' }
  | { kind: 'manual' }
  | { kind: 'afterClose' }
  | { kind: 'backfillDone' }

export type TaskCaps = { maxSteps: number; maxTokens: number; maxDurationSec: number }

/** 完成后推送（#2774）：off 不推；auto 报告归档后推到 channels（通知渠道的 id）。关掉时选过的渠道留着。 */
export type TaskPush = { mode: 'off' | 'auto'; channels: string[] }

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
  push: TaskPush
  enabled: boolean
}

export type Task = TaskInput & { id: string; createdAt: number }

export type StopCode = 'maxSteps' | 'maxTokens' | 'maxDuration' | 'user' | 'noModel' | 'error' | 'restart'

/** 服务执行的那一步按什么取的数：页面在 syncedAt 那一刻同步的来源选择，或者从没同步过、按服务默认（服务的 tasks/service-tools.ts）。 */
export type SourcesBasis = { kind: 'page'; syncedAt: number } | { kind: 'default' }

export type RunStep = {
  callId: string
  tool: string
  args: unknown
  turn: number
  startedAt: number
  ms: number | null
  isError: boolean | null
  /** 谁执行的：本机服务直接执行（四个只读数据集工具），还是页面执行。 */
  executedBy: 'service' | 'page'
  sources?: SourcesBasis
}

/**
 * 同步给服务的来源选择与读数据集要的几张表（服务的 tasks/service-tools.ts 的 DatasetSourcesSnapshot）：
 * 开着的连接、要开着才能取的自定义数据源、「数据集来源」的选择、显示时区、数据集可信度、形状能画的组件、连接名、被拒「读界面状态」的自带助手。
 */
export type DatasetSourcesSnapshot = {
  open: string[]
  gated: string[]
  choices: Record<string, string>
  zone: string
  trust: Record<string, 'platform' | 'external'>
  views: Record<string, string[]>
  names: Record<string, string>
  denied: string[]
}

/** 报告推到一个渠道的结果（服务的 tasks/runs.ts PushRecord）。 */
export type PushRecord = {
  at: number
  via: 'auto' | 'manual' | 'test'
  destination: string
  name: string
  status: 'sent' | 'failed' | 'silenced' | 'missing' | 'disabled'
  reason?: string
  truncated?: { total: number; kept: number; limit: string }
}

/** 可选的推送渠道（「设置 › 推送渠道」里配的，不含地址）。preset 不限于已知的几种：新加的预设合进来自动能选。 */
export type PushChannel = { id: string; name: string; preset: string; enabled: boolean; host: string | null }

/** 预览：按一个渠道排好的消息（不发）。 */
export type PushPreview = {
  id: string
  name: string
  preset: string
  body: unknown
  truncated: { total: number; kept: number; limit: string } | null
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
  /** 这次有报告（推送、预览要用）。 */
  hasReport: boolean
  pushes: PushRecord[]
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
    push: parsePush(value.push),
    enabled: value.enabled !== false,
    createdAt: num(value.createdAt),
  }
}

function parsePush(value: unknown): TaskPush {
  if (!isRecord(value) || !Array.isArray(value.channels)) return { mode: 'off', channels: [] }
  return {
    mode: value.mode === 'auto' ? 'auto' : 'off',
    channels: value.channels.filter((id): id is string => typeof id === 'string'),
  }
}

const PUSH_STATUS = ['sent', 'failed', 'silenced', 'missing', 'disabled'] as const
const PUSH_VIA = ['auto', 'manual', 'test'] as const

function parsePushRecord(value: unknown): PushRecord | null {
  if (!isRecord(value) || typeof value.destination !== 'string' || typeof value.name !== 'string') return null
  const status = PUSH_STATUS.find((item) => item === value.status)
  const via = PUSH_VIA.find((item) => item === value.via)
  if (!status || !via) return null
  const cut = value.truncated
  return {
    at: num(value.at),
    via,
    destination: value.destination,
    name: value.name,
    status,
    ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
    ...(isRecord(cut) && typeof cut.total === 'number' && typeof cut.kept === 'number' && typeof cut.limit === 'string'
      ? { truncated: { total: cut.total, kept: cut.kept, limit: cut.limit } }
      : {}),
  }
}

function parseChannel(value: unknown): PushChannel | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null
  return {
    id: value.id,
    name: value.name,
    preset: typeof value.preset === 'string' ? value.preset : '',
    enabled: value.enabled !== false,
    host: typeof value.host === 'string' ? value.host : null,
  }
}

function parseStep(value: unknown): RunStep | null {
  if (!isRecord(value) || typeof value.callId !== 'string' || typeof value.tool !== 'string') return null
  const sources = value.sources
  return {
    callId: value.callId,
    tool: value.tool,
    args: value.args,
    turn: num(value.turn),
    startedAt: num(value.startedAt),
    ms: typeof value.ms === 'number' ? value.ms : null,
    isError: typeof value.isError === 'boolean' ? value.isError : null,
    executedBy: value.executedBy === 'service' ? 'service' : 'page',
    ...(isRecord(sources) && sources.kind === 'page' && typeof sources.syncedAt === 'number'
      ? { sources: { kind: 'page' as const, syncedAt: sources.syncedAt } }
      : isRecord(sources) && sources.kind === 'default'
        ? { sources: { kind: 'default' as const } }
        : {}),
  }
}

export function parseRun(value: unknown): Run | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.taskId !== 'string') return null
  const caps = parseCaps(value.caps)
  if (!caps) return null
  const status = value.status
  if (status !== 'running' && status !== 'done' && status !== 'stopped' && status !== 'failed') return null
  const steps = Array.isArray(value.steps) ? value.steps.flatMap((step) => parseStep(step) ?? []) : []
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
    hasReport: value.hasReport === true || typeof value.report === 'string',
    pushes: Array.isArray(value.pushes) ? value.pushes.flatMap((item) => parsePushRecord(item) ?? []) : [],
  }
}

/** 服务里等页面执行的一个调用。 */
export type PageCall = { callId: string; caller: ToolCaller; name: string; args: unknown; unattended: boolean }

export type TasksView = {
  tasks: Task[]
  runs: Run[]
  /** 可选的通知渠道；pushAvailable 为 false 是这个服务范围没有通知渠道（测试车道）。 */
  channels: PushChannel[]
  pushAvailable: boolean
}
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
          ...(init.headers as Record<string, string> | undefined),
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
        channels: Array.isArray(data.channels) ? data.channels.flatMap((item) => parseChannel(item) ?? []) : [],
        pushAvailable: data.pushAvailable === true,
      }
    },
    create: (input: TaskInput) => send('/tasks', { method: 'POST', body: body(input) }, (data) => parseTask(data.task)),
    update: (id: string, input: TaskInput, idempotencyKey?: string) =>
      send(
        `/tasks/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: body(input),
          ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
        },
        (data) => parseTask(data.task),
      ),
    remove: (id: string, idempotencyKey?: string) =>
      send(
        `/tasks/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
        },
        (data) => (data.ok === true ? true : null),
      ),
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
    /** 把这次的报告推到选的渠道（test：表单里的「测试发送」）；等各渠道有结果才回，结果在 run.pushes。 */
    push: (runId: string, channels: readonly string[], test = false) =>
      send(
        `/tasks/runs/${encodeURIComponent(runId)}/push`,
        { method: 'POST', body: JSON.stringify({ channels, ...(test ? { test: true } : {}) }) },
        (data) => parseRun(data.run),
      ),
    /** 按渠道排好的消息，不发；taskName 是表单里正在改的名字（标题用它）。 */
    preview: (runId: string, channels: readonly string[], taskName?: string) =>
      send(
        `/tasks/runs/${encodeURIComponent(runId)}/preview`,
        { method: 'POST', body: JSON.stringify({ channels, ...(taskName ? { taskName } : {}) }) },
        (data): PushPreview[] | null =>
          Array.isArray(data.messages)
            ? data.messages.flatMap((item): PushPreview[] =>
                isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string'
                  ? [
                      {
                        id: item.id,
                        name: item.name,
                        preset: typeof item.preset === 'string' ? item.preset : '',
                        body: item.body,
                        truncated: isRecord(item.truncated)
                          ? (item.truncated as NonNullable<PushPreview['truncated']>)
                          : null,
                      },
                    ]
                  : [],
              )
            : null,
      ),
    /** 取走服务里等页面执行的调用（每个调用只交给一个窗口）；读不到是空。 */
    pageCalls: async (): Promise<PageCall[]> => {
      const res = await call('/page-calls')
      const data = res?.ok ? await json(res) : null
      return isRecord(data) && Array.isArray(data.calls)
        ? data.calls.flatMap((item) =>
            isRecord(item) &&
            typeof item.callId === 'string' &&
            typeof item.name === 'string' &&
            isRecord(item.identity) &&
            (item.identity.kind === 'builtin' || item.identity.kind === 'cli') &&
            typeof item.identity.name === 'string'
              ? [
                  {
                    callId: item.callId,
                    caller: { kind: item.identity.kind, name: item.identity.name },
                    name: item.name,
                    args: item.arguments,
                    unattended: item.unattended === true,
                  },
                ]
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
    /** 把来源选择同步给服务（PUT /tasks/dataset-sources）：无人值守运行里服务直接执行的数据集工具按它取数。回 null 是没连上。 */
    syncDatasetSources: async (snapshot: DatasetSourcesSnapshot): Promise<{ status: number } | null> => {
      const res = await call('/tasks/dataset-sources', { method: 'PUT', body: JSON.stringify(snapshot) })
      return res ? { status: res.status } : null
    },
    /** 把当前的工具说明交给服务（PUT /mcp/tools）：MCP 的 tools/list 回它，页面没开时也回得出。回 null 是没连上。 */
    publishTools: async (tools: readonly ToolSpec[]): Promise<{ status: number } | null> => {
      const res = await call('/mcp/tools', { method: 'PUT', body: JSON.stringify({ tools }) })
      return res ? { status: res.status } : null
    },
    /** 要开始执行这个调用了：服务说行（200）才执行；调用已超时、被调用方取消（404）或没连上，页面不执行（0060 第 1 节）。 */
    pageCallBegin: async (callId: string): Promise<boolean> =>
      (await call(`/page-calls/${encodeURIComponent(callId)}/begin`, { method: 'POST', body: '{}' }))?.ok === true,
    pageCallResult: (callId: string, result: { text: string; isError: boolean }) =>
      call(`/page-calls/${encodeURIComponent(callId)}/result`, { method: 'POST', body: JSON.stringify(result) }),
  }
}

export const tasksClient = createTasksClient()

/** 运行宿主每隔多久问一次服务有没有等着的工具调用：起步值（待定，#1981，没有实测），本机往返一两毫秒。 */
export const HOST_POLL_MS = 1000

/**
 * 运行宿主：把服务里等页面执行的工具调用（无人值守的运行，以及 MCP 端点来的）取走，经工具宿主（agent/builtin-tools.ts，0018 的 guard）按调用带的身份执行，结果交回。
 * 每个调用执行前先 begin（服务回 200 才执行）。无人值守的调用（任务）带 unattended：「允许」压成「先问」，写操作只会变成待确认；MCP 来的不带，按这个 Agent 的权限走。同一个调用只执行一次。
 */
export function startRunHost(client = tasksClient, interval = HOST_POLL_MS): () => void {
  const handled = new Set<string>()
  let busy = false
  // 工具说明交过了没有：2xx 算交过；老版本服务没有这个接口，回 404 也不再重试；没连上、400（形状不对，可能是页面刚换版本）、5xx 下一轮重交。
  let published: string | null = null
  const tick = async () => {
    // 没连上服务就不问：这里不去触发服务的发现（别的界面开着它才有）。
    const endpoint = localService.endpoint()
    if (busy || !endpoint) return
    busy = true
    try {
      const host = getBuiltinToolHost()
      // 按「这次服务 + 这份说明」记：服务重启（token 变了）或页面换了版本（说明变了）都重交。
      const specs = host?.allSpecs()
      const key = specs ? `${endpoint.token}\n${JSON.stringify(specs)}` : null
      if (specs && published !== key) {
        const sent = await client.publishTools(specs)
        if (sent && ((sent.status >= 200 && sent.status < 300) || sent.status === 404)) published = key
      }
      for (const call of await client.pageCalls()) {
        if (handled.has(call.callId)) continue
        handled.add(call.callId)
        // 执行前先问服务：调用可能已经超时或被调用方取消，再执行一遍写操作会和调用方的重试叠在一起。
        if (!(await client.pageCallBegin(call.callId))) continue
        const args = isRecord(call.args) && Array.isArray(call.args.args) ? call.args.args : []
        // 按调用接住执行时的异常（如 Agent 登记满了，gate.ts 的 connect 抛错）：已 begin 的调用要有结果，同批后面的调用照常执行；
        // 服务已把整批标为取走，跳出这一轮的话它们再也不会回来（PR #2301 审查）。
        let result: { text: string; isError: boolean }
        try {
          result = host
            ? await host.run(call.caller, call.name, args, { unattended: call.unattended })
            : { text: 'no tools are available in this page', isError: true }
        } catch (error) {
          result = { text: error instanceof Error ? error.message : String(error), isError: true }
        }
        // 交回失败（没连上、5xx）再交一次：begin 之后服务不再超时，交不回的话 MCP 调用方要等自己的超时、任务要等时长上限（PR #2301 审查）。
        // 404 是调用已经没了（被取消），不重交。
        const sent = await client.pageCallResult(call.callId, result)
        if (!sent || sent.status >= 500) await client.pageCallResult(call.callId, result)
      }
    } catch (error) {
      log.warn(
        'connections.agent',
        `页面待执行的工具调用没处理好：${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), interval)
  return () => clearInterval(timer)
}
