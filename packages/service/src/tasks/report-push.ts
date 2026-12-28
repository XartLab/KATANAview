// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 失败原因的前缀是 webhook.ts 写的中文全角冒号（同那里的说明：服务端的推送正文与原因这一版只有中文） */
// 无人值守任务的报告推到通知渠道（#2774，TSP R06）：报告先进收件箱（归档），再按任务的「完成后推送」经通知路由发出；
// 人也可以对一份报告点「推送」、在任务表单里「预览消息」「测试发送」。结果按渠道记在这次运行上（runs.ts 的 pushes）。
// 口径参考 TSP backend/app/jobs/daily_pipeline.py:1097-1300（_run_scheduled_review 先归档、review_push_mode 为 auto 才推；
// _maybe_push_review 按 review_push_channels 逐个推、失败只记日志不影响归档），读取提交 ef7a9c9，MIT，按本仓库架构重写：
// 渠道不在这里另配一套，用监控里的「通知渠道」，发送经 alerts/router.ts 的点名发送（静默、渠道隔离、5 秒超时重试 2 次、投递记录都复用）；
// 推送结果记在运行上、界面看得到，TSP 只进日志。

import { buildTextBody } from '../alerts/webhook.ts'
import type { DestinationView } from '../alerts/store.ts'
import type { ReportChannels } from '../monitor/service.ts'
import type { UpDown } from '../alerts/email-message.ts'
import {
  formatReport,
  reportEnvelope,
  reportText,
  reportTradingDay,
  type FormattedReport,
  type ReportMessage,
} from './report-message.ts'
import type { PushRecord, Run } from './runs.ts'

/** 路由与投递记录里这类推送的事件码；静默按它（与任务名）匹配。 */
const REPORT_CODE = 'task.report'

type PreviewItem = {
  id: string
  name: string
  preset: string
  body: unknown
  truncated: FormattedReport['truncated']
}

/** 一份报告 → 要推的消息。交易日按报告写完的时刻定（report-message.ts 的 reportTradingDay）。 */
function reportMessageOf(run: Run, taskName: string, test = false): ReportMessage | null {
  if (run.report === null) return null
  const finishedAt = run.endedAt ?? run.startedAt
  return {
    taskId: run.taskId,
    taskName,
    runId: run.id,
    finishedAt,
    tradingDay: reportTradingDay(finishedAt),
    markdown: run.report,
    ...(test ? { test: true } : {}),
  }
}

/** 按渠道排版；还没有专门排版的预设（以后的邮件）退回那个预设的通用一句话，附信封字段。 */
function bodyFor(
  destination: { preset: string; chatId?: string },
  message: ReportMessage,
  updown?: UpDown,
): FormattedReport {
  return (
    formatReport(destination, message, updown) ?? {
      body: buildTextBody(
        destination as Parameters<typeof buildTextBody>[0],
        reportText(message),
        reportEnvelope(message),
      ) as object,
      truncated: null,
    }
  )
}

export type ReportPusher = {
  /** 能推吗（主范围有通知渠道；测试车道没有）。 */
  available(): boolean
  channels(): DestinationView[]
  preview(run: Run, taskName: string, targets: readonly string[]): PreviewItem[] | null
  /** 推一次；没有报告或没有通知渠道回 null。不抛错：每个渠道的结果在记录里。 */
  push(run: Run, taskName: string, targets: readonly string[], via: PushRecord['via']): Promise<PushRecord[] | null>
}

const withoutName = (reason: string, name: string) =>
  reason.startsWith(`${name}：`) ? reason.slice(name.length + 1) : reason

/**
 * 发送失败的原因写成人能判断下一步的话（主会话评审 #2776）：webhook.ts 给的是技术原因（HTTP 状态、飞书 code、网络错误名）与试了几次。
 * 4xx 不重试（地址或权限不对，再试也一样），5xx、超时、网络错误重试过（webhook.ts：超时 5 秒、重试 2 次）。
 */
export function explainFailure(raw: string, attempts = 1): string {
  const retried = attempts > 1 ? `，重试 ${attempts - 1} 次仍失败` : ''
  const http = /^HTTP (\d{3})/.exec(raw)
  if (http) {
    const code = Number(http[1])
    if (code === 429) return `对方限流（HTTP 429）${retried}，过一会再推`
    if (code >= 500) return `对方服务出错（HTTP ${code}）${retried}，多半是对方的问题，稍后再推`
    if (code === 404 || code === 401 || code === 403)
      return `地址不对或没有权限（HTTP ${code}），检查这个渠道的 Webhook 地址`
    return `对方拒收（HTTP ${code}），检查这个渠道的 Webhook 地址与设置`
  }
  if (raw.includes('TimeoutError')) return `5 秒内没有回应${retried}，检查网络或对方服务`
  if (raw.startsWith('请求失败'))
    return `连不上对方（${raw.slice(4).replace(/[（）]/g, '')}）${retried}，检查网络与地址`
  const feishu = /^飞书返回 code (\S+)/.exec(raw)
  if (feishu) return `飞书拒收（code ${feishu[1]}）${retried}，检查机器人的关键词、IP 白名单或签名设置`
  return raw
}

export function createReportPusher(channels: () => ReportChannels | null): ReportPusher {
  return {
    available: () => channels() !== null,
    channels: () => channels()?.list() ?? [],
    preview(run, taskName, targets) {
      const message = reportMessageOf(run, taskName)
      const port = channels()
      if (!message || !port) return null
      const all = port.list()
      return targets.flatMap((id) => {
        const destination = all.find((item) => item.id === id)
        if (!destination) return []
        try {
          const out = bodyFor(destination, message, port.updown?.())
          return [{ id, name: destination.name, preset: destination.preset, body: out.body, truncated: out.truncated }]
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          return [{ id, name: destination.name, preset: destination.preset, body: { error: reason }, truncated: null }]
        }
      })
    },
    async push(run, taskName, targets, via) {
      const message = reportMessageOf(run, taskName, via === 'test')
      const port = channels()
      if (!message || !port) return null
      const truncated = new Map<string, NonNullable<FormattedReport['truncated']>>()
      const outcomes = await port.push({
        code: REPORT_CODE,
        subject: taskName,
        at: message.finishedAt,
        refs: [run.id],
        targets,
        // 人当场点的推送与测试发送不看静默：静默管的是没人看着时的自动推送。
        ignoreSilence: via !== 'auto',
        body: (destination) => {
          const out = bodyFor(destination, message, port.updown?.())
          if (out.truncated) truncated.set(destination.id, out.truncated)
          return out.body as object
        },
      })
      return outcomes.map((outcome) => {
        const cut = truncated.get(outcome.destination)
        return {
          at: outcome.at,
          via,
          destination: outcome.destination,
          name: outcome.name,
          status: outcome.status,
          // 发送失败的原因带着渠道名前缀（webhook.ts 的写法，告警日志里要它）；这里渠道名另有一栏，去掉免得一行里写两遍。
          ...(outcome.reason
            ? {
                reason:
                  outcome.status === 'failed'
                    ? explainFailure(withoutName(outcome.reason, outcome.name), outcome.attempts)
                    : outcome.reason,
              }
            : {}),
          ...(cut && outcome.status === 'sent' ? { truncated: cut } : {}),
        }
      })
    },
  }
}
