// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../../../ui/Button'
import { TRACE_TEXT_LIMIT } from './trace-layout'
import type { TraceSpan } from './trace-spans'

// 瀑布图负责步骤与耗时，原文超过上限时仍可复制全文。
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

export function TraceDetail({ span }: { span: TraceSpan }) {
  const { t } = useLingui()
  return (
    <div className="kc-trace-detail">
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
