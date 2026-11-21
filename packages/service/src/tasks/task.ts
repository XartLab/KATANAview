// SPDX-License-Identifier: AGPL-3.0-only
// 无人值守任务的定义（#1915 第五刀）：存在本机服务里（不是工作区文件里，OpenAlice 的 schedule/declaration.ts 那套不要）。
// 一个任务 = 名称、提示词、用哪条模型凭据、能用哪些工具（默认只读）、触发方式、错过了怎么办、三个上限。
// 上限（最多几步、最多多少 token、最长多久）是必填项，没有默认值（用户 2026-11-14 在 #1915 第五刀定：数字由用户填，不替他猜）；
// 下面各个 MAX_* 只是挡明显写错的数（起步值，待定，#1981，没有实测）。

import type { ChatToolSpec } from '../chat/engine.ts'
import { scheduleValidationError, type Schedule } from './schedule-expr.ts'

export type TaskTrigger =
  /** tradingDays: 'cn' 是只在 A 股交易日（沪深休市日历，按 timezone 的日期，没写时区按上海）跑；休市日那一次直接跳过，不补。
   * timezone 没写：带 tradingDays 的按交易所时区（上海），其余按用户的显示时区（taskZone，#2220）；写 'local' 才是服务所在机器的时区。 */
  | { kind: 'cron'; cron: string; timezone?: string; tradingDays?: 'cn' }
  | { kind: 'manual' }
  /** 收盘后：周一到周五 15:05（上海），休市日（沪深休市日历，2027 年起没有日历只排除周末）不跑。 */
  | { kind: 'afterClose' }
  /** 仓库回补跑完（成功或有跳过都算跑完）。 */
  | { kind: 'backfillDone' }

export type TaskCaps = { maxSteps: number; maxTokens: number; maxDurationSec: number }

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
  enabled: boolean
  createdAt: number
}

export const MAX_TASKS = 50
export const MAX_NAME = 80
export const MAX_PROMPT = 20_000
export const MAX_TOOLS = 64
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

/** A 股的钟：跟市场日历走的任务（tradingDays、收盘后）存它，不随用户所在地的夏令时挪（#2220 的表）。 */
export const CN_EXCHANGE_ZONE = 'Asia/Shanghai'

/** 服务读不到用户显示时区时的兜底：用户 2026-11-21 定「默认上海没问题，但我建议使用适应用户时区」（#2220）。 */
export const FALLBACK_USER_ZONE = 'Asia/Shanghai'

/**
 * 这个任务的日程按哪个时区算，以及这个时区哪来的（#2220）：
 * explicit 是任务里明写的（含 'local'）；exchange 是交易所时区（没写时区的 tradingDays 与收盘后）；
 * user 是用户的显示时区；fallback 是服务没收到过显示时区、用了兜底（界面标「时区未设」）。手动与事件触发的任务没有日程。
 */
export type TaskZone = { zone: string; source: 'explicit' | 'exchange' | 'user' | 'fallback' }

export function taskZone(task: Pick<Task, 'trigger'>, userZone: string | null): TaskZone | null {
  const { trigger } = task
  if (trigger.kind === 'afterClose') return { zone: AFTER_CLOSE.timezone!, source: 'exchange' }
  if (trigger.kind !== 'cron') return null
  if (trigger.timezone) return { zone: trigger.timezone, source: 'explicit' }
  if (trigger.tradingDays === 'cn') return { zone: CN_EXCHANGE_ZONE, source: 'exchange' }
  return userZone ? { zone: userZone, source: 'user' } : { zone: FALLBACK_USER_ZONE, source: 'fallback' }
}

/** 这个任务按日历只在 A 股交易日跑吗（收盘后一律是；cron 看 tradingDays）。 */
export function tradingDaysOnly(task: Pick<Task, 'trigger'>): boolean {
  const { trigger } = task
  return trigger.kind === 'afterClose' || (trigger.kind === 'cron' && trigger.tradingDays === 'cn')
}

/** 这个任务按时间触发的日程（时区已经定下来，不再落到机器时区）；手动与事件触发的任务没有。userZone 是服务收到的用户显示时区，没有是 null。 */
export function scheduleOf(task: Pick<Task, 'trigger' | 'missed'>, userZone: string | null = null): Schedule | null {
  const { trigger } = task
  if (trigger.kind === 'cron')
    return {
      kind: 'cron',
      cron: trigger.cron,
      timezone: taskZone({ trigger }, userZone)!.zone,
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
      enabled: body.enabled !== false,
    },
  }
}
