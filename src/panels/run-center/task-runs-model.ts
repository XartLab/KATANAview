// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { isMessage } from '@katanaview/market/wire'
import { translateText } from '../../i18n/translate-message'
import type { Run, Task, TaskCaps, TaskInput, TaskTrigger } from '../../connections/tasks'
import { CN_EXCHANGE_ZONE } from './task-time'

// 运行中心里「无人值守任务」那一块不碰 React 的事：触发方式与结束原因的说法、表单的校验。
// 上限三项必填、没有默认值（用户 2026-11-14 在 #1915 第五刀定：数字由用户填，不替他猜）：空着就不让建。

export const TRIGGER_KINDS = ['cron', 'manual', 'afterClose', 'backfillDone'] as const

/** when：scheduleWhen 写的「几点」（含时区与你那边的时刻）；不给就只写任务里明写的时区（表单的触发方式选项用）。 */
export function triggerName(trigger: TaskTrigger, when: string | null = null): string {
  switch (trigger.kind) {
    case 'cron': {
      const cron = trigger.cron
      const where = when ?? trigger.timezone ?? ''
      if (trigger.tradingDays === 'cn')
        return where ? t`定时 ${cron}（${where}），只在 A 股交易日` : t`定时 ${cron}，只在 A 股交易日`
      return where ? t`定时 ${cron}（${where}）` : t`定时 ${cron}`
    }
    case 'manual':
      return t`手动`
    case 'afterClose':
      return when ? t`收盘后（A 股交易日 ${when}）` : t`收盘后（A 股交易日 15:05 上海）`
    case 'backfillDone':
      return t`回补完成后`
  }
}

/** 一次运行为什么停下 / 失败，用户能读懂的话。 */
export function stopText(run: Run): string | null {
  if (!run.stop) return null
  const { code, detail } = run.stop
  const said = typeof detail === 'string' ? detail : isMessage(detail) ? translateText(detail) : ''
  switch (code) {
    case 'maxSteps':
      return t`超过步数上限（${run.caps.maxSteps} 步），已停下`
    case 'maxTokens':
      return t`超过 token 上限（${run.caps.maxTokens}），已停下`
    case 'maxDuration':
      return t`超过时长上限（${run.caps.maxDurationSec} 秒），已停下。页面没开着时工具没人执行，也会停在这里`
    case 'user':
      return t`你停下了这次运行`
    case 'noModel':
      return said ? t`没有可用的模型：${said}` : t`没有可用的模型`
    case 'restart':
      return t`服务重启时被打断`
    case 'error':
      return said ? t`出错：${said}` : t`出错`
  }
}

export function statusName(status: Run['status']): string {
  switch (status) {
    case 'running':
      return t`运行中`
    case 'done':
      return t`完成`
    case 'stopped':
      return t`已停`
    case 'failed':
      return t`失败`
  }
}

export function viaName(via: Run['via']): string {
  switch (via) {
    case 'schedule':
      return t`定时`
    case 'manual':
      return t`手动`
    case 'event':
      return t`事件`
    case 'rerun':
      return t`重跑`
  }
}

export type TaskDraft = {
  name: string
  prompt: string
  credential: string
  trigger: TaskTrigger['kind']
  cron: string
  /** 空：没写，跟着用户的显示时区走（#2220）；勾了 tradingDays 时不看它，存交易所时区。 */
  timezone: string
  /** 只在 A 股交易日跑（cron 才有）。 */
  tradingDays: boolean
  missed: 'catchUp' | 'skip'
  writes: boolean
  maxSteps: string
  maxTokens: string
  maxDurationSec: string
}

export const EMPTY_DRAFT: TaskDraft = {
  name: '',
  prompt: '',
  credential: '',
  trigger: 'cron',
  cron: '',
  timezone: '',
  tradingDays: false,
  missed: 'skip',
  writes: false,
  maxSteps: '',
  maxTokens: '',
  maxDurationSec: '',
}

export function draftOf(task: Task): TaskDraft {
  return {
    name: task.name,
    prompt: task.prompt,
    credential: task.credential ?? '',
    trigger: task.trigger.kind,
    cron: task.trigger.kind === 'cron' ? task.trigger.cron : '',
    timezone: task.trigger.kind === 'cron' ? (task.trigger.timezone ?? '') : '',
    tradingDays: task.trigger.kind === 'cron' && task.trigger.tradingDays === 'cn',
    missed: task.missed,
    writes: task.writes,
    maxSteps: String(task.caps.maxSteps),
    maxTokens: String(task.caps.maxTokens),
    maxDurationSec: String(task.caps.maxDurationSec),
  }
}

const whole = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null)

export type DraftField = 'name' | 'prompt' | 'cron' | 'maxSteps' | 'maxTokens' | 'maxDurationSec'

/** 表单 → 请求体；缺哪项回哪项（界面标红）。tools 由调用方按「可以写」选哪一批工具声明交进来。 */
export function draftInput(
  draft: TaskDraft,
  tools: TaskInput['tools'],
): { ok: true; input: TaskInput } | { ok: false; field: DraftField } {
  if (!draft.name.trim()) return { ok: false, field: 'name' }
  if (!draft.prompt.trim()) return { ok: false, field: 'prompt' }
  if (draft.trigger === 'cron' && !draft.cron.trim()) return { ok: false, field: 'cron' }
  const maxSteps = whole(draft.maxSteps)
  if (!maxSteps) return { ok: false, field: 'maxSteps' }
  const maxTokens = whole(draft.maxTokens)
  if (!maxTokens) return { ok: false, field: 'maxTokens' }
  const maxDurationSec = whole(draft.maxDurationSec)
  if (!maxDurationSec) return { ok: false, field: 'maxDurationSec' }
  const caps: TaskCaps = { maxSteps, maxTokens, maxDurationSec }
  // 跟市场日历走的任务存交易所时区；其余没写就不写死，跟着用户的显示时区走（决策记录 2026-11-21，#2220）。
  const timezone = draft.tradingDays ? CN_EXCHANGE_ZONE : draft.timezone.trim()
  const trigger: TaskTrigger =
    draft.trigger === 'cron'
      ? {
          kind: 'cron',
          cron: draft.cron.trim(),
          ...(timezone ? { timezone } : {}),
          ...(draft.tradingDays ? { tradingDays: 'cn' as const } : {}),
        }
      : ({ kind: draft.trigger } as TaskTrigger)
  return {
    ok: true,
    input: {
      name: draft.name.trim(),
      prompt: draft.prompt,
      credential: draft.credential || null,
      tools,
      writes: draft.writes,
      trigger,
      missed: draft.missed,
      caps,
      enabled: true,
    },
  }
}
