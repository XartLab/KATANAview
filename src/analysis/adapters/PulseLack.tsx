// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../../i18n/problem'
import { cnAmountText } from '../format'
import { retrySecondsOf } from '../fetching'
import { cnLabelsFor } from './cn-labels'

/** 全景条里还取得到的读数。 */
export type PulseLackReadings = {
  nonStLimitUp?: number | null
  broken?: number | null
  sealRate?: number | null
  highestBoard?: number | null
  yesterdayLimitUp?: number | null
  limitUpAmount?: number | null
  sealEstimate?: number | null
  turnover?: number | null
}

/**
 * 涨跌家数一个都取不到时的全景条（#3124）：不画空表盘和一排「—」，写一句取不到、多久再试（服务的原话放悬停），
 * 空出来的位置给取得到的几个数。
 */
export function PulseLack({ reason, readings }: { reason: string | Problem; readings: PulseLackReadings }) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).pulse.readings
  const seconds = retrySecondsOf(reason)
  const count = (value: number | null | undefined) => (value == null ? null : `${value}`)
  const amount = (value: number | null | undefined) => (value == null ? null : cnAmountText(value))
  const items: [string, string | null][] = [
    [labels.nonStLimitUp, count(readings.nonStLimitUp)],
    [labels.broken, count(readings.broken)],
    [t`封板率`, readings.sealRate == null ? null : `${Math.round(readings.sealRate * 100)}%`],
    [labels.highestBoard, count(readings.highestBoard)],
    [labels.yesterdayLimitUp, count(readings.yesterdayLimitUp)],
    [labels.limitUpAmount, amount(readings.limitUpAmount)],
    [labels.sealEstimate, amount(readings.sealEstimate)],
    [labels.turnover, amount(readings.turnover)],
  ]
  return (
    <section className="kc-pulse-lack" aria-label={cnLabelsFor(i18n.locale).pulse.region}>
      <dl>
        {items.map(([name, value]) =>
          value === null ? null : (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
        )}
      </dl>
      <p title={typeof reason === 'string' ? reason : renderProblem(reason, i18n)}>
        {seconds === null ? t`没有这天的涨跌家数` : t`涨跌家数暂时取不到，${seconds} 秒后再试`}
      </p>
    </section>
  )
}
