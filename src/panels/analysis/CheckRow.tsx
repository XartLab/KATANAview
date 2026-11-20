// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CheckEntry } from '../../analysis/brief/book'
import { citedSource, sentenceSegments, sentenceSources } from '../../analysis/brief/display'
import { isLate, nextTradingDay } from '../../analysis/brief/judge'
import { formatValue } from '../../analysis/format'
import type { OpenTable } from '../../analysis/functions'
import { CiteView } from '../../analysis/views/CiteView'
import { renderProblem, type Problem } from '../../i18n/problem'
import { Checkbox } from '../../ui/Checkbox'
import { Led, type LedState } from '../../ui/Led'
import { NumberInput } from '../../ui/NumberInput'

// 明日验证的一条（规格 #1802）。三种画法：
// - 草稿：勾选 + 那句话（阈值能改）+ 依据的角标；
// - 接受了、还没判：灰灯「待核」，写为什么还没判（没到收盘定稿、取数失败）；
// - 判过：状态灯 + 「对 / 错 / 无法核对」+ 实际的数 + 那天那一行的角标；开盘后才接受的整行降一级、标「事后 · 不计」。
// 对、错用状态色（成功 / 危险），不用涨跌色；每种结果都写字，不只靠颜色。
// 每条都写来源：「手写」或「Agent」（用户 2026-11-12 定第 5 条）；手写的目标日不是下一个交易日时写「判 某天」。

const LEDS: Record<'hit' | 'miss' | 'void' | 'pending', LedState> = {
  hit: 'ok',
  miss: 'danger',
  void: 'warn',
  pending: 'off',
}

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
        ? result.actual
          ? t`在`
          : t`不在`
        : typeof result.actual === 'number'
          ? formatValue(check.percent ? result.actual / 100 : result.actual, check.percent ? 'percent' : 'number', {
              digits: check.percent ? 1 : Number.isInteger(result.actual) ? 0 : 2,
              signed: false,
            }).text
          : null
  const note = result?.reason ?? (result === null ? pending : undefined)
  return (
    <div
      className={`kc-an-stack is-row gap-tight${late ? ' kc-an-text is-note' : ''}`}
      data-check={entry.id}
      data-verdict={verdict}
    >
      <Led state={LEDS[verdict]} label={label} />
      <b className="kc-an-text is-title">{label}</b>
      <span className="kc-an-text is-body">{sentence}</span>
      {source}
      {target}
      {basis}
      {actual !== null && (
        <span className="kc-an-text is-body">
          {t`实际`} <span className="kc-an-headline-value">{actual}</span>
        </span>
      )}
      {result?.cite && <CiteView sources={[citedSource(i18n, result.cite)]} openTable={openTable} />}
      {late && <span className="kc-an-text is-note">{t`事后 · 不计`}</span>}
      {note && <span className="kc-an-text is-note">{renderProblem(note, i18n)}</span>}
    </div>
  )
}
