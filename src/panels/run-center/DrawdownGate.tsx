// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { type EngineSnapshot } from '@katanaview/market/wire/engine'
import { formatTime } from '../../time/format'

/** 运行页上的回撤闸：状态和数值照引擎给的写，不另算；没报的不能和「正常」看着一样。 */
export function DrawdownGate({ gate }: { gate: EngineSnapshot['engine']['drawdownGate'] }) {
  const { t } = useLingui()
  if (!gate)
    return (
      <p className="kc-run-note is-warn" role="status">
        <Trans>引擎没有报回撤闸状态，不能确认有没有闸。</Trans>
      </p>
    )
  const { warnPct: warn, stopPct: stop, missing, status, at } = gate
  const configured = warn !== null && stop !== null
  // 线配好了、只是眼下判不出（拿不到权益等），和压根没配闸分开叫
  const blind = configured && status === 'unknown'
  const title = blind
    ? t`回撤闸：无法判断`
    : missing.length > 0
      ? t`没有回撤闸`
      : status === 'stopped'
        ? t`回撤闸：已停止加仓`
        : status === 'warn'
          ? t`回撤闸：警戒`
          : status === 'ok'
            ? t`回撤闸：正常`
            : status === 'unknown'
              ? t`回撤闸：无法判断`
              : t`引擎没有报回撤闸当前状态，不能确认有没有触发`
  const tone = missing.length === 0 && status === 'ok' ? '' : status === 'stopped' ? ' is-danger' : ' is-warn'
  const currency = gate.currency ?? ''
  const values: [string, string][] = []
  if (gate.drawdownPct !== null) values.push([t`当前回撤`, `${gate.drawdownPct}%`])
  if (gate.peakEquity !== null) values.push([t`账户高点`, `${gate.peakEquity} ${currency}`])
  if (gate.equity !== null) values.push([t`当前权益`, `${gate.equity} ${currency}`])
  if (at !== null) values.push([t`判定于`, formatTime(at)])
  return (
    <div className={`kc-run-note${tone}`} role="status">
      <strong>{title}</strong>
      {missing.length > 0 && (
        <ul>
          {missing.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {values.length > 0 && <p>{values.map(([name, value]) => `${name} ${value}`).join(' · ')}</p>}
      {configured && (
        <p>
          <Trans>
            配置的线：警戒线 {warn}%，停止线 {stop}%
          </Trans>
        </p>
      )}
    </div>
  )
}
