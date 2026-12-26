// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EnginePreviewResult } from '@katanaview/market/wire/engine'

// 启动前预估：数都是引擎算的（k-atana preview.py），这里原样摆出来，不算任何东西。
export function PreviewEstimate({ result, pending }: { result: EnginePreviewResult | null; pending: boolean }) {
  const { t } = useLingui()
  if (!result) return pending ? <p className="kc-run-field-help">{t`正在预估…`}</p> : null
  if (!result.ok)
    return (
      <p className="kc-run-note-inline is-warn" role="status">
        {result.message}
      </p>
    )
  const { estimate, suggested, reason, currency } = result.preview
  const unit = currency ?? ''
  const minEquity = suggested?.minEquity
  return (
    <div className="kc-run-preview" role="status">
      {reason && <p className="kc-run-note-inline is-warn">{reason}</p>}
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
      {estimate?.exceedsMaxNotional && <p className="kc-run-note-inline is-warn">{t`超过单笔名义上限`}</p>}
      {minEquity != null && (
        <p className="kc-run-note-inline is-warn">{t`权益下不了一个最小单位，至少要 ${minEquity} ${unit}`}</p>
      )}
    </div>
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
