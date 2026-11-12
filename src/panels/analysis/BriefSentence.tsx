// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { BriefResult } from '../../analysis/brief/book'
import { sentenceSegments, sentenceSources } from '../../analysis/brief/display'
import type { FrozenCite, StoredSentence } from '../../analysis/brief/resolve'
import type { OpenTable } from '../../analysis/functions'
import type { HeadlineSegment } from '../../analysis/headline'
import { CiteView } from '../../analysis/views/CiteView'
import { renderProblem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'

// 稿里的一句（规格 #1802）：句式里的字 + 平台填的数（读数字体，跟结论句同一套分段），句末一枚来源角标指向冻结的那一行。
// 改的时候改的是句式（{名字} 是数的位置，数改不了）；存不了的（手写了数字、删了占位）当场说原因，不存。

export function BriefSentence({
  sentence,
  cites,
  editing,
  openTable,
  onSave,
  onRemove,
}: {
  sentence: StoredSentence
  cites: Readonly<Record<string, FrozenCite>>
  editing: boolean
  openTable: OpenTable
  onSave: (text: string) => BriefResult
  onRemove: () => void
}) {
  const { t, i18n } = useLingui()
  const [draft, setDraft] = useState(sentence.text)
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => {
    if (draft === sentence.text) return
    const result = onSave(draft)
    setProblem(
      result.ok
        ? null
        : result.problems
            .map((item) => renderProblem(item, i18n))
            .join(t({ message: '；', context: '原因之间的分隔符' })),
    )
  }
  if (editing)
    return (
      <div className="kc-an-stack is-row gap-tight">
        <TextInput
          size="sm"
          aria-label={t`改这一句`}
          aria-invalid={problem !== null}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save()
          }}
        />
        <Button size="sm" onClick={onRemove}>
          {t`删掉这一句`}
        </Button>
        {problem && (
          <span className="kc-an-cite-problem" role="alert">
            {problem}
          </span>
        )}
      </div>
    )
  return (
    <p className="kc-an-text is-body" data-sentence={sentence.id}>
      <Segments segments={sentenceSegments(sentence.text, sentence.slots, cites)} />
      {sentence.edited && <span className="kc-an-text is-note">{t`（改过）`}</span>}{' '}
      <CiteView sources={sentenceSources(i18n, sentence.cites, cites)} openTable={openTable} />
    </p>
  )
}

/** 一段一段画：数用读数的字体与语义色（跟 HeadlineView 同一组类名）。 */
function Segments({ segments }: { segments: readonly HeadlineSegment[] }) {
  return segments.map((segment, index) =>
    segment.value ? (
      <span
        key={index}
        className={`kc-an-headline-value${segment.tone ? ` is-${segment.tone}` : ''}${segment.unavailable ? ' is-unavailable' : ''}`}
      >
        {segment.text}
      </span>
    ) : (
      segment.text
    ),
  )
}
