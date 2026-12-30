// SPDX-License-Identifier: AGPL-3.0-only
import { usePanelHost } from '../panels/kit/host'
import { useStockPreviewState } from '../panels/kit/symbol/stock-preview'
import type { ShellDialog } from '../panels/kit/types'
import { StockPreview } from './shell-overlays'

/** 个股预览第一次被请求时才加载。 */
export function StockPreviewSlot({ openDialog }: { openDialog: (dialog: ShellDialog) => void }) {
  const preview = usePanelHost().stockPreview
  return <StockPreview when={useStockPreviewState(preview) !== null} openDialog={openDialog} />
}
