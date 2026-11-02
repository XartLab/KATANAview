// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { FormMessage } from './FormMessage'
import { liveTotal } from './ledger-data'
import { translateMessage } from '../../i18n/translate-message'
import { useLedgerRead } from './use-ledger'

export function RestoreDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`整库导入`}
      description={t({ message: '从整库导出的 JSON 文件恢复台账；只能导入到空台账里。', context: 'tooltip' })}
      width={460}
      className="kc-lt-dialog"
    >
      <RestoreForm onClose={onClose} />
    </ConsoleDialog>
  )
}

function RestoreForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const input = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null)
  const filled = useLedgerRead(liveTotal) > 0
  const pick = async (file: File | undefined) => {
    if (!file) return
    const outcome = await host.ledger.importAll(await file.text())
    setResult({ text: translateMessage(outcome.message), bad: !outcome.ok })
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <p className="kc-lt-hint">
          {t({ message: '选整库导出的 JSON 文件。版本对不上的文件会被拒绝，不做迁移。', context: 'tooltip' })}
          {filled
            ? t({ message: ' 台账里现在已经有记录：整库导入只进空台账，要覆盖请先导出，再重置。', context: 'tooltip' })
            : ''}
        </p>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          className="kc-visually-hidden"
          aria-label={t`选择整库备份文件`}
          onChange={(event) => {
            void pick(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <div>
          <Button disabled={filled} onClick={() => input.current?.click()}>
            {t`选择备份文件…`}
          </Button>
        </div>
        <FormMessage text={result?.text ?? null} bad={result?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <span className="k-spacer" />
        <Button variant="primary" onClick={onClose}>
          {t`关闭`}
        </Button>
      </footer>
    </>
  )
}
