// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useState, type ReactNode } from 'react'

// 分组行里能点开的一行（照 iOS 设置）：左边名字、右边当前值和 chevron，点开在行下方列出选项，选中的打勾（#2921）。
// 单选选完就收起；多选（multi）留着，再点行头收起。

export type PickOption = { id: string; label: ReactNode; section?: string; note?: string }

export function PickRow({
  label,
  value,
  options,
  selected,
  onPick,
  multi = false,
}: {
  label: string
  value: ReactNode
  options: readonly PickOption[]
  selected: readonly string[]
  onPick: (id: string) => void
  multi?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="kc-pick" data-open={open}>
      <Button variant="ghost" className="kc-pick-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="kc-pick-label">{label}</span>
        <span className="kc-pick-value">{value}</span>
        <svg className="kc-pick-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path d="M6 3l5 5-5 5" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </Button>
      {open && (
        <div className="kc-pick-options" role={multi ? 'group' : 'radiogroup'} aria-label={label}>
          {options.map((option, index) => {
            const heading = option.section !== options[index - 1]?.section ? option.section : undefined
            const checked = selected.includes(option.id)
            return (
              <div key={option.id} className="kc-pick-item">
                {heading && <span className="kc-pick-section">{heading}</span>}
                <Button
                  variant="ghost"
                  role={multi ? 'checkbox' : 'radio'}
                  aria-checked={checked}
                  className="kc-pick-option"
                  onClick={() => {
                    onPick(option.id)
                    if (!multi) setOpen(false)
                  }}
                >
                  <span className="kc-pick-option-label">{option.label}</span>
                  {option.note && <small>{option.note}</small>}
                  <svg className="kc-pick-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    {checked && <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.6" fill="none" />}
                  </svg>
                </Button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
