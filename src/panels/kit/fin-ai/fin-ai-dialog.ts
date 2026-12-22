// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { ShellDialog } from '../types'

// 「AI 财务分析」要开外壳的对话框（没连 Agent 时去「连接」的 Agent 一栏，同「问 Agent」）：插口的实现不带面板的 ctx，由 FinAiProvider 放进来。
export const FinAiDialogContext = createContext<((dialog: ShellDialog) => void) | null>(null)
