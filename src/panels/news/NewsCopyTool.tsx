// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Copy, Download } from 'lucide-react'
import { useState } from 'react'
import { downloadText } from '../kit/download'
import { copyText } from '../kit/export-markdown'
import { ToolButton } from '../kit/PanelToolbar'
import type { PanelContext } from '../kit/types'
import { formatFileStamp } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { loadedNews } from './news-loaded'
import { rowsToCsv } from './news-model'

// 工具条上的「复制」「导出」：给的是已载入的全部行、全部列（含 gist、themes、memberSources），不随屏幕上显示的列变少。
export function NewsCopyTool({ ctx, mode }: { ctx: PanelContext; mode: 'copy' | 'csv' }) {
  const { t } = useLingui()
  const [failed, setFailed] = useState(false)
  const zone = useDisplayZone()
  const run = () => {
    const rows = loadedNews(ctx.instance.id)
    const csv = rowsToCsv(rows)
    if (mode === 'csv') return downloadText(csv, `news-${formatFileStamp(Date.now(), zone)}.csv`)
    void copyText(csv).then((ok) => setFailed(!ok))
  }
  return (
    <ToolButton
      label={mode === 'copy' ? t`复制` : t`导出`}
      title={
        failed
          ? t({ message: `没能复制：浏览器不让写剪贴板`, context: 'tooltip' })
          : mode === 'copy'
            ? t({ message: `把已载入的全部行（全部列）复制成 CSV 文本`, context: 'tooltip' })
            : t({ message: `把已载入的全部行（全部列）导出成 CSV`, context: 'tooltip' })
      }
      onClick={run}
    >
      {mode === 'copy' ? <Copy /> : <Download />}
    </ToolButton>
  )
}
