// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { History } from 'lucide-react'
import { useState } from 'react'
import { log } from '../logging/log'
import type { ImportBatch } from '../workspace/backup/import-batches'
import { revertBatch, type Context } from '../workspace/backup/import-session'
import { ImportBatchRow } from './ImportBatchRow'

// 导入记录（#2777）：每次确认导入一行，最新的在上面；整批撤回只撤那一批写进去的（台账是撤批次，行留着）。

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
  const revert = async (batch: ImportBatch) => {
    setBusy(batch.id)
    const done = await revertBatch(context, batch.id)
    setBusy(null)
    if (done)
      log.info('workspace', `撤回导入 ${done.file}：${done.entries.length} 条，没撤成 ${done.revertFailed.length} 条`)
    onChanged()
  }
  return (
    <section className="kc-bk-section" aria-labelledby="kc-bk-history">
      <header className="kc-bk-head">
        <h4 id="kc-bk-history">{t`导入记录`}</h4>
        <p>{t`每次导入一批，可以整批撤回：新建的删掉，换掉的换回原样，台账撤掉这一批的成交（只标删除，不抹行）。`}</p>
      </header>
      {batches.length === 0 ? (
        <p className="kc-bk-empty">
          <History aria-hidden size={16} />
          {t`还没有导入过。导入一次以后，这里能看到写了什么，也能整批撤回。`}
        </p>
      ) : (
        <ul className="kc-bk-batches" aria-label={t`导入记录`}>
          {batches.map((batch) => (
            <ImportBatchRow key={batch.id} batch={batch} busy={busy === batch.id} onRevert={() => void revert(batch)} />
          ))}
        </ul>
      )}
    </section>
  )
}
