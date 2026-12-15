// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from './Button'

// 就地的二次确认（#2860 数据集「清除」先用）：不开对话框，在按钮下面展开一块，标题一句、影响逐条列出、末尾一句能不能恢复，
// 两个按钮「取消」「确认……」。展开时焦点先落在「取消」上（误按回车不会执行），Esc 等于取消。
// 同设置 › 本地历史数据「点两次」的确认，多了逐条写影响。通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。样式在 ui.css 的 .k-confirm。

export function InlineConfirm({
  title,
  items,
  note,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  title: ReactNode
  /** 影响，一条一行。 */
  items: readonly ReactNode[]
  /** 末尾一句（能不能恢复）。 */
  note?: ReactNode
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => cancel.current?.focus(), [])
  return (
    <div
      className="k-confirm"
      role="alertdialog"
      aria-label={typeof title === 'string' ? title : confirmLabel}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onCancel()
        }
      }}
    >
      <p className="k-confirm-title">{title}</p>
      {items.length > 0 && (
        <ul className="k-confirm-items">
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
      {note && <p className="k-confirm-note">{note}</p>}
      <div className="k-confirm-actions">
        <Button size="sm" ref={cancel} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button size="sm" variant="danger" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
