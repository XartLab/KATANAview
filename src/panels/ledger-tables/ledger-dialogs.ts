// SPDX-License-Identifier: AGPL-3.0-only
import type { ComponentType } from 'react'
import { lazyDialog } from '../kit/lazy-body'
import type { PanelDialogProps } from '../kit/types'

// 四张表共用的对话框：每个面板的 spec.dialogs 都挂这一组，工具条、空态、右键菜单用 ctx.openPanelDialog(名字) 打开。
export const LEDGER_DIALOGS: Record<
  'execution' | 'import' | 'pending' | 'export' | 'restore' | 'reset' | 'trace',
  ComponentType<PanelDialogProps>
> = {
  execution: lazyDialog(() => import('./ExecutionDialog'), 'ExecutionDialog'),
  import: lazyDialog(() => import('./ImportDialog'), 'ImportDialog'),
  pending: lazyDialog(() => import('./PendingDialog'), 'PendingDialog'),
  export: lazyDialog(() => import('./ExportDialog'), 'ExportDialog'),
  restore: lazyDialog(() => import('./RestoreDialog'), 'RestoreDialog'),
  reset: lazyDialog(() => import('./ResetDialog'), 'ResetDialog'),
  trace: lazyDialog(() => import('./OrderTraceDialog'), 'OrderTraceDialog'),
}
