// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatDuration, summarize } from '../kit/order/trace/trace-layout'
import { latestStamp, spansFromMessages } from '../kit/order/trace/trace-spans'
import { TurnTraceWaterfall } from '../kit/order/trace/TurnTraceWaterfall'
import { useTraceNow } from '../kit/order/trace/use-trace-now'
import type { ChatTrace } from './chat-items'

// 每轮回复下方可折叠的「这一轮」（#1068）：这一轮调了哪些工具、哪步慢、哪步失败，用 TraceWaterfall 画。
// 默认折叠；有失败的步骤默认展开，人点过之后听人的。「现在」每 250ms 推进一次，这一轮结束后停（useTraceNow）。
// 这一轮结束的时刻取消息里最晚的时间戳；一条时间戳都没有（协议没给）时取最后一次推进的「现在」。

export function TurnTrace({ trace }: { trace: ChatTrace }) {
  const { t } = useLingui()
  const now = useTraceNow(trace.running)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const spans = spansFromMessages(trace.messages, {
    streaming: trace.streaming,
    pi: trace.pi,
    ...(trace.running ? {} : { turnEndedAt: latestStamp(trace.messages) ?? now }),
  })
  if (spans.length === 0) return null
  const summary = summarize(spans, now)
  const { tools, errors } = summary
  const open = chosen ?? errors > 0
  return (
    <details
      className={`kc-chat-step kc-chat-trace${errors > 0 ? ' is-failed' : ''}`}
      open={open}
      onToggle={(event) => setChosen(event.currentTarget.open)}
    >
      <summary>
        <span>
          <Trans>这一轮</Trans>
        </span>
        <span className="kc-chat-step-summary">
          {trace.running ? t`进行中` : summary.duration === null ? t`无时间` : formatDuration(summary.duration)}
          {' · '}
          {t`${tools} 次工具调用`}
          {errors > 0 && <span className="kc-chat-trace-errors">{` · ${t`${errors} 个错误`}`}</span>}
        </span>
      </summary>
      {open && <TurnTraceWaterfall spans={spans} now={now} title={t`这一轮的时间线`} />}
    </details>
  )
}
