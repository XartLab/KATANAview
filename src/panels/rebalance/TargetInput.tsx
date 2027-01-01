// SPDX-License-Identifier: AGPL-3.0-only
import { Input } from '@katana-ui/react'
import { useState, type KeyboardEvent } from 'react'
import type { ActionResult } from '../kit/types'

// 目标列里的输入框：敲完回车或离开输入框才提交（经控制器的 targetAction），Esc 放弃；写空就是去掉这一项。
// 表是 ARIA grid，键盘和点击都会冒泡到表上（移行、打开、选中）：输入框里的按键和点击不让它们冒上去。

export function TargetInput({
  value,
  unit,
  label,
  onCommit,
}: {
  /** 现在的目标；没设是 null。 */
  value: string | null
  unit: string
  label: string
  onCommit: (raw: string | null) => ActionResult
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const finish = () => {
    if (draft === null) return
    const raw = draft.trim()
    if (raw === (value ?? '')) {
      setDraft(null)
      setError(null)
      return
    }
    const result = onCommit(raw === '' ? null : raw)
    if (result.ok) {
      setDraft(null)
      setError(null)
    } else setError(result.message)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') finish()
    else if (event.key === 'Escape') {
      setDraft(null)
      setError(null)
    }
  }
  return (
    <span className={`kc-rb-in${error ? ' is-bad' : ''}`} title={error ?? undefined}>
      <Input
        size="sm"
        className="h-auto border-0 bg-transparent px-0 shadow-none"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        placeholder="—"
        value={draft ?? value ?? ''}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={onKeyDown}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      />
      <span className="kc-rb-unit">{unit}</span>
    </span>
  )
}
