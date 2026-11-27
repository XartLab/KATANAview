// SPDX-License-Identifier: AGPL-3.0-only
// 决策日志行（0057 第 5 节）：每条事件一行，带当时策略选这条渠道的概率。离线的 IPS / 双稳健评估读它，新策略先影子运行再切。
import { bucketOf } from './state.ts'
import type { AttentionContext, AttentionEvent, Decision, LogRow } from './types.ts'

/** 结果（处理了没有）与用时推出去以后才知道，先填 null，由调用方事后补。 */
export function logRow(event: AttentionEvent, ctx: AttentionContext, decision: Decision): LogRow {
  return {
    at: ctx.now,
    code: event.code,
    tier: event.tier,
    subject: event.subject,
    key: event.key ?? null,
    exposure: event.exposure,
    session: ctx.session,
    activity: ctx.activity,
    bucket: bucketOf(ctx),
    channel: decision.channel,
    reason: decision.reason,
    propensity: decision.propensity,
    p: decision.p,
    value: decision.value,
    utilities: decision.utilities,
    outcome: null,
    latencyMs: null,
  }
}
