// SPDX-License-Identifier: AGPL-3.0-only
import { Sparkline } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { RecapMark, RecapPeriod } from '@katanaview/market/cn-recap-periods'
import { formatValue } from '../../analysis/format'
import { IconButton } from '../../ui/IconButton'
import { percentText, shareText, type PeriodWindow } from './recap-periods-model'
import { gapText, periodName, shapeName } from './recap-periods-text'

// 四段条点开一段（#2977）：这一段的分钟走势（悬停读每一分钟的涨跌幅与时刻，缺的分钟线断开）与几项数：起止、段涨跌、振幅、最高最低与时刻、
// 成交额与占比、分钟齐不齐（缺哪几分钟、为什么不给成交额）。数都是 cn-recap-periods.ts 算好的，这里只写。

function Mark({ label, mark }: { label: string; mark: RecapMark | null }) {
  const change = percentText(mark?.changePercent ?? null)
  return (
    <div className="kc-rp-fact">
      <dt>{label}</dt>
      <dd>
        <span className={`kc-rp-num is-${change.tone}`}>{change.text}</span>
        {mark && <span className="kc-rp-clock">{mark.clock}</span>}
      </dd>
    </div>
  )
}

export function RecapPeriodDetail({
  name,
  period,
  window,
  onClose,
}: {
  name: string
  period: RecapPeriod
  window: PeriodWindow
  onClose: () => void
}) {
  const { t } = useLingui()
  const change = percentText(period.change)
  const share = shareText(period.share)
  const missing = period.gaps.reduce((sum, gap) => sum + gap.count, 0)
  const amountReason =
    period.amount === null
      ? t`段界的分钟缺了，这几分钟的成交分不清属于哪一段，不给`
      : period.share === null
        ? t`全天的累计成交额缺（没有 15:00 那一点），不给占比`
        : null
  const title = `${name} · ${periodName(period.id)} ${period.from}–${period.to}`
  return (
    <section className="kc-rp-detail" aria-label={t`${title} 的分钟明细`}>
      <header className="kc-rp-detail-head">
        <span className="kc-rp-detail-title">{title}</span>
        {period.shape && <span className="kc-rp-detail-shape">{shapeName(period.shape)}</span>}
        {period.state === 'live' && (
          <span className="kc-rp-detail-live">{t`进行中，到 ${period.end?.clock ?? ''}`}</span>
        )}
        <IconButton label={t`收起`} className="kc-rp-detail-close" onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </header>
      <div className="kc-rp-detail-chart">
        <Sparkline
          values={window.values}
          baseline={period.start?.changePercent}
          variant="baseline"
          interactive
          times={window.clocks}
          format={(value) => percentText(value).text}
          label={t`${title} 每分钟相对昨收的涨跌幅，段首 ${period.start?.clock ?? '—'}，段尾 ${period.end?.clock ?? '—'}`}
          height={64}
        />
      </div>
      <dl className="kc-rp-facts">
        <Mark label={t`段首`} mark={period.start} />
        <Mark label={t`段尾`} mark={period.end} />
        <div className="kc-rp-fact">
          <dt>{t`段涨跌`}</dt>
          <dd>
            <span className={`kc-rp-num is-${change.tone}`}>{change.text}</span>
          </dd>
        </div>
        <div className="kc-rp-fact">
          <dt>{t`振幅`}</dt>
          <dd>
            <span className="kc-rp-num">{percentText(period.amplitude, false).text}</span>
          </dd>
        </div>
        <Mark label={t`最高`} mark={period.high} />
        <Mark label={t`最低`} mark={period.low} />
        <div className="kc-rp-fact">
          <dt>{t`成交额`}</dt>
          <dd>
            <span className="kc-rp-num">
              {formatValue(period.amount, 'cnAmount', { signed: false, cn: true }).text}
            </span>
            {share && <span className="kc-rp-clock">{t`占 ${share}`}</span>}
          </dd>
        </div>
        <div className="kc-rp-fact">
          <dt>{t`分钟`}</dt>
          <dd>
            <span className="kc-rp-num">
              {period.present}/{period.expected}
            </span>
          </dd>
        </div>
      </dl>
      {(missing > 0 || amountReason) && (
        <p className="kc-rp-detail-note">
          {missing > 0 && t`缺 ${period.gaps.map(gapText).join('、')}，共 ${missing} 分钟，没有插值，线在那里断开。`}
          {amountReason && ` ${amountReason}`}
        </p>
      )}
    </section>
  )
}
