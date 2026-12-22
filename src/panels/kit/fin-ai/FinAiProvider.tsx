// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { FinAiContext, type FinAiSlot } from '../../../analysis/fin-brief/slot'
import type { ShellDialog } from '../types'
import { FinAiButton } from './FinAiButton'
import { FinAiDialogContext } from './fin-ai-dialog'
import { FinAiPanel } from './FinAiPanel'

// 「AI 财务分析」的两处入口（#3009）：个股详情的财务区、分析面板（看板与单独一份工具）里的「财务分析」。
// 财务分析件在分析层，这里把按钮与展开的那块放进它留的插口（analysis/fin-brief/slot.ts）。

const SLOT: FinAiSlot = { Button: FinAiButton, Panel: FinAiPanel }

export function FinAiProvider({
  openDialog,
  children,
}: {
  openDialog: (dialog: ShellDialog) => void
  children: ReactNode
}) {
  return (
    <FinAiDialogContext value={openDialog}>
      <FinAiContext value={SLOT}>{children}</FinAiContext>
    </FinAiDialogContext>
  )
}
