// SPDX-License-Identifier: AGPL-3.0-only
// 页面待执行队列（#451，决策记录 0060 第 1 节）：服务里有些工具调用要用页面里的状态（工作区、面板、台账），服务自己执行不了，
// 就放进这个队列，开着的页面取走、经 0018 的 guard 执行、把结果交回。无人值守任务（tasks/runs.ts）与 MCP 端点（mcp/）共用这一个队列。
// 服务只转发，不判权限、不执行：队列不认识具体工具，也不看参数。
// 每个调用只交给一个窗口（take 取走就不再列）；窗口没来取就一直等到调用方设的超时（或调用方自己 cancel）。
// 页面取走一批是逐个执行的，执行前要先 begin：调用还在、没开始，就标成「开始执行」；已经超时或被取消的 begin 失败，页面跳过不执行，
// 免得调用方收到超时、重试，页面又把写操作执行一遍。超时只对没 begin 的调用生效：begin 之后不再超时，等页面交回，或调用方 cancel。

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
  /** 多久没开始执行（页面没 begin）就放弃；不给就一直等（任务有自己的时长上限）。begin 之后不再超时。 */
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
  /** 页面要开始执行这个调用：调用还在且没开始，标成「开始执行」（取消它的超时）回 true；已超时、已取消或已开始回 false，页面不执行。 */
  begin(callId: string): boolean
  /** 页面交回结果；没有这个等待中的调用回 false。 */
  deliver(callId: string, result: PageResult): boolean
  /** 页面最近一次来过（取、begin、交回都算）的时间（毫秒时间戳）；从没来过是 null。 */
  lastSeenAt(): number | null
  /** 页面在 withinMs 毫秒内来过；或者有一个调用在 runningMs 毫秒内开始执行、还没交回（慢调用执行期间页面不来取）。 */
  windowOpen(withinMs: number, runningMs: number): boolean
  /** 等着的调用数（含已取走还没交回的）。 */
  size(): number
  /** 放掉这个身份的全部调用（结果 null，同 cancel）：MCP 令牌作废时用，已排队、已开始的都不再交回（PR #2301 审查）。 */
  cancelIdentity(identity: CallIdentity): number
  /** 队列没了：等着的全部放掉（结果 null）。 */
  close(): void
}

type Entry = {
  call: PageCall
  taken: boolean
  /** 页面 begin 的时刻；还没开始是 null。 */
  begunAt: number | null
  /** 取消超时计时（begin 时用）。 */
  disarm: () => void
  settle: (result: PageResult | null) => void
}

export function createPageCallQueue({
  now = Date.now,
  newId = randomUUID,
}: { now?: () => number; newId?: () => string } = {}): PageCallQueue {
  const entries = new Map<string, Entry>()
  let lastSeen: number | null = null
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
      const disarm = () => {
        if (timer) clearTimeout(timer)
        timer = null
      }
      entries.set(callId, { call: { ...input, callId }, taken: false, begunAt: null, disarm, settle })
      if (options.timeoutMs !== undefined)
        timer = setTimeout(() => settle({ text: options.timeoutText ?? 'timed out', isError: true }), options.timeoutMs)
      return { callId, result, cancel: () => settle(null) }
    },
    take() {
      lastSeen = now()
      const fresh: PageCall[] = []
      for (const entry of entries.values())
        if (!entry.taken) {
          entry.taken = true
          fresh.push(entry.call)
        }
      return fresh
    },
    begin(callId) {
      lastSeen = now()
      const entry = entries.get(callId)
      if (!entry || entry.begunAt !== null) return false
      entry.begunAt = lastSeen
      entry.disarm()
      return true
    },
    deliver(callId, result) {
      lastSeen = now()
      const entry = entries.get(callId)
      if (!entry) return false
      entry.settle(result)
      return true
    },
    lastSeenAt: () => lastSeen,
    // 页面正在执行已开始的调用时不会再来取（运行宿主一轮做完才取下一轮），慢的读（数据集）会超过 withinMs：执行期间也算开着。
    // 只算 runningMs 之内开始的：无人值守的任务调用没有超时，页面关了它也一直挂着，不能让它把窗口一直算成开着。
    windowOpen: (withinMs, runningMs) =>
      (lastSeen !== null && now() - lastSeen <= withinMs) ||
      [...entries.values()].some((entry) => entry.begunAt !== null && now() - entry.begunAt <= runningMs),
    size: () => entries.size,
    cancelIdentity(identity) {
      let n = 0
      for (const entry of [...entries.values()])
        if (entry.call.identity.kind === identity.kind && entry.call.identity.name === identity.name) {
          entry.settle(null)
          n += 1
        }
      return n
    },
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
