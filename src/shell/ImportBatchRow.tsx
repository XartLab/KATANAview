// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { Tag } from '@katana-ui/react'
import { Undo2 } from 'lucide-react'
import { useState } from 'react'
import { formatMonthDayMinute } from '../time/format'
import { Button } from '../ui/Button'
import { batchCounts, type ImportBatch } from '../workspace/backup/import-batches'
import { categoryName, sourceKindName } from './backup-texts'

// 导入记录的一行（#2777）：什么时候、哪个文件、每类写了几条、状态，行尾「撤回」（点两次：第一次变「确认撤回」并出现「取消」，
// 照设置 › 回放里清空本地历史的做法）。通用的视觉件（批次列表行），这一轮先放应用内，之后搬到 KatanaUI。

export function ImportBatchRow({ batch, busy, onRevert }: { batch: ImportBatch; busy: boolean; onRevert: () => void }) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const reverted = batch.revertedAt !== null
  const counts = batchCounts(batch)
  const total = batch.entries.length
  return (
    <li className="kc-bk-batch" data-reverted={reverted || undefined}>
      <span className="kc-bk-batch-time">{formatMonthDayMinute(batch.at)}</span>
      <span className="kc-bk-batch-main">
        <b title={batch.file}>{batch.file}</b>
        <span className="kc-bk-batch-cats">
          {counts.length === 0
            ? t`没写进任何东西`
            : counts.map(({ category, count }) => `${categoryName(category)} ${count}`).join(' · ')}
        </span>
        {batch.revertFailed.length > 0 && (
          <span className="kc-bk-batch-warn">
            {t`撤回时没撤成：`}
            {batch.revertFailed.map((item) => t`${item.label}（${item.message}）`).join(' · ')}
          </span>
        )}
      </span>
      <span className="kc-bk-batch-tags">
        <Tag tone="neutral" outlined>
          {sourceKindName(batch.kind)}
        </Tag>
        {reverted ? (
          <Tag tone={batch.revertFailed.length > 0 ? 'warn' : 'neutral'}>
            {t`已撤回 ${formatMonthDayMinute(batch.revertedAt!)}`}
          </Tag>
        ) : batch.failed.length > 0 ? (
          <Tag tone="warn">{t`${plural(batch.failed.length, { other: '# 条没写进' })}`}</Tag>
        ) : (
          <Tag tone="ok">{t`${plural(total, { other: '已写入 # 条' })}`}</Tag>
        )}
      </span>
      <span className="kc-bk-batch-actions">
        {!reverted && total > 0 && (
          <>
            {confirming && (
              <Button size="sm" onClick={() => setConfirming(false)} disabled={busy}>
                {t`取消`}
              </Button>
            )}
            <Button
              size="sm"
              variant={confirming ? 'danger' : undefined}
              disabled={busy}
              aria-label={confirming ? t`确认撤回 ${batch.file}` : t`撤回 ${batch.file}`}
              onClick={() => {
                if (!confirming) return setConfirming(true)
                setConfirming(false)
                onRevert()
              }}
            >
              <Undo2 aria-hidden size={12} />
              {confirming ? t`确认撤回` : t`撤回`}
            </Button>
          </>
        )}
      </span>
    </li>
  )
}
