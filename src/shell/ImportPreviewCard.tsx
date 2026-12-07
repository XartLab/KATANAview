// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { Tag } from '@katana-ui/react'
import { FileArchive, ShieldAlert } from 'lucide-react'
import { formatMonthDayMinute } from '../time/format'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/Segmented'
import { choiceOf, planSteps, type Choice, type PreviewRow } from '../workspace/backup/import-plan'
import type { ImportPreview } from '../workspace/backup/import-session'
import { categoryName, problemText, skipText, sourceKindName } from './backup-texts'
import { ConflictRow } from './ConflictRow'

// 导入预览（#2777）：文件是什么、每类新增 / 同名冲突 / 跳过各几条（哈希对不上的那一类标红、写清是哪一类），
// 冲突逐条选；确认按钮上写这次真会写几条。预览本身不写任何东西，「取消」就当没选过这个文件。

const conflictRows = (rows: readonly PreviewRow[]) => rows.filter((row) => row.state.status === 'conflict')
const skippedRows = (rows: readonly PreviewRow[]) =>
  rows.filter((row) => row.state.status !== 'conflict' && row.state.status !== 'new')

export function ImportPreviewCard({
  preview,
  choices,
  onChoices,
  busy,
  onConfirm,
  onCancel,
}: {
  preview: ImportPreview
  choices: Readonly<Record<string, Choice>>
  onChoices: (next: Record<string, Choice>) => void
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const steps = planSteps(preview.categories, choices).length
  // 包里有、但一条都没有的类（备份时本机就是空的）不列：一行 0 0 0 只是噪音。整类有毛病的照列。
  const shownCategories = preview.categories.filter((category) => category.problem || category.rows.length > 0)
  const createdAt = preview.createdAt ? Date.parse(preview.createdAt) : NaN
  const choose = (rowId: string, choice: Choice) => onChoices({ ...choices, [rowId]: choice })
  const chooseAll = (rows: readonly PreviewRow[], choice: Choice) =>
    onChoices({ ...choices, ...Object.fromEntries(rows.map((row) => [row.id, choice])) })
  const skipped = preview.categories.flatMap((category) =>
    category.problem ? [] : skippedRows(category.rows).map((row) => ({ category: category.id, row })),
  )
  return (
    <section className="kc-bk-preview" aria-label={t`导入预览`}>
      <header className="kc-bk-file">
        <FileArchive aria-hidden size={18} />
        <span className="kc-bk-file-name" title={preview.file}>
          {preview.file}
        </span>
        <Tag tone="neutral">{sourceKindName(preview.kind)}</Tag>
        {Number.isFinite(createdAt) && (
          <span className="kc-bk-file-meta">{t`备份于 ${formatMonthDayMinute(createdAt)}`}</span>
        )}
      </header>

      <table className="kc-bk-summary" aria-label={t`各类条数`}>
        <thead>
          <tr>
            <th scope="col">{t`类别`}</th>
            <th scope="col">{t`新增`}</th>
            <th scope="col">{t`同名冲突`}</th>
            <th scope="col">{t`跳过`}</th>
          </tr>
        </thead>
        <tbody>
          {shownCategories.map((category) => (
            <tr key={category.id} data-problem={category.problem?.kind}>
              <th scope="row">
                <span className="kc-bk-summary-name">{categoryName(category.id)}</span>
                {category.problem && (
                  <span className="kc-bk-problem" role={category.problem.kind === 'hashMismatch' ? 'alert' : undefined}>
                    <ShieldAlert aria-hidden size={12} />
                    {problemText(category.problem)}
                  </span>
                )}
              </th>
              <td data-zero={category.counts.added === 0 || undefined}>{category.counts.added}</td>
              <td data-zero={category.counts.conflicts === 0 || undefined} data-kind="conflict">
                {category.counts.conflicts}
              </td>
              <td data-zero={category.counts.skipped === 0 || undefined}>{category.counts.skipped}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {preview.categories.map((category) => {
        const rows = category.problem ? [] : conflictRows(category.rows)
        if (rows.length === 0) return null
        const all = rows.every((row) => choiceOf(choices, row.id) === choiceOf(choices, rows[0].id))
          ? choiceOf(choices, rows[0].id)
          : null
        return (
          <section key={category.id} className="kc-bk-conflicts" aria-label={t`${categoryName(category.id)}的冲突`}>
            <header>
              <b>{categoryName(category.id)}</b>
              <span>{t`${plural(rows.length, { other: '# 处同名' })}`}</span>
              {rows.length > 1 && (
                <span className="kc-bk-bulk">
                  <small>{t`全部`}</small>
                  <Segmented
                    size="sm"
                    label={t`${categoryName(category.id)}的冲突全部`}
                    value={all}
                    onValue={(value) => chooseAll(rows, value as Choice)}
                    options={[
                      ['keep', t`保留现有`],
                      ['replace', category.id === 'ledger' ? t`追加到现有` : t`换成导入的`],
                      ['both', t`两个都留`],
                    ]}
                  />
                </span>
              )}
            </header>
            <ul>
              {rows.map((row) =>
                row.state.status === 'conflict' ? (
                  <ConflictRow
                    key={row.id}
                    label={row.label}
                    detail={row.detail}
                    existingLabel={row.state.existing.label}
                    existingDetail={row.state.existing.detail}
                    choice={choiceOf(choices, row.id)}
                    onChoice={(choice) => choose(row.id, choice)}
                    replaceBlocked={row.state.existing.replaceBlocked}
                    replaceText={category.id === 'ledger' ? t`追加到现有` : undefined}
                  />
                ) : null,
              )}
            </ul>
          </section>
        )
      })}

      {skipped.length > 0 && (
        <details className="kc-bk-skipped">
          <summary>{t`跳过的 ${plural(skipped.length, { other: '# 条' })}`}</summary>
          <ul>
            {skipped.map(({ category, row }) => (
              <li key={row.id}>
                <span className="kc-bk-skip-cat">{categoryName(category)}</span>
                <b title={row.label}>{row.label}</b>
                <span className="kc-bk-skip-why" title={row.detail}>
                  {row.state.status === 'skip' && row.state.reason === 'refill' ? row.detail : skipText(row.state)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <footer className="kc-bk-actions">
        <span className="kc-bk-note">{t`预览不写任何东西；确认后这一批记进导入记录，可以整批撤回。`}</span>
        <span className="k-spacer" />
        <Button onClick={onCancel} disabled={busy}>
          {t`取消`}
        </Button>
        <Button variant="primary" onClick={onConfirm} disabled={busy || steps === 0}>
          {busy ? t`正在导入…` : steps === 0 ? t`没有要导入的` : t`导入 ${plural(steps, { other: '# 条' })}`}
        </Button>
      </footer>
    </section>
  )
}
