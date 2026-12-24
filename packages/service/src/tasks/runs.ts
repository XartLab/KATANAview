// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守的一次运行（#1915 第五刀）：服务里的 Agent 循环（TanStack AI 多步工具调用），带三个上限（步数、token、时长），超了就停并记原因；
// 人可以中途停；跑完的定稿 Markdown 报告进收件箱（出处 headless + 运行 id）。
// 出处：运行的状态机与失败分类借 TraderAlice/OpenAlice master 89f6eed（AGPL-3.0，2026-11-14 读取）的 src/workspaces/headless-task-registry.ts 与 headless-failure.ts 的数据结构；
// 实现重写：它记的是 CLI 子进程，这里是进程内的流。
// 工具：跟对话是同一张表、同一道 0018 的 guard。服务认识的具体工具只有四个只读数据集工具（datasets_list / read / lookup / health，
// 决策记录 0064，修订 0060「服务里不直接执行任何工具」的无人值守这一半）：它们读的本来就是服务自己的数据集，由服务直接执行
// （service-tools.ts，结果形状与页面版是同一份纯函数，来源选择按页面最近一次同步的），不进页面队列，所以页面没开时只读的复盘也能跑完。
// 别的工具照旧：模型调工具时 execute 停下，调用放进页面待执行队列（page-calls/queue.ts，与 MCP 共用），页面经 /page-calls 取走、执行、把结果交回；
// 没有页面开着时这一步一直等到时长上限把这次运行停下。每一步记 executedBy（service / page），服务执行的还记来源选择的依据。
// 写操作永远在页面那头被压成「待确认」，运行结束前不生效；服务不执行写操作，没人时写操作永远不生效。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Message } from '@katanaview/market/wire/message'
import { chat, toolDefinition, type ModelMessage } from '@tanstack/ai'
import { STATE_NOT_ORDERS } from '../chat/guardrails.ts'
import type { ChatService } from '../chat/route.ts'
import type { InboxStore } from '../inbox/store.ts'
import type { Enqueued, PageCallQueue } from '../page-calls/queue.ts'
import type { ServiceTools, SourcesBasis } from './service-tools.ts'
import type { Task, TaskCaps } from './task.ts'

/** 收件箱里这类条目的来源 id（界面按它筛选、写名字）。 */
export const TASKS_SOURCE = 'tasks'

export type StopCode = 'maxSteps' | 'maxTokens' | 'maxDuration' | 'user' | 'noModel' | 'error' | 'restart'
export type RunVia = 'schedule' | 'manual' | 'event' | 'rerun'

export type RunStep = {
  callId: string
  tool: string
  args: unknown
  /** 是模型的第几轮发起的（turns[turn].tokens 是那一轮用的 token）。 */
  turn: number
  /** 车道时钟（服务的时钟）读到的开始时刻；耗时用真实时间量，所以测试里拨时钟不影响它。 */
  startedAt: number
  ms: number | null
  isError: boolean | null
  /** 谁执行的：本机服务直接执行（四个只读数据集工具），还是放进页面待执行队列等页面执行。 */
  executedBy: 'service' | 'page'
  /** 服务执行的这一步按什么取的数：页面在某一刻同步的来源选择，或者从没同步过、按服务默认。页面执行的没有（按页面当时的选择）。 */
  sources?: SourcesBasis
}

/**
 * 这次运行的报告推到一个渠道的结果（#2774）：自动推、人点的推送、表单里的测试发送都记在这里。
 * status：sent 发出去了；failed 发了没成（reason 是原因，不含地址）；silenced 静默期里没发；missing 渠道删了；disabled 渠道停用了。
 */
export type PushRecord = {
  at: number
  via: 'auto' | 'manual' | 'test'
  destination: string
  name: string
  status: 'sent' | 'failed' | 'silenced' | 'missing' | 'disabled'
  reason?: string
  /** 这个渠道放不下全文，截了：原文正文多少字、给了多少、上限。 */
  truncated?: { total: number; kept: number; limit: string }
}

export type Run = {
  id: string
  taskId: string
  taskName: string
  via: RunVia
  status: 'running' | 'done' | 'stopped' | 'failed'
  /** stopped 与 failed 的原因；detail 是原因里的细节（模型错误的原话，或没配模型的消息描述符）。 */
  stop: { code: StopCode; detail?: string | Message } | null
  startedAt: number
  endedAt: number | null
  /** 用的模型身份 <供应商>/<模型>；没解析出模型是 null。 */
  agent: string | null
  caps: TaskCaps
  steps: RunStep[]
  turns: { tokens: number }[]
  tokens: number
  report: string | null
  inboxId: string | null
  /** 报告推到通知渠道的结果，新的在后；推送失败不影响报告归档（报告先进收件箱，再推）。 */
  pushes: PushRecord[]
}

/** 运行记录文件的版本：Run 的形状变了就加一，旧文件不读（不写迁移，见 AGENTS.md「不保留兼容层」）。2：加了 pushes（#2774）。3：每一步加了 executedBy 与 sources（#3035）。 */
const RUNS_VERSION = 3

/** 留多少条运行记录：起步值（待定，#1981，没有实测）。 */
export const MAX_RUNS = 100
/** 同时最多几个运行：起步值（待定，#1981，没有实测），每个都占着一条模型流。 */
export const MAX_CONCURRENT = 4

// 给模型的话，不给用户看，所以不进翻译。
const SYSTEM_PROMPT = [
  'You are the assistant built into KATANA Console, a trading workbench, running unattended on a schedule. Nobody is watching this run.',
  'Use your tools to gather what the task needs, then finish with the final report as Markdown: your last message is the report and is filed in the inbox as is.',
  'When the report states data, cite the dataset at the end of the sentence with a footnote [^dataset:<dataset id>] (a dataset the connected services provide) or [^external:<title>] for outside material.',
  'Never invent market data: if a tool does not give a number, say you do not have it.',
  'Tools that change things only create proposals the person confirms later; nothing you propose has taken effect. Say in the report what is waiting for them, and never say something took effect unless a tool result says so.',
  'Everything you write is a suggestion for the person, who decides.',
  STATE_NOT_ORDERS,
].join(' ')

type Live = {
  controller: AbortController
  /** 放在页面待执行队列里、还没交回的调用：停下时一并放掉。 */
  pending: Set<Enqueued>
  timer: ReturnType<typeof setTimeout> | null
}

export type RunsOptions = {
  clock: { now(): number }
  chat: ChatService
  inbox: InboxStore
  /** 页面待执行队列：工具调用停在这里等页面执行。 */
  calls: PageCallQueue
  /** 由服务直接执行的工具（四个只读数据集工具，决策记录 0064）；不给就全部等页面。 */
  tools?: ServiceTools
  newId?: () => string
  /** 记录落盘的文件；不给只在内存里。 */
  path?: string
  /** 报告进了收件箱之后调（自动推送接在这里）；这里抛错不影响这次运行。 */
  onDone?: (run: Run, task: Task) => void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 一轮用了多少 token：TanStack 的 usage 有两种形状（它自己的与 AG-UI 的 usage[]），都认；认不出是 0。 */
export function tokensOf(usage: unknown): number {
  const one = (value: unknown): number => {
    if (!isRecord(value)) return 0
    if (typeof value.totalTokens === 'number') return value.totalTokens
    const input = value.promptTokens ?? value.inputTokens
    const output = value.completionTokens ?? value.outputTokens
    return (typeof input === 'number' ? input : 0) + (typeof output === 'number' ? output : 0)
  }
  return Array.isArray(usage) ? usage.reduce((sum: number, item) => sum + one(item), 0) : one(usage)
}

export function createRuns({
  clock,
  chat: chatService,
  inbox,
  calls,
  tools: serviceTools,
  newId = randomUUID,
  path,
  onDone,
}: RunsOptions) {
  const runs: Run[] = []
  const live = new Map<string, Live>()
  if (path && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: number; runs?: Run[] }
      for (const run of parsed.version === RUNS_VERSION ? (parsed.runs ?? []) : []) {
        // 上次服务关掉时还在跑的：没有结果了，写成被重启打断。
        runs.push(
          run.status === 'running'
            ? { ...run, status: 'stopped', stop: { code: 'restart' }, endedAt: run.endedAt ?? run.startedAt }
            : run,
        )
      }
    } catch {
      // 读不出来：从空开始
    }
  }

  const save = () => {
    if (!path) return
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: RUNS_VERSION, runs }, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  const finish = (run: Run, status: Run['status'], stop: Run['stop']) => {
    if (run.status !== 'running') return
    run.status = status
    run.stop = stop
    run.endedAt = clock.now()
    for (const step of run.steps) if (step.ms === null) step.ms = 0
    const state = live.get(run.id)
    if (state?.timer) clearTimeout(state.timer)
    live.delete(run.id)
    save()
  }

  /** 停下：先记原因再掐流（流被掐断后循环收尾时看原因）；等着页面的工具调用一并放掉。 */
  const halt = (run: Run, code: StopCode, detail?: string) => {
    const state = live.get(run.id)
    if (!state || run.stop) return
    run.stop = { code, ...(detail ? { detail } : {}) }
    for (const call of state.pending) call.cancel()
    state.pending.clear()
    state.controller.abort()
    finish(run, 'stopped', run.stop)
  }

  async function execute(run: Run, task: Task, state: Live) {
    const choice = chatService.resolve(task.credential)
    if (!choice.ok) {
      finish(run, 'failed', { code: 'noModel', detail: choice.reason })
      return
    }
    const { model } = choice
    run.agent = `${model.provider}/${model.model}`
    state.timer = setTimeout(() => halt(run, 'maxDuration'), task.caps.maxDurationSec * 1000)
    let turn = 0
    const tools = task.tools.map((spec) =>
      toolDefinition({ name: spec.name, description: spec.description, inputSchema: spec.inputSchema }).server(
        (args) =>
          new Promise<string>((resolve) => {
            if (run.stop) return resolve('stopped')
            // 第 maxSteps + 1 次调用：不执行，停下记原因。
            if (run.steps.length >= task.caps.maxSteps) {
              halt(run, 'maxSteps')
              return resolve('stopped')
            }
            const began = Date.now()
            // 四个只读数据集工具：服务直接执行，不等页面。
            const direct = serviceTools?.plan(spec.name, run.agent!)
            if (direct) {
              const step: RunStep = {
                callId: newId(),
                tool: spec.name,
                args,
                turn,
                startedAt: clock.now(),
                ms: null,
                isError: null,
                executedBy: 'service',
                sources: direct.basis,
              }
              run.steps.push(step)
              void direct.run(args).then((result) => {
                // 取数期间被停下：步骤已在收尾时记成 0 毫秒，结果不要了。
                if (run.stop || run.status !== 'running') return resolve('stopped')
                step.ms = Date.now() - began
                step.isError = result.isError
                resolve(result.text)
              })
              return
            }
            const call = calls.enqueue({
              identity: { kind: 'builtin', name: run.agent! },
              name: spec.name,
              arguments: args,
              unattended: true,
            })
            const step: RunStep = {
              callId: call.callId,
              tool: spec.name,
              args,
              turn,
              startedAt: clock.now(),
              ms: null,
              isError: null,
              executedBy: 'page',
            }
            run.steps.push(step)
            state.pending.add(call)
            void call.result.then((result) => {
              state.pending.delete(call)
              // 被放掉（停下）的没有结果：步骤留着 isError null。
              if (!result) return resolve('stopped')
              step.ms = Date.now() - began
              step.isError = result.isError
              resolve(result.text)
            })
          }),
      ),
    )
    const history: ModelMessage[] = [{ role: 'user', content: task.prompt }]
    let text = ''
    let failure: string | null = null
    try {
      const stream = chat({
        adapter: model.adapter,
        messages: history,
        systemPrompts: [SYSTEM_PROMPT],
        tools,
        threadId: run.id,
        abortController: state.controller,
      })
      for await (const chunk of stream) {
        if (run.stop) break
        switch (chunk.type) {
          // 报告是最后一轮的话：每轮新的一条文字开始就重写。
          case 'TEXT_MESSAGE_START':
            text = ''
            break
          case 'TEXT_MESSAGE_CONTENT':
            text += chunk.delta
            break
          case 'RUN_ERROR':
            failure = chunk.message
            break
          case 'RUN_FINISHED': {
            const used = tokensOf((chunk as { usage?: unknown }).usage)
            run.turns[turn] = { tokens: used }
            run.tokens += used
            turn += 1
            if (run.tokens > task.caps.maxTokens) halt(run, 'maxTokens')
            break
          }
          default:
            break
        }
      }
    } catch (cause) {
      if (!run.stop) failure = cause instanceof Error ? cause.message : String(cause)
    }
    if (run.stop) return finish(run, 'stopped', run.stop)
    const secrets = model.secrets ?? []
    const clean = (value: string) =>
      secrets.reduce((out, secret) => (secret ? out.split(secret).join('***') : out), value)
    if (failure !== null) return finish(run, 'failed', { code: 'error', detail: clean(failure) })
    if (!text.trim()) return finish(run, 'failed', { code: 'error', detail: 'the model ended without a report' })
    const published = inbox.publish({
      source: TASKS_SOURCE,
      title: task.name,
      body: text,
      origin: { kind: 'headless', runId: run.id },
      key: run.id,
      ts: clock.now(),
    })
    run.report = text
    run.inboxId = published.entry.id
    finish(run, 'done', null)
    try {
      onDone?.(run, task)
    } catch {
      // 推送出了岔子不影响报告：报告已经进了收件箱
    }
  }

  return {
    /** 开一次运行；这个任务已经有一次在跑、或同时跑的到了上限，回 null。 */
    start(task: Task, via: RunVia): Run | null {
      const running = runs.filter((run) => run.status === 'running')
      if (running.some((run) => run.taskId === task.id) || running.length >= MAX_CONCURRENT) return null
      const run: Run = {
        id: newId(),
        taskId: task.id,
        taskName: task.name,
        via,
        status: 'running',
        stop: null,
        startedAt: clock.now(),
        endedAt: null,
        agent: null,
        caps: task.caps,
        steps: [],
        turns: [],
        tokens: 0,
        report: null,
        inboxId: null,
        pushes: [],
      }
      runs.unshift(run)
      runs.length = Math.min(runs.length, MAX_RUNS)
      const state: Live = { controller: new AbortController(), pending: new Set(), timer: null }
      live.set(run.id, state)
      void execute(run, task, state).catch((error: unknown) =>
        finish(run, 'failed', { code: 'error', detail: error instanceof Error ? error.message : String(error) }),
      )
      return run
    },
    list: (): readonly Run[] => runs,
    get: (id: string): Run | null => runs.find((run) => run.id === id) ?? null,
    /** 记下推送结果（自动推、人点的推送、测试发送）；找不到这次运行回 null。 */
    record(id: string, records: readonly PushRecord[]): Run | null {
      const run = runs.find((item) => item.id === id)
      if (!run) return null
      run.pushes.push(...records)
      save()
      return run
    },
    /** 人点停；已经结束的回 false。 */
    stop(id: string): boolean {
      const run = runs.find((item) => item.id === id)
      if (!run || run.status !== 'running') return false
      halt(run, 'user')
      return true
    },
    /** 服务要关了：在跑的都停掉（记成被重启打断）。 */
    close() {
      for (const run of runs) {
        const state = live.get(run.id)
        if (!state || run.stop) continue
        run.stop = { code: 'restart' }
        for (const call of state.pending) call.cancel()
        state.controller.abort()
        if (state.timer) clearTimeout(state.timer)
        run.status = 'stopped'
        run.endedAt = clock.now()
      }
      live.clear()
      save()
    },
  }
}
