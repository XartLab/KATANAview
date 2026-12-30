// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useState } from 'react'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import type { CategoryId } from '../../workspace/backup/backup-format'
import {
  changeSummary,
  choiceOf,
  type CategoryPreview,
  type Choice,
  type PreviewRow,
} from '../../workspace/backup/import-plan'
import type { ImportPreview } from '../../workspace/backup/import-session'
import { categoryName, problemText, skipText, sourceKindName } from './backup-texts'
import { CheckRow } from './CheckRow'
import { ConflictRow } from './ConflictRow'

// 导入预览（#2925）：顶上一句「本次变更」，下面一类一组：组头勾这一类导不导、写新增 / 同名 / 跳过各几项，同名的逐条选；
// 密钥那一类要先输入备份口令，由本机服务解开后才列出名字。预览不写任何东西，「取消」就当没选过这个文件。

const conflicts = (rows: readonly PreviewRow[]) => rows.filter((row) => row.state.status === 'conflict')
const skipped = (rows: readonly PreviewRow[]) =>
  rows.filter((row) => row.state.status !== 'conflict' && row.state.status !== 'new')

export function ImportPreviewCard({
  preview,
  choices,
  onChoices,
  excluded,
  onExcluded,
  busy,
  onUnlock,
  onConfirm,
  onCancel,
}: {
  preview: ImportPreview
  choices: Readonly<Record<string, Choice>>
  onChoices: (next: Record<string, Choice>) => void
  excluded: ReadonlySet<CategoryId>
  onExcluded: (next: ReadonlySet<CategoryId>) => void
  busy: boolean
  onUnlock: (passphrase: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [passphrase, setPassphrase] = useState('')
  const summary = changeSummary(preview.categories, choices, excluded)
  const steps = summary.added + summary.replaced
  // 一条都没有的类（备份时本机就是空的）不列；整类有毛病的照列。
  const shown = preview.categories.filter((category) => category.problem || category.rows.length > 0)
  const createdAt = preview.createdAt ? Date.parse(preview.createdAt) : NaN
  const choose = (rowId: string, choice: Choice) => onChoices({ ...choices, [rowId]: choice })
  const include = (id: CategoryId, on: boolean) => {
    const next = new Set(excluded)
    if (on) next.delete(id)
    else next.add(id)
    onExcluded(next)
  }
  const countsText = (category: CategoryPreview) => {
    if (category.problem) return problemText(category.problem)
    const { added, conflicts: same, skipped: skip } = category.counts
    return t`新增 ${added} · 同名 ${same} · 跳过 ${skip}`
  }
  const head = [
    sourceKindName(preview.kind),
    Number.isFinite(createdAt) ? t`备份于 ${formatMonthDayMinute(createdAt, zone)}` : '',
    preview.appVersion ? t`版本 ${preview.appVersion}` : '',
  ].filter(Boolean)

  return (
    <section className="kc-bk-preview" aria-label={t`导入预览`}>
      <p className="kc-bk-file">
        <b title={preview.file}>{preview.file}</b>
        <span>{head.join(' · ')}</span>
      </p>
      <p className="kc-bk-summary" role="status">
        {t`本次变更：新增 ${summary.added} 项，覆盖 ${summary.replaced} 项，跳过 ${summary.skipped} 项`}
      </p>

      {shown.map((category) => {
        const included = !excluded.has(category.id)
        const locked = category.problem?.kind === 'locked' || category.problem?.kind === 'badPassphrase'
        const usable = !category.problem && category.id !== 'extensions'
        const rows = included && usable ? conflicts(category.rows) : []
        const all = rows.length > 1 && rows.every((row) => choiceOf(choices, row) === choiceOf(choices, rows[0]!))
        const single = rows.some((row) => row.state.status === 'conflict' && row.state.existing.single)
        const name = categoryName(category.id)
        const others = skipped(category.rows)
        return (
          <div key={category.id} className="kc-bk-card" role="group" aria-label={name}>
            <CheckRow
              label={name}
              note={countsText(category)}
              checked={(included && usable) || (locked && included)}
              disabled={!usable && !locked}
              onChange={(on) => include(category.id, on)}
            />
            {locked && included && (
              <form
                className="kc-bk-row"
                onSubmit={(event) => {
                  event.preventDefault()
                  onUnlock(passphrase)
                }}
              >
                <span className="kc-bk-row-label">{t`备份口令`}</span>
                <TextInput
                  size="sm"
                  type="password"
                  autoComplete="current-password"
                  value={passphrase}
                  aria-label={t`备份口令`}
                  aria-invalid={category.problem?.kind === 'badPassphrase' ? true : undefined}
                  onChange={(event) => setPassphrase(event.target.value)}
                />
                <Button size="sm" type="submit" disabled={busy || passphrase === ''}>
                  {t`解开`}
                </Button>
              </form>
            )}
            {rows.length > 1 && (
              <div className="kc-bk-row">
                <span className="kc-bk-row-label">{t`同名的全部`}</span>
                <Segmented
                  size="sm"
                  label={t`${name}同名的全部`}
                  value={all ? choiceOf(choices, rows[0]!) : null}
                  onValue={(value) =>
                    onChoices({ ...choices, ...Object.fromEntries(rows.map((row) => [row.id, value as Choice])) })
                  }
                  options={[
                    ['keep', t`保留本机`],
                    ['replace', category.id === 'ledger' ? t`追加` : t`用导入的`],
                    ...(single ? [] : ([['both', t`都留`]] as [string, string][])),
                  ]}
                />
              </div>
            )}
            {rows.map((row) =>
              row.state.status === 'conflict' ? (
                <ConflictRow
                  key={row.id}
                  label={row.label}
                  detail={row.detail}
                  existingDetail={row.state.existing.detail}
                  choice={choiceOf(choices, row)}
                  onChoice={(choice) => choose(row.id, choice)}
                  single={row.state.existing.single}
                  replaceBlocked={row.state.existing.replaceBlocked}
                  replaceText={category.id === 'ledger' ? t`追加` : undefined}
                />
              ) : null,
            )}
            {included && others.length > 0 && (
              <details className="kc-bk-skipped">
                <summary>{t`跳过的 ${plural(others.length, { other: '# 项' })}`}</summary>
                <ul>
                  {others.map((row) => (
                    <li key={row.id}>
                      <span title={row.label}>{row.label}</span>
                      <small>{skipText(row.state)}</small>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )
      })}

      <div className="kc-bk-actions">
        <Button size="sm" onClick={onCancel} disabled={busy}>
          {t`取消`}
        </Button>
        <Button variant="primary" size="sm" onClick={onConfirm} pending={busy} disabled={busy || steps === 0}>
          {steps === 0 ? t`没有要导入的` : t`导入 ${plural(steps, { other: '# 项' })}`}
        </Button>
      </div>
    </section>
  )
}
