// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useState, type KeyboardEvent } from 'react'
import { MAX_OVERRIDE_LENGTH } from '../../i18n/overrides'
import { checkTranslation, type TranslationRow } from '../../i18n/translation-rows'
import { Textarea } from '@katana-ui/react'
import { Button } from '../../ui/Button'

// 翻译页的编辑区（#1513）：照 Weblate 的单条编辑（源文、参考译文、输入框、保存并下一条）加 Poedit 的占位符检查。
// 只改用户层；占位符和源文对不上就标红、不让保存。父组件用 key 换条，草稿随条目重置。

export function TranslationEditor({
  row,
  context,
  hasNext,
  userLocale,
  onSave,
  onRevert,
}: {
  row: TranslationRow
  /** 这条文案的上下文（msgctxt），没有是 undefined。 */
  context: string | undefined
  hasNext: boolean
  /** 在整套用户语言里：去掉这条不会回到内置，是删掉这条译文。 */
  userLocale: boolean
  /** next：保存后跳到下一条。 */
  onSave: (text: string, next: boolean) => void
  onRevert: () => void
}) {
  const { t } = useLingui()
  const initial = row.user ?? (row.origin === 'source' || row.origin === 'pack' ? '' : row.current)
  const [draft, setDraft] = useState(initial)
  const trimmed = draft.trim() === '' ? '' : draft
  const issue = trimmed === '' ? null : checkTranslation(row.placeholders, trimmed)
  const tooLong = trimmed.length > MAX_OVERRIDE_LENGTH
  const changed = trimmed !== '' && trimmed !== initial
  const canSave = changed && issue === null && !tooLong
  const save = (next: boolean) => {
    if (canSave) onSave(trimmed, next)
    else if (next && (trimmed === '' || trimmed === initial) && hasNext) onSave('', true)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      save(false)
    }
  }
  return (
    <section className="kc-tr-editor" aria-label={t`编辑译文`}>
      <dl className="kc-tr-facts">
        <dt>{t`id`}</dt>
        <dd>
          <code>{row.id}</code>
          {context && (
            <small>
              {' '}
              · {t`上下文`} {context}
            </small>
          )}
        </dd>
        <dt>{t`源文`}</dt>
        <dd data-testid="tr-source">{row.source ?? t`（源文里没有这条）`}</dd>
        {row.builtin !== null && (
          <>
            <dt>{t`内置译文`}</dt>
            <dd data-testid="tr-builtin">{row.builtin}</dd>
          </>
        )}
      </dl>
      <label className="kc-tr-field">
        <span>{t`用户译文`}</span>
        <Textarea
          className={`kc-tr-text${issue || tooLong ? ' err' : ''}`}
          value={draft}
          rows={2}
          spellCheck={false}
          aria-invalid={issue !== null || tooLong}
          aria-describedby="kc-tr-issue"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      <p id="kc-tr-issue" className={`kc-tr-issue${issue || tooLong ? ' is-bad' : ''}`} role="status">
        {issue ?? (tooLong ? t`太长，最多 ${plural(MAX_OVERRIDE_LENGTH, { other: '# 个字符' })}` : (row.problem ?? ''))}
      </p>
      <div className="kc-tr-actions">
        <Button variant="primary" size="sm" disabled={!canSave} onClick={() => save(false)} title={t`Ctrl+Enter`}>
          {t`保存`}
        </Button>
        <Button size="sm" disabled={issue !== null || tooLong || (!hasNext && !canSave)} onClick={() => save(true)}>
          {t`保存并下一条`}
        </Button>
        <Button size="sm" disabled={row.user === null} onClick={onRevert}>
          {userLocale ? t`删除这条` : t`还原为内置`}
        </Button>
      </div>
    </section>
  )
}
