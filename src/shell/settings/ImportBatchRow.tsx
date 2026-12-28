// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { batchCounts, type ImportBatch } from '../../workspace/backup/import-batches'
import { categoryName } from './backup-texts'

// 导入记录的一行：时刻与文件、每类写了几项，行尾「撤回」（点两次：第一次变「确认撤回」并出现「取消」，照设置 › 回放里清空本地历史）。

export function ImportBatchRow({ batch, busy, onRevert }: { batch: ImportBatch; busy: boolean; onRevert: () => void }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [confirming, setConfirming] = useState(false)
  const reverted = batch.revertedAt !== null
  const counts = batchCounts(batch)
  const what =
    counts.length === 0
      ? t`没写进任何东西`
      : counts.map(({ category, count }) => `${categoryName(category)} ${count}`).join(' · ')
  const state = reverted ? t`已撤回` : batch.failed.length > 0 ? t`${batch.failed.length} 项没写进` : ''
  return (
    <li className="kc-bk-row" data-reverted={reverted || undefined}>
      <span className="kc-bk-row-label">
        <span title={batch.file}>
          {formatMonthDayMinute(batch.at, zone)} · {batch.file}
        </span>
        <small>{[what, state].filter(Boolean).join(' · ')}</small>
        {batch.revertFailed.length > 0 && (
          <small className="is-bad" role="alert">
            {batch.revertFailed.map((note) => t`${note.label}：${note.message}`).join(t`；`)}
          </small>
        )}
      </span>
      {!reverted && batch.entries.length > 0 && (
        <span className="kc-bk-row-actions">
          {confirming && (
            <Button size="sm" onClick={() => setConfirming(false)} disabled={busy}>
              {t`取消`}
            </Button>
          )}
          <Button
            size="sm"
            variant={confirming ? 'danger' : undefined}
            pending={busy}
            disabled={busy}
            aria-label={confirming ? t`确认撤回 ${batch.file}` : t`撤回 ${batch.file}`}
            onClick={() => {
              if (!confirming) return setConfirming(true)
              setConfirming(false)
              onRevert()
            }}
          >
            {confirming ? t`确认撤回` : t`撤回`}
          </Button>
        </span>
      )}
    </li>
  )
}
