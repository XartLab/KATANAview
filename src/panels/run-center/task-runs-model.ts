// SPDX-License-Identifier: AGPL-3.0-only
import { cnDailyBarsParams } from '@katanaview/market/wire/cn/intraday'
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import type { ChannelPreset } from '../../ui/ChannelMark'
import { formatDateTime } from '../../time/format'
import type {
  PushPreview,
  PushRecord,
  Run,
  RunStep,
  Task,
  TaskCaps,
  TaskInput,
  TaskTrigger,
} from '../../connections/sources/tasks'

// 运行中心里「无人值守任务」那一块不碰 React 的事：触发方式与结束原因的说法、表单的校验。
// 上限三项必填、没有默认值（用户 2026-11-14 在 #1915 第五刀定：数字由用户填，不替他猜）：空着就不让建。

export const TRIGGER_KINDS = ['cron', 'manual', 'afterClose', 'backfillDone'] as const

export function triggerName(trigger: TaskTrigger): string {
  switch (trigger.kind) {
    case 'cron':
      return trigger.tradingDays === 'cn'
        ? t`定时 ${trigger.cron}${trigger.timezone ? `（${trigger.timezone}）` : ''}，只在 A 股交易日`
        : t`定时 ${trigger.cron}${trigger.timezone ? `（${trigger.timezone}）` : ''}`
    case 'manual':
      return t`手动`
    case 'afterClose':
      return t`收盘后（A 股交易日 15:05 上海）`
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
      return t`超过时长上限（${run.caps.maxDurationSec} 秒），已停下；页面没开着时工具没人执行，也会停在这里`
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
  timezone: string
  /** 只在 A 股交易日跑（cron 才有）。 */
  tradingDays: boolean
  missed: 'catchUp' | 'skip'
  writes: boolean
  maxSteps: string
  maxTokens: string
  maxDurationSec: string
  /** 完成后推送（#2774）：关 / 自动推；关掉时选过的渠道留着。 */
  pushMode: 'off' | 'auto'
  pushChannels: string[]
}

export const EMPTY_DRAFT: TaskDraft = {
  name: '',
  prompt: '',
  credential: '',
  trigger: 'cron',
  cron: '',
  timezone: 'Asia/Shanghai',
  tradingDays: false,
  missed: 'skip',
  writes: false,
  maxSteps: '',
  maxTokens: '',
  maxDurationSec: '',
  pushMode: 'off',
  pushChannels: [],
}

export function draftOf(task: Task): TaskDraft {
  return {
    name: task.name,
    prompt: task.prompt,
    credential: task.credential ?? '',
    trigger: task.trigger.kind,
    cron: task.trigger.kind === 'cron' ? task.trigger.cron : '',
    timezone: task.trigger.kind === 'cron' ? (task.trigger.timezone ?? '') : 'Asia/Shanghai',
    tradingDays: task.trigger.kind === 'cron' && task.trigger.tradingDays === 'cn',
    missed: task.missed,
    writes: task.writes,
    maxSteps: String(task.caps.maxSteps),
    maxTokens: String(task.caps.maxTokens),
    maxDurationSec: String(task.caps.maxDurationSec),
    pushMode: task.push.mode,
    pushChannels: task.push.channels,
  }
}

const whole = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null)

export type DraftField = 'name' | 'prompt' | 'cron' | 'maxSteps' | 'maxTokens' | 'maxDurationSec' | 'push'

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
  if (draft.pushMode === 'auto' && draft.pushChannels.length === 0) return { ok: false, field: 'push' }
  const caps: TaskCaps = { maxSteps, maxTokens, maxDurationSec }
  const timezone = draft.timezone.trim()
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
      push: { mode: draft.pushMode, channels: draft.pushChannels },
      enabled: true,
    },
  }
}

// ---- 报告推送（#2774） ----

const KNOWN_PRESETS: readonly ChannelPreset[] = [
  'feishu',
  'wecom',
  'dingtalk',
  'slack',
  'discord',
  'telegram',
  'json',
  'email',
  'wecom-bot',
]
/** 服务给的预设名里认得的那几种（品牌标用）；以后新加的预设认不出是 null，标记画成通用的。 */
export const channelPreset = (preset: string): ChannelPreset | null =>
  KNOWN_PRESETS.find((item) => item === preset) ?? null

export function presetName(preset: string): string {
  switch (preset) {
    case 'feishu':
      return t`飞书`
    case 'wecom':
      return t`企业微信`
    case 'dingtalk':
      return t`钉钉`
    case 'slack':
      return 'Slack'
    case 'json':
      return t`通用 JSON`
    case 'discord':
      return 'Discord'
    case 'telegram':
      return 'Telegram'
    case 'email':
      return t`邮件`
    case 'wecom-bot':
      return t`企业微信智能机器人`
    default:
      return preset
  }
}

export function pushStatusName(status: PushRecord['status']): string {
  switch (status) {
    case 'sent':
      return t`已发出`
    case 'failed':
      return t`失败`
    case 'silenced':
      return t`静默中，没发`
    case 'missing':
      return t`渠道已删除`
    case 'disabled':
      return t`渠道已停用`
  }
}

export function pushViaName(via: PushRecord['via']): string {
  switch (via) {
    case 'auto':
      return t`自动`
    case 'manual':
      return t`手动`
    case 'test':
      return t`测试`
  }
}

/** 运行列表里的一句推送摘要：发出几个、失败几个、没发几个；没推过是 null。 */
export function pushSummary(pushes: readonly PushRecord[]): string | null {
  if (pushes.length === 0) return null
  const sent = pushes.filter((item) => item.status === 'sent').length
  const failed = pushes.filter((item) => item.status === 'failed').length
  const held = pushes.length - sent - failed
  const parts = [
    sent > 0 ? t`发出 ${sent}` : null,
    failed > 0 ? t`失败 ${failed}` : null,
    held > 0 ? t`没发 ${held}` : null,
  ].filter((part): part is string => part !== null)
  return t`推送：${parts.join(' · ')}`
}

export function truncationText(cut: NonNullable<PushRecord['truncated']>): string {
  return t`超过渠道上限（${cut.limit}）：正文共 ${cut.total} 字，只放了前 ${cut.kept} 字`
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 预览怎么画：飞书卡片拆成标题、正文、注脚；Discord / Telegram 是一段纯文本；其余（通用 JSON、新预设）给 JSON 原样。 */
export type PreviewShape =
  | { kind: 'card'; title: string; body: string; notes: string[] }
  | { kind: 'text'; text: string }
  | { kind: 'json'; json: string }

export function previewShape(item: PushPreview): PreviewShape {
  const body = item.body
  if (isRecord(body) && isRecord(body.card)) {
    const card = body.card
    const header = isRecord(card.header) && isRecord(card.header.title) ? card.header.title.content : ''
    const elements = Array.isArray(card.elements) ? card.elements.filter(isRecord) : []
    const main = elements.find((element) => element.tag === 'div')
    const note = elements.find((element) => element.tag === 'note')
    return {
      kind: 'card',
      title: typeof header === 'string' ? header : '',
      body: main && isRecord(main.text) && typeof main.text.content === 'string' ? main.text.content : '',
      notes:
        note && Array.isArray(note.elements)
          ? note.elements.flatMap((part) => (isRecord(part) && typeof part.content === 'string' ? [part.content] : []))
          : [],
    }
  }
  if (item.preset === 'discord' && isRecord(body) && typeof body.content === 'string')
    return { kind: 'text', text: body.content }
  if (
    (item.preset === 'wecom' || item.preset === 'wecom-bot') &&
    isRecord(body) &&
    isRecord(body.markdown) &&
    typeof body.markdown.content === 'string'
  )
    return { kind: 'text', text: body.markdown.content }
  if (item.preset === 'dingtalk' && isRecord(body) && isRecord(body.markdown) && typeof body.markdown.text === 'string')
    return { kind: 'text', text: body.markdown.text }
  if (item.preset === 'slack' && isRecord(body) && typeof body.text === 'string')
    return { kind: 'text', text: body.text }
  if (item.preset === 'telegram' && isRecord(body) && typeof body.text === 'string')
    return { kind: 'text', text: body.text }
  // 邮件（#3089）：预览主题与纯文本那一份；HTML 版的样子一样、只是上了涨跌色，不在这里画。
  if (item.preset === 'email' && isRecord(body) && typeof body.subject === 'string' && typeof body.text === 'string')
    return { kind: 'text', text: `${t`邮件主题：${body.subject}`}\n\n${body.text}` }
  return { kind: 'json', json: JSON.stringify(body, null, 2) }
}

/** 这个任务最近一份有报告的运行（预览、测试发送拿它）；没有是 null。runs 新的在前。 */
export function lastReportRun(runs: readonly Run[], taskId: string): Run | null {
  return runs.find((run) => run.taskId === taskId && run.hasReport) ?? null
}

/**
 * 打开的运行详情：运行的字段（状态、结束原因、有没有报告、推送结果……）一律取列表里轮询到的那一份，只有每一步与每轮 token（列表的摘要不带）取单条读取。
 * 详情只存一份「每一步」，别的不另存：运行中打开、跑完以后才有报告，详情跟着变（#2776 评审，Codex P2）。列表里已经没有这次（被挤出 MAX_RUNS）就用单条读取的那一份。
 */
export function liveRun(runs: readonly Run[], detail: Run): Run {
  const listed = runs.find((run) => run.id === detail.id)
  return listed ? { ...listed, steps: detail.steps, turns: detail.turns } : detail
}

// ---- 每一步谁执行的（#3035，决策记录 0064） ----

/** 已等了多久，人读的：不到一分钟写秒，不到一小时写分秒，再长写时分。 */
export function waitedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return t`${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t`${minutes} 分 ${seconds % 60} 秒`
  return t`${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
}

/** 执行方的小标签（短）与读屏、悬停用的全称（服务执行的带来源选择的依据）。 */
export function executorText(step: Pick<RunStep, 'executedBy' | 'sources'>): { short: string; full: string } {
  if (step.executedBy === 'page') return { short: t`页面`, full: t`页面执行` }
  const basis = step.sources
  const why =
    basis?.kind === 'page'
      ? t`按 ${formatDateTime(basis.syncedAt)} 页面同步的来源选择取数`
      : basis?.kind === 'default'
        ? t`页面从没同步过来源选择，按服务默认（每个数据集第一个能供数的源）取数`
        : ''
  return { short: t`服务`, full: why ? t`本机服务执行，${why}` : t`本机服务执行` }
}

/**
 * 这一步在等页面吗：页面执行的、还没结果的。运行还在跑就是在等（页面没开或还没来取）；运行已经结束的是没等到。
 * 服务执行的、有结果的都不是。
 */
export function pageWait(
  run: Pick<Run, 'status'>,
  step: Pick<RunStep, 'executedBy' | 'ms' | 'isError'>,
): 'waiting' | 'missed' | null {
  if (step.executedBy !== 'page' || step.isError !== null) return null
  return run.status === 'running' ? 'waiting' : 'missed'
}

export function stockReportTemplate(ref: string, window: string, rules: string) {
  const symbol = ref.trim().toUpperCase()
  const days = Number(window)
  if (
    !cnDailyBarsParams.safeParse({ symbol }).success ||
    !/^\d+$/.test(window) ||
    !Number.isSafeInteger(days) ||
    days < 1
  )
    return null
  return {
    name: t`${symbol} 个股量价报告`,
    prompt: t`用 datasets_read 读取 cn.dailyBars，symbol 为 ${symbol}，按时间取最近 ${days} 个已收盘交易日。列明实际区间、收盘价、涨跌幅、成交量与成交额变化。缺数据或行数不足时说明缺口，不推算。每次运行重新取数。${rules}`,
    trigger: 'cron' as const,
    timezone: 'Asia/Shanghai',
    tradingDays: true,
    writes: false,
  }
}
