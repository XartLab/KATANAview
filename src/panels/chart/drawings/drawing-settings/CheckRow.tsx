// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 CheckboxRow 改写，取自 28b5ede（2026-10-22）。
// 带勾的一行：勾加名字在左，右边可以放这一项的控件。勾用 src/ui 的 Checkbox。

import type { ReactNode } from 'react'
import { Checkbox } from '../../../../ui/Checkbox'
import { SettingsRow } from './SettingsRow'

export function CheckRow({
  checked,
  onChange,
  label,
  disabled,
  child,
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  child?: boolean
  children?: ReactNode
}) {
  return (
    <SettingsRow
      child={child}
      label={
        <Checkbox checked={checked} onChange={onChange} disabled={disabled}>
          {label}
        </Checkbox>
      }
    >
      {children}
    </SettingsRow>
  )
}
