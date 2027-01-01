// SPDX-License-Identifier: AGPL-3.0-only
import { Input } from '@katana-ui/react'
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'

// 日志里备注那一格：直接在格子里改，回车或离开时存（trade.annotate），Esc 放弃。备注挂在平仓那笔成交上。

export const MAX_NOTE = 500

export function NoteCell({ value, onSave, label }: { value: string; onSave: (note: string) => void; label: string }) {
  const { t } = useLingui()
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? value
  const commit = () => {
    if (draft !== null && draft !== value) onSave(draft)
    setDraft(null)
  }
  return (
    <Input
      size="sm"
      className="h-auto border-transparent bg-transparent shadow-none kc-jr-note"
      aria-label={label}
      maxLength={MAX_NOTE}
      placeholder={t`备注`}
      value={shown}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setDraft(null)
          event.currentTarget.blur()
        }
      }}
    />
  )
}
