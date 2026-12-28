// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { TextInput } from '../../ui/TextInput'

/** 输入控件：一行文字，名字在上；回车或离开时才写进 /params/<名字>（敲一个字不重取一次数）。 */
export function TextInputView({
  label,
  value,
  placeholder,
  onValue,
}: {
  label: string
  value: string
  placeholder?: string
  onValue: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  // 外面改了值（换了工作区、恢复默认）就跟着换，照 React 文档「props 变了重置 state」的写法，不用 effect。
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setDraft(value)
  }
  const commit = () => {
    if (draft !== value) onValue(draft)
  }
  return (
    <label className="kc-an-field">
      <span className="kc-an-field-label">{label}</span>
      <TextInput
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </label>
  )
}
