// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { log } from '../../logging/log'
import type { ImportBatch } from '../../workspace/backup/import-batches'
import { dismissBatch, revertableBatch, revertBatch, type Context } from '../../workspace/backup/import-session'
import { ImportBatchRow } from './ImportBatchRow'

// 导入记录（#2925，按批次撤回沿用 #2780）：每次导入一行，最新的在上面；撤回只撤那一批写进去的（台账是撤批次，行留着）。

export function ImportHistory({
  context,
  batches,
  onChanged,
}: {
  context: Context
  batches: readonly ImportBatch[]
  onChanged: () => void
}) {
  const { t } = useLingui()
  const [busy, setBusy] = useState<string | null>(null)
  // 记录没存下时重读到的还是旧的：这一回的结果留在界面上。
  const [unsaved, setUnsaved] = useState<ImportBatch | null>(null)
  const latest = revertableBatch(batches)
  const revert = async (batch: ImportBatch) => {
    setBusy(batch.id)
    const done = await revertBatch(context, batch.id)
    setBusy(null)
    setUnsaved(done && done.revertedAt === null ? done : null)
    if (done) log.info('workspace', `撤回导入 ${done.file}：没撤成 ${done.revertFailed.length} 项`)
    onChanged()
  }
  return (
    <section className="kc-bk-section" aria-labelledby="kc-bk-history">
      <h4 id="kc-bk-history">{t`导入记录`}</h4>
      {batches.length === 0 ? (
        <p className="kc-bk-note">{t`还没有导入过`}</p>
      ) : (
        <ul className="kc-bk-card" aria-label={t`导入记录`}>
          {batches.map((batch) => (
            <ImportBatchRow
              key={batch.id}
              batch={unsaved?.id === batch.id ? unsaved : batch}
              blocked={batch.id !== latest}
              busy={busy === batch.id}
              onRevert={() => void revert(batch)}
              onDismiss={() => {
                if (dismissBatch(context, batch.id)) setUnsaved(null)
                onChanged()
              }}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
