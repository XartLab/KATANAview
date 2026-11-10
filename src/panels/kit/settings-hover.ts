// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

// 设置窗底部的说明区：悬停或聚焦在哪一项上，就显示那一项的名称与说明（行内不再放灰字说明）。行经这个上下文报告，窗来显示。

export type HoverInfo = { name: string; tip: string | null }
export const SettingsHoverContext = createContext<(info: HoverInfo) => void>(() => {})
