// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

// 分组行里能勾的一行（照 iOS 设置，跟 run-center 的 PickRow 一套外形，#2925）：左边名字与小字，右边当前值，最右一个勾。
// 整行是一个 role=checkbox 的按钮；选不了时置灰，原因写在小字里。

export function CheckRow({
  label,
  note,
  value,
  checked,
  disabled = false,
  onChange,
}: {
  label: string
  note?: ReactNode
  value?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      className="kc-bk-row is-check"
      onClick={() => onChange(!checked)}
    >
      <span className="kc-bk-row-label">
        {label}
        {note && <small>{note}</small>}
      </span>
      {value !== undefined && <span className="kc-bk-row-value">{value}</span>}
      <svg className="kc-bk-row-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        {checked && <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.6" fill="none" />}
      </svg>
    </button>
  )
}
