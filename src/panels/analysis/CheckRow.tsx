// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CheckEntry } from '../../analysis/brief/book'
import { checkValueText, citedSource, diffText, sentenceSegments, sentenceSources } from '../../analysis/brief/display'
import { isLate, nextTradingDay } from '../../analysis/brief/judge'
import { formatValue } from '../../analysis/format'
import type { OpenTable } from '../../analysis/functions'
import { CiteView } from '../../analysis/views/CiteView'
import { renderProblem, type Problem } from '../../i18n/problem'
import { Checkbox } from '../../ui/Checkbox'
import { NumberInput } from '../../ui/NumberInput'
import { VerdictMark } from './VerdictMark'

// 明日验证的一条（规格 #1802）。三种画法：
// - 草稿：勾选 + 那句话（阈值能改）+ 依据的角标；
// - 接受了、还没判：「待核」，写为什么还没判（没到收盘定稿、取数失败）；
// - 判过：判定标记 + 那句话，下一行写实际的数、比阈值差多少（#2755）、那天那一行的角标；开盘后才接受的整行降一级、标「事后 · 不计」。
// 对、错不用红绿（A 股红绿是涨跌，见 VerdictMark）；每种结果都写字，不只靠颜色。
// 每条都写来源：「手写」或「Agent」（用户 2026-11-12 定第 5 条）；手写的目标日不是下一个交易日时写「判 某天」。

export function CheckRow({
  entry,
  selected,
  onSelect,
  onThreshold,
  pending,
  openTable,
}: {
  entry: CheckEntry
  /** 草稿才有：勾上没有、勾的时候、改阈值。 */
  selected?: boolean
  onSelect?: (on: boolean) => void
  onThreshold?: (value: number) => void
  /** 还没判的原因（判过一轮、取不到时）。 */
  pending?: Problem
  openTable: OpenTable
}) {
  const { t, i18n } = useLingui()
  const { check, cites, result } = entry
  const segments = sentenceSegments(check.text, check.slots, cites, check.threshold, check.percent)
  const sentence = segments.map((segment) => segment.text).join('')
  const basis = <CiteView sources={sentenceSources(i18n, check.cites, cites)} openTable={openTable} />
  const source = (
    <span className="kc-an-text is-note" data-source={entry.source}>
      {entry.source === 'manual' ? t`手写` : t`Agent`}
    </span>
  )
  const target =
    entry.target === nextTradingDay(entry.writtenOn) ? null : (
      <span className="kc-an-text is-note">{t`判 ${entry.target}`}</span>
    )
  if (entry.state === 'draft')
    return (
      <div className="kc-an-stack is-row gap-tight" data-check={entry.id}>
        <Checkbox checked={selected === true} onChange={(on) => onSelect?.(on)} label={sentence}>
          {sentence}
        </Checkbox>
        {check.op !== null && check.threshold !== null && onThreshold && (
          <NumberInput
            size="sm"
            width={72}
            label={t`阈值：${sentence}`}
            value={check.threshold}
            unit={check.percent ? '%' : undefined}
            onValue={onThreshold}
          />
        )}
        {entry.edited && <span className="kc-an-text is-note">{t`（改过）`}</span>}
        {basis}
      </div>
    )
  const late = entry.acceptedAt !== null && isLate(entry.acceptedAt, entry.target)
  const verdict = result?.verdict ?? 'pending'
  const label = verdict === 'hit' ? t`对` : verdict === 'miss' ? t`错` : verdict === 'void' ? t`无法核对` : t`待核`
  const actual =
    result === null
      ? null
      : typeof result.actual === 'boolean'
        ? { text: result.actual ? t`在` : t`不在`, tone: undefined }
        : typeof result.actual === 'number'
          ? check.percent
            ? // 涨跌幅照 A 股涨红跌绿上色、带正负号（判定标记不用红绿，见 VerdictMark）。
              formatValue(result.actual / 100, 'percent', { digits: 2 })
            : { text: checkValueText(result.actual, check), tone: undefined }
          : null
  const diff = result?.diff !== undefined && typeof result.actual === 'number' ? diffText(result.diff, check) : null
  const note = result?.reason ?? (result === null ? pending : undefined)
  const hasMeta = actual !== null || diff !== null || result?.cite || late || note
  return (
    <div className={`kc-check${late ? ' is-late' : ''}`} data-check={entry.id} data-verdict={verdict}>
      <VerdictMark verdict={verdict} label={label} />
      <div className="kc-check-body">
        <div className="kc-check-line">
          <span className="kc-an-text is-body kc-check-sentence">{sentence}</span>
          {source}
          {target}
          {basis}
        </div>
        {hasMeta && (
          <div className="kc-check-meta">
            {actual !== null && (
              <span className="kc-check-actual">
                {t`实际`}{' '}
                <span className={`kc-check-number${actual.tone ? ` is-${actual.tone}` : ''}`}>{actual.text}</span>
              </span>
            )}
            {diff !== null && <span className="kc-an-text is-note">{renderProblem(diff, i18n)}</span>}
            {result?.cite && <CiteView sources={[citedSource(i18n, result.cite)]} openTable={openTable} />}
            {late && <span className="kc-an-text is-note">{t`事后 · 不计`}</span>}
            {note && <span className="kc-an-text is-note kc-check-note">{renderProblem(note, i18n)}</span>}
          </div>
        )}
      </div>
    </div>
  )
}
