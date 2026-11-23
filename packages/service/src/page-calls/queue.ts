// SPDX-License-Identifier: AGPL-3.0-only
// 页面待执行队列（#451，决策记录 0060 第 1 节）：服务里有些工具调用要用页面里的状态（工作区、面板、台账），服务自己执行不了，
// 就放进这个队列，开着的页面取走、经 0018 的 guard 执行、把结果交回。无人值守任务（tasks/runs.ts）与 MCP 端点（mcp/）共用这一个队列。
// 服务只转发，不判权限、不执行：队列不认识具体工具，也不看参数。
// 每个调用只交给一个窗口（take 取走就不再列）；窗口没来取就一直等到调用方设的超时（或调用方自己 cancel）。

import { randomUUID } from 'node:crypto'

/** 谁在调：授权键是 <kind>:<name>（决策记录 0018）。自带助手的名字是 <供应商>/<模型>，命令行 Agent 的名字是 MCP 令牌名。 */
export type CallIdentity = { kind: 'builtin' | 'cli'; name: string }

export type PageCallInput = {
  identity: CallIdentity
  /** 工具名（builtin-tools.ts 那张表的名字，如 ledger_status）。 */
  name: string
  arguments: unknown
  /** 无人值守（任务是 true，MCP 是 false）：true 时页面把「允许」压成「先问」，写操作只会变成待确认。 */
  unattended: boolean
}

/** 页面取到的样子。 */
export type PageCall = PageCallInput & { callId: string }

export type PageResult = { text: string; isError: boolean }

export type EnqueueOptions = {
  /** 多久没交回就放弃；不给就一直等（任务有自己的时长上限）。 */
  timeoutMs?: number
  /** 超时时回给调用方的话（isError）。 */
  timeoutText?: string
}

export type Enqueued = {
  callId: string
  /** 页面交回的结果；被 cancel 是 null。 */
  result: Promise<PageResult | null>
  /** 不要了：从队列里拿掉；已经被页面取走的，之后交回的结果丢掉。 */
  cancel(): void
}

export type PageCallQueue = {
  enqueue(input: PageCallInput, options?: EnqueueOptions): Enqueued
  /** 页面来取：返回还没被取走的调用并标成已取走，同时记下「页面刚来过」。 */
  take(): PageCall[]
  /** 页面交回结果；没有这个等待中的调用回 false。 */
  deliver(callId: string, result: PageResult): boolean
  /** 页面最近一次来取的时间（毫秒时间戳）；从没来过是 null。 */
  lastTakeAt(): number | null
  /** 页面在 withinMs 毫秒内来取过。 */
  windowOpen(withinMs: number): boolean
  /** 等着的调用数（含已取走还没交回的）。 */
  size(): number
  /** 队列没了：等着的全部放掉（结果 null）。 */
  close(): void
}

type Entry = {
  call: PageCall
  taken: boolean
  settle: (result: PageResult | null) => void
}

export function createPageCallQueue({
  now = Date.now,
  newId = randomUUID,
}: { now?: () => number; newId?: () => string } = {}): PageCallQueue {
  const entries = new Map<string, Entry>()
  let lastTake: number | null = null
  return {
    enqueue(input, options = {}) {
      const callId = newId()
      let timer: ReturnType<typeof setTimeout> | null = null
      let settle!: Entry['settle']
      const result = new Promise<PageResult | null>((resolve) => {
        settle = (value) => {
          if (timer) clearTimeout(timer)
          entries.delete(callId)
          resolve(value)
        }
      })
      entries.set(callId, { call: { ...input, callId }, taken: false, settle })
      if (options.timeoutMs !== undefined)
        timer = setTimeout(() => settle({ text: options.timeoutText ?? 'timed out', isError: true }), options.timeoutMs)
      return { callId, result, cancel: () => settle(null) }
    },
    take() {
      lastTake = now()
      const fresh: PageCall[] = []
      for (const entry of entries.values())
        if (!entry.taken) {
          entry.taken = true
          fresh.push(entry.call)
        }
      return fresh
    },
    deliver(callId, result) {
      const entry = entries.get(callId)
      if (!entry) return false
      entry.settle(result)
      return true
    },
    lastTakeAt: () => lastTake,
    // 页面正在执行取走的调用时不会再来取（运行宿主一轮做完才取下一轮），慢的读（数据集）会超过 withinMs：手上有没交回的也算开着。
    windowOpen: (withinMs) =>
      (lastTake !== null && now() - lastTake <= withinMs) || [...entries.values()].some((entry) => entry.taken),
    size: () => entries.size,
    close() {
      for (const entry of entries.values()) entry.settle(null)
    },
  }
}

/** 每个范围（主体，access.ts 的 Principal）一个队列：测试车道的页面只取自己车道的调用。 */
export type PageCallsService = {
  of(principal: string): PageCallQueue
  /** 范围没了（测试车道清理）。 */
  detach(principal: string): void
  close(): void
}

export function createPageCallsService(options: { now?: () => number } = {}): PageCallsService {
  const queues = new Map<string, PageCallQueue>()
  return {
    of(principal) {
      let queue = queues.get(principal)
      if (!queue) {
        queue = createPageCallQueue(options)
        queues.set(principal, queue)
      }
      return queue
    },
    detach(principal) {
      queues.get(principal)?.close()
      queues.delete(principal)
    },
    close() {
      for (const queue of queues.values()) queue.close()
      queues.clear()
    },
  }
}
