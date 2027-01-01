// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import type { HealthIssue } from '../../connections/sources/data-health'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { FIELDS, KIND_TONE, badFields, canRefetch, outcomeOf, type BatchState, type Field } from './data-health-model'
import { useHealthText } from './use-health-text'

// 体检清单里的一条（#2787）：勾选、品种、日子、哪一种数据、一句话摘要、重取的结果、「在图上看」；点开是仓库里存的原始那一行与判据原文。
// 停牌那一组没有勾选（停牌不是坏数据，不能重取），整行灰着。

const VOLUME = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
/** 价格按品种精度写；按精度取整会改了这个数（比最小价位还细，本身就可疑）时写原值，不让取整把坏的那一位藏掉。 */
const priceText = (value: number, precision: number) =>
  Number(value.toFixed(precision)) === value ? value.toFixed(precision) : String(value)

export function HealthIssueRow({
  issue,
  checked,
  onCheck,
  expanded,
  onToggle,
  batch,
  onShow,
  canSelect,
  name,
  showName,
  precision,
}: {
  issue: HealthIssue
  checked: boolean
  onCheck: (checked: boolean) => void
  expanded: boolean
  onToggle: () => void
  batch: BatchState | undefined
  onShow: () => void
  /** 仓库能写、没有在批量重取：不能时勾选框灰着。 */
  canSelect: boolean
  /** 品种简称（目录里查得到才有）；showName 时这一列总占位，没有简称的行留空，后面的日期一列对齐。 */
  name: string | null
  showName: boolean
  /** 价格写几位小数（品种目录的精度）。 */
  precision: number
}) {
  const { t } = useLingui()
  useDisplayZone()
  const text = useHealthText()
  const detailId = useId()
  const schema = issue.schema === 'ohlcv-1d' ? t`日 K` : t`分钟`
  const outcome = batch?.state === 'done' ? outcomeOf(batch.reply) : null
  const broken = badFields(issue)
  const row = issue.row
  const label: Record<Field, string> = {
    open: t`开盘价`,
    high: t`最高价`,
    low: t`最低价`,
    close: t`收盘价`,
    volume: t`成交量`,
  }
  return (
    <li
      className="kc-health-issue"
      data-issue={issue.id}
      data-tone={KIND_TONE[issue.kind]}
      data-expanded={expanded || undefined}
    >
      <div className="kc-health-line">
        <span className="kc-health-check">
          {canRefetch(issue) && (
            <Checkbox
              checked={checked}
              onChange={onCheck}
              disabled={!canSelect}
              label={t`选中 ${issue.instrument} ${issue.date}`}
            />
          )}
        </span>
        <button
          type="button"
          className="kc-health-toggle"
          aria-expanded={expanded}
          aria-controls={detailId}
          onClick={onToggle}
        >
          <span className="kc-health-chevron" aria-hidden="true" />
          <span className="kc-health-instrument" title={issue.instrument}>
            {issue.instrument}
          </span>
          {showName && (
            <span className="kc-health-name" title={name ?? undefined}>
              {name ?? ''}
            </span>
          )}
          <span className="kc-health-date">{issue.date}</span>
          <span className="kc-health-schema">{schema}</span>
          <span className="kc-health-summary">{text.summary(issue)}</span>
        </button>
        {batch && (
          <span className="kc-health-result" data-outcome={outcome ?? batch.state} role="status">
            {batch.state === 'queued' ? (
              t`排队`
            ) : batch.state === 'running' ? (
              <Skeleton shape="inline" label={t`正在取…`} />
            ) : (
              text.result(batch.reply)
            )}
          </span>
        )}
        <Button size="sm" variant="link" onClick={onShow}>
          {t`在图上看`}
        </Button>
      </div>
      {expanded && (
        <div className="kc-health-detail" id={detailId}>
          {row && (
            <table className="kc-health-row">
              <colgroup>
                {FIELDS.map((field) => (
                  <col key={field} />
                ))}
              </colgroup>
              <caption>{t`仓库里存的这一行`}</caption>
              <thead>
                <tr>
                  {FIELDS.map((field) => (
                    <th key={field} scope="col" data-bad={broken.has(field) || undefined}>
                      {label[field]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {FIELDS.map((field) => {
                    const value = row[field]
                    const bad = broken.has(field)
                    return (
                      <td key={field} data-field={field} data-bad={bad || undefined} title={t`原值 ${String(value)}`}>
                        {field === 'volume' ? VOLUME.format(value) : priceText(value, precision)}
                      </td>
                    )
                  })}
                </tr>
              </tbody>
            </table>
          )}
          <div className="kc-health-why">
            <h5>{issue.kind === 'halted' ? t`为什么算停牌` : t`命中的判据`}</h5>
            <ul>
              {(issue.hits ?? []).map((hit) => (
                <li key={hit.check} data-check={hit.check}>
                  {text.check(hit.check)}
                  {hit.undetermined && <span className="kc-data-muted">{t`（有缺值，无法判定，按坏行算）`}</span>}
                </li>
              ))}
              {issue.kind === 'snapshot' && issue.fetchedAt !== undefined && (
                <li>{t`写入 ${formatDateTime(issue.fetchedAt)}，早于 15:30 定版线`}</li>
              )}
              {issue.kind === 'minute-gap' && issue.minute && (
                <li>
                  {t`有 ${issue.minute.actual} 根，不到应有 ${issue.minute.expected} 根的 90%`}
                  {issue.minute.first !== null && (
                    <span className="kc-data-muted">
                      {' '}
                      {t`（最早 ${issue.minute.first}，最晚 ${issue.minute.last ?? '—'}）`}
                    </span>
                  )}
                </li>
              )}
              {issue.kind === 'halted' && issue.halt && <li>{text.halt(issue.halt)}</li>}
            </ul>
          </div>
          <p className="kc-data-muted">
            {issue.source === null ? t`来源：没记` : t`来源：${issue.source}`}
            {issue.kind !== 'halted' && ` · ${t`重取会按这个来源把这一天整天再取一遍，不手改值`}`}
          </p>
        </div>
      )}
    </li>
  )
}
