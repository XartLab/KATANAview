// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 DialogRow 改写，取自 28b5ede（2026-10-22）。
// 一行：左边是名字（也可以是带勾的名字），右边是控件；没有控件的行（只有一个勾）占满整行。外观是我们的（styles/drawing-settings.css）。

import type { ReactNode } from 'react'

export function SettingsRow({
  label,
  children,
  child,
}: {
  label?: ReactNode
  children?: ReactNode
  /** 缩进一级（音量分布的子项）。 */
  child?: boolean
}) {
  return (
    <div className={`kc-ds-row${child ? ' is-child' : ''}`}>
      {label !== undefined && <div className="kc-ds-label">{label}</div>}
      {children != null && children !== false && <div className="kc-ds-inputs">{children}</div>}
    </div>
  )
}
