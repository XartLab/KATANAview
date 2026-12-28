// SPDX-License-Identifier: AGPL-3.0-only
import { Progress } from '@katana-ui/react'
import type { ReactNode } from 'react'

// 带进度的批量操作条（#2787 数据体检的「批量重取」先用）：左边一句标题与「第几条 / 共几条」，中间细进度条，右边按钮；
// 下面一行小结（几条好了、几条没好），由调用方按结果拼。进度条只表示做了多少，好坏写在小结的字里，不只靠颜色。
// 通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。样式在 ui.css 的 .k-batch。

export function BatchProgress({
  title,
  done,
  total,
  tone = 'neutral',
  summary,
  actions,
  progressLabel,
}: {
  title: ReactNode
  done: number
  total: number
  tone?: 'neutral' | 'ok' | 'warn' | 'danger'
  summary?: ReactNode
  actions?: ReactNode
  /** 进度条的读屏名。 */
  progressLabel: string
}) {
  return (
    <div className="k-batch" role="group" aria-label={progressLabel}>
      <div className="k-batch-head">
        <span className="k-batch-title">{title}</span>
        <span className="k-batch-count">
          {done} / {total}
        </span>
        <Progress
          className="k-batch-bar"
          value={done}
          max={Math.max(total, 1)}
          tone={tone}
          aria-label={progressLabel}
        />
        {actions && <span className="k-batch-actions">{actions}</span>}
      </div>
      {summary && (
        <div className="k-batch-summary" role="status">
          {summary}
        </div>
      )}
    </div>
  )
}
