// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守任务的定义（#1915 第五刀）：存在本机服务里（不是工作区文件里，OpenAlice 的 schedule/declaration.ts 那套不要）。
// 一个任务 = 名称、提示词、用哪条模型凭据、能用哪些工具（默认只读）、触发方式、错过了怎么办、三个上限。
// 上限（最多几步、最多多少 token、最长多久）是必填项，没有默认值（用户 2026-11-14 在 #1915 第五刀定：数字由用户填，不替他猜）；
// 下面各个 MAX_* 只是挡明显写错的数（起步值，待定，#1981，没有实测）。

import type { ChatToolSpec } from '../chat/engine.ts'
import { scheduleValidationError, type Schedule } from './schedule-expr.ts'

export type TaskTrigger =
  /** tradingDays: 'cn' 是只在 A 股交易日（沪深休市日历，按 timezone 的日期，没写时区按上海）跑；休市日那一次直接跳过，不补。 */
  | { kind: 'cron'; cron: string; timezone?: string; tradingDays?: 'cn' }
  | { kind: 'manual' }
  /** 收盘后：周一到周五 15:05（上海），休市日（沪深休市日历，表到 2027 年，2027 年是按国务院放假安排预排、待交易所公告核对；表外的年份只排除周末）不跑。 */
  | { kind: 'afterClose' }
  /** 仓库回补跑完（成功或有跳过都算跑完）。 */
  | { kind: 'backfillDone' }

export type TaskCaps = { maxSteps: number; maxTokens: number; maxDurationSec: number }

/**
 * 完成后推送（#2774，TSP R06）：off 不推；auto 是报告归档后推到 channels（通知渠道的 id，监控里「通知渠道」配的那些）。
 * 关掉时选过的渠道留着，再打开不用重选。比 TSP 的全局一个开关细：每个任务自己选推不推、推到哪。
 */
export type TaskPush = { mode: 'off' | 'auto'; channels: string[] }

export type Task = {
  id: string
  name: string
  prompt: string
  /** 模型凭据的 slug；null 是服务环境变量那条。 */
  credential: string | null
  /** 创建任务时页面交来的工具声明（页面按平台函数表生成；服务不认识具体工具，工具在页面里经 0018 的 guard 执行）。 */
  tools: ChatToolSpec[]
  /** 列进来的工具里有写工具：写只会变成待确认，不会直接生效。 */
  writes: boolean
  trigger: TaskTrigger
  /** 开服务时发现错过了一次定时：补跑一次，还是跳过。 */
  missed: 'catchUp' | 'skip'
  caps: TaskCaps
  push: TaskPush
  enabled: boolean
  createdAt: number
}

export const MAX_TASKS = 50
export const MAX_NAME = 80
export const MAX_PROMPT = 20_000
export const MAX_TOOLS = 64
/** 一个任务最多推几个渠道：通知渠道本身最多 10 个（alerts/store.ts 的 MAX_DESTINATIONS），这里不另定数。 */
export const MAX_PUSH_CHANNELS = 10
const CHANNEL_ID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_TEXT = 4096
const MAX_STEPS = 500
const MAX_TOKENS = 20_000_000
const MAX_DURATION_SEC = 24 * 3600
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/
export const CREDENTIAL_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/

/** 收盘后触发的日程（起步值：A 股 15:00 收盘后留 5 分钟）。 */
export const AFTER_CLOSE: Extract<Schedule, { kind: 'cron' }> = {
  kind: 'cron',
  cron: '5 15 * * 1-5',
  timezone: 'Asia/Shanghai',
  catchUp: true,
}

/** 这个任务按日历只在 A 股交易日跑吗（收盘后一律是；cron 看 tradingDays）。 */
export function tradingDaysOnly(task: Pick<Task, 'trigger'>): boolean {
  const { trigger } = task
  return trigger.kind === 'afterClose' || (trigger.kind === 'cron' && trigger.tradingDays === 'cn')
}

/** 这个任务按时间触发的日程；手动与事件触发的任务没有。 */
export function scheduleOf(task: Pick<Task, 'trigger' | 'missed'>): Schedule | null {
  const { trigger } = task
  if (trigger.kind === 'cron')
    return {
      kind: 'cron',
      cron: trigger.cron,
      ...(trigger.timezone ? { timezone: trigger.timezone } : {}),
      catchUp: task.missed === 'catchUp',
    }
  if (trigger.kind === 'afterClose') return { ...AFTER_CLOSE, catchUp: task.missed === 'catchUp' }
  return null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : null
const cap = (value: unknown, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max ? value : null

/** 推送设置：必填（同上限，不替用户猜）；自动推至少选一个渠道，渠道不重复。 */
export function parsePush(value: unknown): TaskPush | null {
  if (!isRecord(value) || (value.mode !== 'off' && value.mode !== 'auto') || !Array.isArray(value.channels)) return null
  const channels = value.channels
  if (channels.length > MAX_PUSH_CHANNELS || new Set(channels).size !== channels.length) return null
  if (!channels.every((id): id is string => typeof id === 'string' && CHANNEL_ID.test(id))) return null
  if (value.mode === 'auto' && channels.length === 0) return null
  return { mode: value.mode, channels: [...channels] }
}

export type ParsedTask = Omit<Task, 'id' | 'createdAt'>

/** 请求体 → 任务（不含 id 与创建时间）；不对就回出错的字段名。 */
export function parseTask(body: unknown): { ok: true; task: ParsedTask } | { ok: false; field: string } {
  if (!isRecord(body)) return { ok: false, field: 'body' }
  const name = str(body.name, MAX_NAME)
  if (!name) return { ok: false, field: 'name' }
  const prompt = str(body.prompt, MAX_PROMPT)
  if (!prompt) return { ok: false, field: 'prompt' }
  const credential = body.credential === null || body.credential === undefined ? null : body.credential
  if (credential !== null && (typeof credential !== 'string' || !CREDENTIAL_SLUG.test(credential)))
    return { ok: false, field: 'credential' }
  const toolsRaw = body.tools === undefined ? [] : body.tools
  if (!Array.isArray(toolsRaw) || toolsRaw.length > MAX_TOOLS) return { ok: false, field: 'tools' }
  const tools: ChatToolSpec[] = []
  for (const item of toolsRaw) {
    if (!isRecord(item) || typeof item.name !== 'string' || !TOOL_NAME.test(item.name))
      return { ok: false, field: 'tools' }
    if (typeof item.description !== 'string' || item.description.length > MAX_TEXT) return { ok: false, field: 'tools' }
    if (!isRecord(item.inputSchema)) return { ok: false, field: 'tools' }
    tools.push({ name: item.name, description: item.description, inputSchema: item.inputSchema })
  }
  const triggerRaw = body.trigger
  if (!isRecord(triggerRaw)) return { ok: false, field: 'trigger' }
  let trigger: TaskTrigger
  if (triggerRaw.kind === 'cron') {
    const timezone = triggerRaw.timezone
    if (typeof triggerRaw.cron !== 'string' || (timezone !== undefined && typeof timezone !== 'string'))
      return { ok: false, field: 'trigger' }
    const schedule: Schedule = { kind: 'cron', cron: triggerRaw.cron, ...(timezone ? { timezone } : {}) }
    if (scheduleValidationError(schedule)) return { ok: false, field: 'trigger' }
    if (triggerRaw.tradingDays !== undefined && triggerRaw.tradingDays !== 'cn') return { ok: false, field: 'trigger' }
    trigger = {
      kind: 'cron',
      cron: triggerRaw.cron.trim(),
      ...(timezone ? { timezone } : {}),
      ...(triggerRaw.tradingDays === 'cn' ? { tradingDays: 'cn' as const } : {}),
    }
  } else if (['manual', 'afterClose', 'backfillDone'].includes(triggerRaw.kind as string)) {
    trigger = { kind: triggerRaw.kind } as TaskTrigger
  } else return { ok: false, field: 'trigger' }
  if (body.missed !== 'catchUp' && body.missed !== 'skip') return { ok: false, field: 'missed' }
  const capsRaw = body.caps
  if (!isRecord(capsRaw)) return { ok: false, field: 'caps' }
  const maxSteps = cap(capsRaw.maxSteps, MAX_STEPS)
  if (maxSteps === null) return { ok: false, field: 'caps.maxSteps' }
  const maxTokens = cap(capsRaw.maxTokens, MAX_TOKENS)
  if (maxTokens === null) return { ok: false, field: 'caps.maxTokens' }
  const maxDurationSec = cap(capsRaw.maxDurationSec, MAX_DURATION_SEC)
  if (maxDurationSec === null) return { ok: false, field: 'caps.maxDurationSec' }
  const push = parsePush(body.push)
  if (!push) return { ok: false, field: 'push' }
  return {
    ok: true,
    task: {
      name: name.trim(),
      prompt,
      credential,
      tools,
      writes: body.writes === true,
      trigger,
      missed: body.missed,
      caps: { maxSteps, maxTokens, maxDurationSec },
      push,
      enabled: body.enabled !== false,
    },
  }
}
