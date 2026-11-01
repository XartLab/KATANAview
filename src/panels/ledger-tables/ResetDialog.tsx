// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { FormMessage } from './FormMessage'
import { exportFile, liveTotal } from './ledger-data'
import { translateMessage } from '../../i18n/translate-message'
import { useLedgerRead } from './use-ledger'

export function ResetDialog({ open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`重置台账`}
      description={t({
        message: '清空台账里的全部记录。清之前要先导出，或者明确选择放弃这份数据。',
        context: 'tooltip',
      })}
      width={480}
      className="kc-lt-dialog"
    >
      <ResetForm onClose={onClose} />
    </ConsoleDialog>
  )
}

function ResetForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const records = useLedgerRead(liveTotal)
  const status = useSelector(host.ledger.store, (state) => state)
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null)
  const [done, setDone] = useState(false)
  const hasData = records > 0 || status.status === 'locked'
  // 没有数据，或者这份数据已经导出过（之后没再改）：可以直接清
  const safe = !hasData || status.exported

  const reset = async (discard: boolean) => {
    const outcome = await host.ledger.reset({ discard })
    setResult({ text: translateMessage(outcome.message), bad: !outcome.ok })
    if (outcome.ok) setDone(true)
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        {done ? (
          <p className="kc-lt-hint">{t`台账已清空。`}</p>
        ) : !hasData ? (
          <p className="kc-lt-hint">{t`台账里现在没有记录。`}</p>
        ) : safe ? (
          <p className="kc-lt-hint">
            {t`台账里有 ${plural(records, { other: '# 条记录' })}，已经导出过。重置会把它们全部清掉，之后可以用整库导入放回来。`}
          </p>
        ) : (
          <>
            <p className="kc-lt-hint is-warn">
              {status.status === 'locked'
                ? t`台账里有旧格式的记录，这份数据还没导出过。重置清掉就找不回来了。`
                : t`台账里有 ${plural(records, { other: '# 条记录' })}，这份数据还没导出过。重置清掉就找不回来了。`}
            </p>
            <p className="kc-lt-hint">{t`先导出，再重置；或者明确选「放弃数据并重置」。`}</p>
          </>
        )}
        <FormMessage text={result?.text ?? null} bad={result?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{done ? t`关闭` : t`取消`}</Button>
        <span className="k-spacer" />
        {!done && hasData && !safe && (
          <>
            <Button onClick={() => void exportFile(host).then(setResult)}>{t`先导出`}</Button>
            <Button variant="danger" onClick={() => void reset(true)}>
              {t`放弃数据并重置`}
            </Button>
          </>
        )}
        {!done && safe && hasData && (
          <Button variant="danger" onClick={() => void reset(false)}>
            {t`重置`}
          </Button>
        )}
      </footer>
    </>
  )
}
