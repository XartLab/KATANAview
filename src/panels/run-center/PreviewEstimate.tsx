// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EnginePreviewResult } from '@katanaview/market/wire/engine'
import { Button } from '../../ui/Button'
import type { RiskSuggestion } from './launch-suggestions'
import { engineTooOld } from './run-center-model'

// 启动前预估：数都是引擎算的（k-atana preview.py），这里原样摆出来，不算任何东西。
export function PreviewEstimate({
  result,
  pending,
  onRetry,
  catalogId = null,
  suggested: hasSuggestion = false,
}: {
  catalogId?: string | null
  /** 两项限额眼下有没有建议值。 */
  suggested?: boolean
  result: EnginePreviewResult | null
  pending: boolean
  onRetry?: () => void
}) {
  const { t } = useLingui()
  if (!result) return pending ? <p className="kc-run-field-help">{t`正在预估…`}</p> : null
  if (!result.ok) {
    const { message, kind } = result
    if (kind === 'too_old')
      return (
        <p className="kc-run-note-inline is-warn" role="alert">
          {engineTooOld()}
        </p>
      )
    if (kind === 'no_estimate')
      return (
        <p className="kc-run-note-inline is-warn" role="status">
          {catalogId !== 'dca'
            ? t`引擎算不出这个策略第一笔开多大，给不出建议值。按你能接受的单笔金额和总持仓自己填。`
            : hasSuggestion
              ? t`引擎不预估定投，下面的限额建议值按你填的参数给。`
              : t`引擎不预估定投。每期金额和总投入上限填好以后给限额建议值。`}
        </p>
      )
    return (
      <div className="kc-run-note-inline is-warn" role="alert">
        <p>{t`引擎没给出预估，先不能启动：${message}`}</p>
        {onRetry && <Button size="sm" onClick={onRetry}>{t`重新预估`}</Button>}
      </div>
    )
  }
  const { estimate, suggested, reason, currency } = result.preview
  const unit = currency ?? ''
  const minEquity = suggested?.minEquity
  return (
    <div className="kc-run-preview" role="status">
      {reason && <p className="kc-run-note-inline is-warn">{reason}</p>}
      {!suggested && result.preview.equity == null && (
        <p className="kc-run-note-inline is-warn">{t`引擎没报账户权益，给不出限额建议值，自己填。`}</p>
      )}
      {estimate?.noOrderReason != null && (
        <p className="kc-run-note-inline is-warn">
          <strong>{t`不会下单`}</strong> · {estimate.noOrderReason}
        </p>
      )}
      {estimate && (
        <dl className="kc-run-fields">
          <Line label={t`预计数量`} value={estimate.quantity} />
          <Line label={t`预计名义金额`} value={`${estimate.notional} ${unit}`} />
          <Line label={t`保证金上限（1 倍杠杆）`} value={`${estimate.marginUpperBound} ${unit}`} />
          {estimate.stopPrice !== null && <Line label={t`止损价`} value={estimate.stopPrice} />}
          {estimate.maxLoss !== null && (
            <Line label={t`最大亏损（不含手续费、滑点、跳空）`} value={`${estimate.maxLoss} ${unit}`} />
          )}
        </dl>
      )}
      {estimate && !estimate.hasStop && <p className="kc-run-note-inline is-warn">{t`这个策略没有止损`}</p>}
      {estimate?.exceedsMaxNotional && (
        <p className="kc-run-note-inline is-warn">{t`超过单笔名义上限：这样启动，开仓单会被引擎拦下。调高上限，或调小开仓金额。`}</p>
      )}
      {minEquity != null && (
        <p className="kc-run-note-inline is-warn">{t`权益下不了一个最小单位，至少要 ${minEquity} ${unit}`}</p>
      )}
    </div>
  )
}

/** 单笔风险字段下面的一行：建议值从哪来，给不出就说为什么。 */
export function RiskNote({ advice, unit }: { advice: RiskSuggestion | null; unit: string }) {
  const { t } = useLingui()
  if (!advice) return <p className="kc-run-field-help">{t`正在按账户额度算建议值…`}</p>
  if (advice.value !== null) {
    const { cap, isDefault } = advice
    if (isDefault)
      return (
        <p className="kc-run-field-help">{t`策略默认值：第一笔名义金额在上限 ${cap} ${unit} 的 95% 以内，可改。`}</p>
      )
    return (
      <p className="kc-run-field-help">
        {t`建议值：按名义上限 ${cap} ${unit} 的 95% 反推，可改。开仓时止损距离变小，名义金额会超上限被拒，可再调小。`}
      </p>
    )
  }
  const { why, reason } = advice
  return (
    <p className="kc-run-note-inline is-warn" role="status">
      {why === 'no_cap'
        ? t`给不出建议值：引擎没报账户权益，也没填名义上限。自己填。`
        : why === 'no_preview'
          ? t`给不出建议值：引擎没给出预估。自己填。`
          : reason !== null
            ? t`给不出建议值：${reason}。自己填。`
            : t`给不出建议值：引擎没给出第一笔的名义金额。自己填。`}
    </p>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="kc-run-field">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
