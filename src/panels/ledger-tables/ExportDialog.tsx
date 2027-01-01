// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { exportFile } from './ledger-data'
import { FormMessage } from './FormMessage'

export function ExportDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`整库导出`}
      description={t({
        message: '把台账全部记录导出成 JSON 文件，可在另一台电脑或重置后导入回来',
        context: 'tooltip',
      })}
      width={460}
      className="kc-lt-dialog"
    >
      <ExportForm onClose={onClose} />
    </ConsoleDialog>
  )
}

function ExportForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null)
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <p className="kc-lt-hint">
          {t({
            message: '导出 JSON 含账户、规格、成交、订单、流水和批次，浏览器可能清数据，定期导出备份',
            context: 'tooltip',
          })}
        </p>
        <FormMessage text={result?.text ?? null} bad={result?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button onClick={onClose}>{t`关闭`}</Button>
        <Button variant="primary" onClick={() => void exportFile(host).then(setResult)}>
          {t`导出`}
        </Button>
      </footer>
    </>
  )
}
