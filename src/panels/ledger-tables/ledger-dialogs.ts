// SPDX-License-Identifier: AGPL-3.0-only
import type { ComponentType } from 'react'
import type { PanelDialogProps } from '../kit/types'
import { ExportDialog } from './ExportDialog'
import { ResetDialog } from './ResetDialog'
import { RestoreDialog } from './RestoreDialog'
import { ExecutionDialog } from './ExecutionDialog'
import { ImportDialog } from './ImportDialog'
import { PendingDialog } from './PendingDialog'
import { OrderTraceDialog } from './OrderTraceDialog'

// 四张表共用的对话框：每个面板的 spec.dialogs 都挂这一组，工具条、空态、右键菜单用 ctx.openPanelDialog(名字) 打开。
export const LEDGER_DIALOGS: Record<
  'execution' | 'import' | 'pending' | 'export' | 'restore' | 'reset' | 'trace',
  ComponentType<PanelDialogProps>
> = {
  execution: ExecutionDialog,
  import: ImportDialog,
  pending: PendingDialog,
  export: ExportDialog,
  restore: RestoreDialog,
  reset: ResetDialog,
  trace: OrderTraceDialog,
}
