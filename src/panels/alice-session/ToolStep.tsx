// SPDX-License-Identifier: AGPL-3.0-only
import { useAuiState, type ToolCallMessagePartProps } from '@assistant-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, LoaderCircle, X } from 'lucide-react'
import { formatDuration } from '../kit/order/trace/trace-layout'
import type { ToolArtifact } from './chat-messages'

// Agent 调用的一次工具（#181）：收成一行（调了什么、参数摘要、成没成），点开看参数与结果。assistant-ui 的工具调用段都交给它画。
// 还没有结果、这一轮还在写的是「进行中」；这一轮写完了还没有结果的，不再转圈（被停下了，或者工具没回）。
// 一行的尾上带耗时（H03，取自这一轮时间线的同一份时间戳，没有可靠的就不写）与读数据集读到的行数。

export function ToolStep({ toolName, argsText, artifact, result, isError }: ToolCallMessagePartProps) {
  const { t } = useLingui()
  const live = useAuiState((state) => state.message.status?.type === 'running')
  const { summary, durationMs, rows, lookup } = (artifact ?? {}) as Partial<ToolArtifact>
  const facts = [
    rows ? (rows.shown === rows.total ? t`${rows.shown} 行` : t`${rows.shown} / ${rows.total} 行`) : null,
    // 按品种查遍（#2773）：几张表里有这只票、几张没扫（没扫的原因点开结果看 skipped）。
    lookup ? t`${lookup.tables} 张表有` : null,
    lookup && lookup.skipped > 0 ? t`${lookup.skipped} 张没扫` : null,
    durationMs == null ? null : formatDuration(durationMs),
  ].filter((fact) => fact !== null)
  const state = result === undefined ? (live ? 'running' : 'none') : isError ? 'failed' : 'done'
  const icon =
    state === 'running' ? (
      <LoaderCircle className="is-spin" aria-label={t`进行中`} />
    ) : state === 'failed' ? (
      <X aria-label={t`失败`} />
    ) : state === 'done' ? (
      <Check aria-label={t`完成`} />
    ) : null
  return (
    <details className={`kc-chat-step is-${state}`}>
      <summary>
        {icon}
        <span>
          <Trans>
            调用 <code>{toolName}</code>
          </Trans>
        </span>
        {summary && <span className="kc-chat-step-summary">{summary}</span>}
        {facts.length > 0 && <span className="kc-chat-step-facts">{facts.join(' · ')}</span>}
      </summary>
      {argsText && (
        <>
          <p className="kc-chat-step-label">{t`参数`}</p>
          <pre>{argsText}</pre>
        </>
      )}
      {result !== undefined && (
        <>
          <p className="kc-chat-step-label">{isError ? t`出错` : t`结果`}</p>
          <pre>{typeof result === 'string' ? result : JSON.stringify(result, null, 2)}</pre>
        </>
      )}
    </details>
  )
}
