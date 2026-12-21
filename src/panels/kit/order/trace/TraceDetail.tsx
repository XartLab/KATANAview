// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../../../ui/Button'
import { Lcd } from '../../../../ui/Lcd'
import { Led, type LedState } from '../../../../ui/Led'
import { TRACE_TEXT_LIMIT, formatDuration, spanEnd } from './trace-layout'
import type { TraceSpan } from './trace-spans'

// 点一条 span 开的详情（#1068）：名字加状态灯，时长、相对开始两个读数，输入与输出原文（mono，超过 2000 字截断并给「复制」）。
// 版面是 LCD 读数窗的皮肤，外壳是 Base UI 的 Popover（TraceRow 里）。读数格照 Kobra 的 2×3 缩成我们有数据的两格（没有费用与 token）。
// 参照 kobra.systems/components/trace-waterfall 的信息结构，2026-10-26 实测，只看量，不搬代码。

const LED: Record<TraceSpan['status'], LedState> = { running: 'on', done: 'ok', failed: 'danger' }

function Block({ label, text, tone }: { label: string; text: string; tone?: 'error' }) {
  const { t } = useLingui()
  const [copied, setCopied] = useState(false)
  const cut = text.length > TRACE_TEXT_LIMIT
  const copy = () => {
    // 不在安全上下文里没有剪贴板：不装作复制上了。
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(true),
      () => {},
    )
  }
  return (
    <section className={`kc-trace-block${tone === 'error' ? ' is-error' : ''}`}>
      <header>
        <span>{label}</span>
        {(cut || text.length > 0) && (
          <Button size="sm" variant="link" onClick={copy} aria-label={t`复制${label}`}>
            {copied ? t`已复制` : t`复制`}
          </Button>
        )}
      </header>
      <pre>{cut ? text.slice(0, TRACE_TEXT_LIMIT) : text}</pre>
      {cut && (
        <p className="kc-trace-cut">
          <Trans>已截断，共 {text.length} 字；复制得到全文。</Trans>
        </p>
      )}
    </section>
  )
}

export function TraceDetail({ span, origin, now }: { span: TraceSpan; origin: number | null; now: number }) {
  const { t } = useLingui()
  const end = spanEnd(span, now)
  const duration = span.startedAt === null || end === null ? null : formatDuration(end - span.startedAt)
  const relative =
    span.startedAt === null || origin === null
      ? null
      : `${span.startShared ? '≈ ' : ''}+${formatDuration(span.startedAt - origin)}`
  const state = span.status === 'running' ? t`进行中` : span.status === 'failed' ? t`失败` : t`完成`
  const name = span.name || (span.kind === 'model' ? t`模型` : span.kind)
  return (
    <div className="kc-trace-detail">
      <header>
        <Led state={LED[span.status]} label={state} />
        <strong>{name}</strong>
        <span className="kc-trace-state">{state}</span>
      </header>
      <div className="kc-trace-read">
        <Lcd label={t`时长`} value={duration} fill />
        <Lcd label={t`相对开始`} value={relative} fill />
      </div>
      {span.startShared && (
        <p className="kc-trace-note">
          <Trans>同一条消息里的并行调用共用一个开始时刻，协议没有给各自的开始时间。</Trans>
        </p>
      )}
      {span.includesModel && (
        <p className="kc-trace-note">
          <Trans>含模型生成时间：这个 Agent 的时间戳是消息开始写的时刻。</Trans>
        </p>
      )}
      {span.noResult && (
        <p className="kc-trace-note">
          <Trans>没有结果：这一轮结束时它还没回来。</Trans>
        </p>
      )}
      {span.input !== undefined && span.input !== '' && <Block label={t`输入`} text={span.input} />}
      {span.output !== undefined && span.output !== '' && <Block label={t`输出`} text={span.output} />}
      {span.error !== undefined && span.error !== '' && <Block label={t`出错`} text={span.error} tone="error" />}
    </div>
  )
}
