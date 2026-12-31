// SPDX-License-Identifier: AGPL-3.0-only
import type { CSSProperties } from 'react'

/**
 * 排版用组件库的 Stack 与 Cluster；它们不管高度，铺满一格的外框（类名写 kc-an-fill，analysis.css）用这一份。
 * 格子比 least 还矮时整格滚动，里面的件不压到看不见。
 */
export const fill = (least: number): CSSProperties => ({ flex: '1 1 0', minWidth: 0, minHeight: least })
/** 里面占剩余高度、自己滚的那块。 */
export const REST: CSSProperties = { flex: '1 1 0', minHeight: 0 }
