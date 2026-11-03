// SPDX-License-Identifier: AGPL-3.0-only
import { useAuiState, type ToolCallMessagePartProps } from '@assistant-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, LoaderCircle, X } from 'lucide-react'

// Agent 调用的一次工具（#181）：收成一行（调了什么、参数摘要、成没成），点开看参数与结果。assistant-ui 的工具调用段都交给它画。
// 还没有结果、这一轮还在写的是「进行中」；这一轮写完了还没有结果的，不再转圈（被停下了，或者工具没回）。

export function ToolStep({ toolName, argsText, artifact, result, isError }: ToolCallMessagePartProps) {
  const { t } = useLingui()
  const live = useAuiState((state) => state.message.status?.type === 'running')
  const summary = (artifact as { summary?: string | null } | undefined)?.summary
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
