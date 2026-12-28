// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

/**
 * 矮面板里表下面那句说明放不下：面板给一个接收函数，表就不再画那一行，把字交给它（面板在工具条里收成「?」，悬停才读）。
 * 没有这个上下文（高面板、别的面板）表照旧在底部画出来。表在别处重画或卸载时传 null 收回。
 */
export const TableFootHintContext = createContext<((text: string | null) => void) | null>(null)
