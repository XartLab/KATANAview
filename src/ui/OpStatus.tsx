// SPDX-License-Identifier: AGPL-3.0-only
import { Progress } from '@katana-ui/react'

// 一个操作的就地状态行（#2860 数据集操作先用）：一句话写进行到哪、做完的结果或失败原因；进行中且知道总数时下面一条细进度条。
// 行高固定（空闲时也占着一行），按钮与下面的内容不因状态出现、消失而跳。好坏写在字里，颜色只是辅助（tone）。
// 通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。样式在 ui.css 的 .k-opstatus。

export type OpStatusTone = 'idle' | 'busy' | 'ok' | 'warn' | 'danger'

export function OpStatus({
  tone,
  text,
  progress,
  label,
}: {
  tone: OpStatusTone
  /** 空闲时可以不给（行仍占着位置）。 */
  text?: string
  /** 进行中、知道一共几步时给：画细进度条。 */
  progress?: { done: number; total: number }
  /** 进度条的读屏名。 */
  label: string
}) {
  return (
    <div className="k-opstatus" data-tone={tone}>
      <span className="k-opstatus-text" role="status" aria-live="polite" title={text}>
        {text ?? ''}
      </span>
      {tone === 'busy' && progress && progress.total > 0 && (
        <Progress
          className="k-opstatus-bar"
          value={progress.done}
          max={progress.total}
          tone="neutral"
          aria-label={label}
        />
      )}
    </div>
  )
}
